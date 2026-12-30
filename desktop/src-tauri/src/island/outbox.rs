// Screenshots and the bucket's files on their way out of the window. A drag hands
// over a real file, so it is written plain into the app's local data folder
// (screenshots in "out", the bucket's files in "bucket"), for as long as the drag
// and whatever takes it need it. The history
// itself is encrypted, so these files are not left lying around: the folder is
// emptied when the app starts, a screenshot goes when its item leaves the history,
// and none stays longer than an hour.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Write as _};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

use super::shelf::{create_unique, sanitize_name};

/// How long a file stays, counted from the last drag of it.
pub const KEEP: Duration = Duration::from_secs(60 * 60);

struct Sent {
  id: String,
  path: PathBuf,
}

pub struct Outbox {
  dir: PathBuf,
  // The files written since the app started, by the name each was asked under.
  sent: Mutex<HashMap<String, Vec<Sent>>>,
}

/// The file name for a picture the page named: safe for Windows, always .png.
pub fn png_name(raw: &str) -> String {
  let name = sanitize_name(raw);
  let is_png = name.rsplit_once('.').is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("png"));
  if is_png { name } else { sanitize_name(&format!("{name}.png")) }
}

impl Outbox {
  /// Empties the folder: nothing from before the start is still being taken.
  pub fn new(dir: PathBuf) -> Outbox {
    if let Ok(entries) = fs::read_dir(&dir) {
      for entry in entries.flatten() {
        let _ = fs::remove_file(entry.path());
      }
    }
    Outbox { dir, sent: Mutex::new(HashMap::new()) }
  }

  fn sent(&self) -> MutexGuard<'_, HashMap<String, Vec<Sent>>> {
    self.sent.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// Writes the file and returns its path. The same item under the same
  /// name gets the file it already has; another item gets a numbered name.
  pub fn put(&self, id: &str, raw_name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    let name = sanitize_name(raw_name);
    let mut sent = self.sent();
    let files = sent.entry(name.clone()).or_default();
    for old in files.iter().filter(|file| file.id == id) {
      let whole = fs::metadata(&old.path).is_ok_and(|m| m.len() == bytes.len() as u64);
      if whole {
        // Its hour starts over. If that fails the file is written again below.
        let touched = fs::OpenOptions::new().write(true).open(&old.path).and_then(|file| file.set_modified(SystemTime::now()));
        if touched.is_ok() {
          return Ok(old.path.clone());
        }
      }
    }
    fs::create_dir_all(&self.dir)?;
    let (path, mut file) = create_unique(&self.dir, &name)?;
    if let Err(e) = file.write_all(bytes) {
      drop(file);
      let _ = fs::remove_file(&path);
      return Err(e);
    }
    files.push(Sent { id: id.to_string(), path: path.clone() });
    Ok(path)
  }

  /// The file already written for this item, with its hour started over.
  pub fn ready(&self, id: &str) -> Option<PathBuf> {
    let sent = self.sent();
    let path = sent.values().flatten().find(|file| file.id == id)?.path.clone();
    fs::OpenOptions::new().write(true).open(&path).and_then(|file| file.set_modified(SystemTime::now())).ok()?;
    Some(path)
  }

  /// Deletes the files that are too old, whoever they belong to.
  pub fn expire(&self, now: SystemTime) {
    let all: HashSet<String> = self.sent().values().flatten().map(|file| file.id.clone()).collect();
    self.tidy(&all, now);
  }

  /// Deletes the files of items that are gone, and any that are too old. A
  /// file some program still holds open is tried again the next time.
  pub fn tidy(&self, live: &HashSet<String>, now: SystemTime) {
    let mut sent = self.sent();
    for files in sent.values_mut() {
      files.retain(|file| live.contains(&file.id) || (fs::remove_file(&file.path).is_err() && file.path.exists()));
    }
    let Ok(entries) = fs::read_dir(&self.dir) else {
      return;
    };
    for entry in entries.flatten() {
      let age = entry.metadata().and_then(|m| m.modified()).ok().and_then(|at| now.duration_since(at).ok());
      if age.is_some_and(|age| age > KEEP) {
        let _ = fs::remove_file(entry.path());
      }
    }
    sent.retain(|_, files| {
      files.retain(|file| file.path.exists());
      !files.is_empty()
    });
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("island-out-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
  }

  fn ids(list: &[&str]) -> HashSet<String> {
    list.iter().map(|id| id.to_string()).collect()
  }

  #[test]
  fn names_are_safe_and_always_png() {
    assert_eq!(png_name("Screenshot 3.57 PM"), "Screenshot 3.57 PM.png");
    assert_eq!(png_name("shot.PNG"), "shot.PNG");
    assert_eq!(png_name("shot.exe"), "shot.exe.png");
    assert_eq!(png_name(r"..\..\marker.png"), "marker.png");
    assert_eq!(png_name("a:b?.png"), "a_b_.png");
    assert_eq!(png_name("CON"), "_CON.png");
    assert_eq!(png_name(""), "file.png");
    let long = png_name(&"x".repeat(400));
    assert!(long.len() <= 180 && long.ends_with(".png"));
  }

  #[test]
  fn an_item_reuses_its_file_and_another_gets_a_numbered_name() {
    let dir = scratch("names");
    let out = Outbox::new(dir.clone());
    let one = out.put("1", "shot.png", b"first").unwrap();
    assert_eq!(one, dir.join("shot.png"));
    assert_eq!(out.put("1", "shot.png", b"first").unwrap(), one);
    let two = out.put("2", "shot.png", b"other").unwrap();
    assert_eq!(two, dir.join("shot (2).png"));
    assert_eq!(fs::read(&one).unwrap(), b"first");
    assert_eq!(fs::read(&two).unwrap(), b"other");
    // Gone from the folder: written again.
    fs::remove_file(&one).unwrap();
    assert_eq!(fs::read(out.put("1", "shot.png", b"first").unwrap()).unwrap(), b"first");
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn the_folder_is_emptied_at_the_start() {
    let dir = scratch("start");
    Outbox::new(dir.clone()).put("1", "shot.png", b"left over").unwrap();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    Outbox::new(dir.clone());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_ready_file_is_found_by_its_item_until_it_is_an_hour_old() {
    let dir = scratch("ready");
    let out = Outbox::new(dir.clone());
    assert!(out.ready("a").is_none());
    let path = out.put("a", r"..\..\plan.pdf", b"%PDF").unwrap();
    assert_eq!(path, dir.join("plan.pdf"));
    assert_eq!(out.ready("a"), Some(path.clone()));
    out.expire(SystemTime::now());
    assert!(path.exists());
    out.expire(SystemTime::now() + KEEP + Duration::from_secs(60));
    assert!(!path.exists() && out.ready("a").is_none());
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn files_go_with_their_item_or_after_an_hour() {
    let dir = scratch("tidy");
    let out = Outbox::new(dir.clone());
    let kept = out.put("1", "kept", b"1").unwrap();
    let gone = out.put("2", "gone", b"2").unwrap();
    out.tidy(&ids(&["1"]), SystemTime::now());
    assert!(kept.exists() && !gone.exists());
    out.tidy(&ids(&["1"]), SystemTime::now() + KEEP - Duration::from_secs(60));
    assert!(kept.exists());
    out.tidy(&ids(&["1"]), SystemTime::now() + KEEP + Duration::from_secs(60));
    assert!(!kept.exists());
    let _ = fs::remove_dir_all(&dir);
  }
}
