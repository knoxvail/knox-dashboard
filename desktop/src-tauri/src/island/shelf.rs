// The shelf: a folder of files kept at hand (%USERPROFILE%\Shelf, or
// DASHBOARD_SHELF_DIR), shown with the three newest files in Downloads (the
// Downloads known folder, or DASHBOARD_DOWNLOADS_DIR).
//
// The page never names a path. Each file gets an opaque id made from its
// folder and a hash of its name, and an id is good only for a file the list
// would show right now, inside one of those two folders.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write as _};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows::Win32::UI::Shell::FOLDERID_Downloads;

use super::history::fnv;
use super::{imaging, win};

pub const MAX_UPLOAD: usize = 500 * 1024 * 1024;
const DOWNLOADS_SHOWN: usize = 3;
// Image files larger than this get no thumbnail.
const MAX_THUMB_SOURCE: u64 = 50 * 1024 * 1024;

pub const GONE: &str = "That file isn't there anymore.";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Source {
  Shelf,
  Downloads,
}

impl Source {
  pub fn name(self) -> &'static str {
    match self {
      Source::Shelf => "shelf",
      Source::Downloads => "downloads",
    }
  }
  fn prefix(self) -> char {
    match self {
      Source::Shelf => 's',
      Source::Downloads => 'd',
    }
  }
}

#[derive(Clone, Debug)]
pub struct Entry {
  pub id: String,
  pub name: String,
  pub size: u64,
  pub at: u64,
  pub source: Source,
  pub path: PathBuf,
}

struct Scan {
  sig: u64,
  at: Instant,
}

pub struct Shelf {
  shelf: PathBuf,
  downloads: Option<PathBuf>,
  rev: AtomicU64,
  scan: Mutex<Scan>,
  thumbs: Mutex<HashMap<(PathBuf, u64, u64), Option<Arc<[u8]>>>>,
}

fn millis(time: io::Result<SystemTime>) -> u64 {
  time.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

// A download still on its way, or a temporary file.
fn partial(name: &str) -> bool {
  let lower = name.to_lowercase();
  [".crdownload", ".part", ".tmp"].iter().any(|ext| lower.ends_with(ext))
}

fn image_name(name: &str) -> bool {
  let lower = name.to_lowercase();
  [".png", ".jpg", ".jpeg", ".jfif", ".gif", ".bmp", ".webp"].iter().any(|ext| lower.ends_with(ext))
}

fn id_for(source: Source, name: &str) -> String {
  format!("{}{:016x}", source.prefix(), fnv(name.to_lowercase().as_bytes()))
}

const HIDDEN: u32 = 0x2;
const SYSTEM: u32 = 0x4;

/// The files directly in a folder that the shelf shows, newest first: not
/// folders or links, not hidden or system files, and in Downloads not partial
/// downloads.
fn scan(dir: &Path, source: Source) -> Vec<Entry> {
  let Ok(dir) = dunce::canonicalize(dir) else {
    return Vec::new();
  };
  let Ok(read) = fs::read_dir(&dir) else {
    return Vec::new();
  };
  let mut out = Vec::new();
  for entry in read.flatten() {
    let Ok(meta) = entry.metadata() else { continue };
    if !meta.is_file() || meta.file_attributes() & (HIDDEN | SYSTEM) != 0 {
      continue;
    }
    let Ok(name) = entry.file_name().into_string() else { continue };
    if source == Source::Downloads && partial(&name) {
      continue;
    }
    out.push(Entry {
      id: id_for(source, &name),
      size: meta.len(),
      at: millis(meta.created()).max(millis(meta.modified())),
      source,
      path: dir.join(&name),
      name,
    });
  }
  out.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.name.cmp(&b.name)));
  out
}

fn signature(entries: &[Entry]) -> u64 {
  let mut text = String::new();
  for e in entries {
    text.push_str(&format!("{}|{}|{}\n", e.id, e.size, e.at));
  }
  fnv(text.as_bytes())
}

impl Shelf {
  pub fn from_env() -> Shelf {
    let shelf = std::env::var_os("DASHBOARD_SHELF_DIR")
      .map(PathBuf::from)
      .or_else(|| std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join("Shelf")))
      .unwrap_or_else(|| PathBuf::from("Shelf"));
    let downloads = std::env::var_os("DASHBOARD_DOWNLOADS_DIR").map(PathBuf::from).or_else(|| win::known_folder(&FOLDERID_Downloads));
    Shelf::with_dirs(shelf, downloads)
  }

  pub fn with_dirs(shelf: PathBuf, downloads: Option<PathBuf>) -> Shelf {
    let _ = fs::create_dir_all(&shelf);
    let me = Shelf {
      shelf,
      downloads,
      rev: AtomicU64::new(1),
      scan: Mutex::new(Scan { sig: 0, at: Instant::now() }),
      thumbs: Mutex::new(HashMap::new()),
    };
    let sig = signature(&me.list());
    me.scan.lock().unwrap_or_else(|e| e.into_inner()).sig = sig;
    me
  }

  pub fn rev(&self) -> u64 {
    self.rev.load(Ordering::SeqCst)
  }

  fn downloads(&self) -> Vec<Entry> {
    let mut list = self.downloads.as_deref().map(|dir| scan(dir, Source::Downloads)).unwrap_or_default();
    list.truncate(DOWNLOADS_SHOWN);
    list
  }

  /// Shelf files newest first, then the newest few downloads.
  pub fn list(&self) -> Vec<Entry> {
    let mut list = scan(&self.shelf, Source::Shelf);
    list.extend(self.downloads());
    list
  }

  /// Looks again at both folders, at most about once a second, and moves the
  /// rev on if what the list would show has changed.
  pub fn rescan(&self) {
    let mut scan = self.scan.lock().unwrap_or_else(|e| e.into_inner());
    if scan.at.elapsed() < Duration::from_millis(900) {
      return;
    }
    scan.at = Instant::now();
    let sig = signature(&self.list());
    if sig != scan.sig {
      scan.sig = sig;
      self.rev.fetch_add(1, Ordering::SeqCst);
    }
  }

  fn changed(&self) {
    let mut scan = self.scan.lock().unwrap_or_else(|e| e.into_inner());
    scan.sig = signature(&self.list());
    scan.at = Instant::now();
    self.rev.fetch_add(1, Ordering::SeqCst);
  }

  /// The file an id names, if the list would show it now. Its real path,
  /// links followed, has to be directly inside the folder.
  pub fn resolve(&self, id: &str) -> Result<Entry, &'static str> {
    let (dir, entries) = match id.chars().next() {
      Some('s') => (Some(self.shelf.as_path()), scan(&self.shelf, Source::Shelf)),
      Some('d') => (self.downloads.as_deref(), self.downloads()),
      _ => return Err(GONE),
    };
    let dir = dir.ok_or(GONE)?;
    let entry = entries.into_iter().find(|e| e.id == id).ok_or(GONE)?;
    let real = dunce::canonicalize(&entry.path).map_err(|_| GONE)?;
    let folder = dunce::canonicalize(dir).map_err(|_| GONE)?;
    if real.parent() != Some(folder.as_path()) || !real.is_file() {
      return Err(GONE);
    }
    Ok(Entry { path: real, ..entry })
  }

  /// A thumbnail for an image file, made once per version of the file.
  pub fn thumb(&self, entry: &Entry) -> Option<Arc<[u8]>> {
    if !image_name(&entry.name) || entry.size > MAX_THUMB_SOURCE {
      return None;
    }
    let key = (entry.path.clone(), entry.size, entry.at);
    if let Some(hit) = self.thumbs.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
      return hit.clone();
    }
    let png: Option<Arc<[u8]>> = imaging::decode_file(&entry.path).and_then(|img| imaging::thumbnail_png(&img)).map(Arc::from);
    let mut cache = self.thumbs.lock().unwrap_or_else(|e| e.into_inner());
    if cache.len() > 256 {
      cache.clear();
    }
    cache.insert(key, png.clone());
    png
  }

  /// Saves bytes the page sent as a new shelf file. The name is made safe
  /// first, and a name that is taken gets " (2)", " (3)" and so on.
  pub fn save(&self, raw_name: &str, bytes: &[u8]) -> Result<Entry, String> {
    if bytes.len() > MAX_UPLOAD {
      return Err("That file is over 500 MB, too big for the shelf.".into());
    }
    let failed = || "The file couldn't be saved to the shelf.".to_string();
    let name = sanitize_name(raw_name);
    fs::create_dir_all(&self.shelf).map_err(|_| failed())?;
    let dir = dunce::canonicalize(&self.shelf).map_err(|_| failed())?;
    let (path, mut file) = create_unique(&dir, &name).map_err(|_| failed())?;
    if file.write_all(bytes).is_err() {
      drop(file);
      let _ = fs::remove_file(&path);
      return Err(failed());
    }
    drop(file);
    self.changed();
    let name = path.file_name().and_then(|n| n.to_str()).ok_or_else(failed)?.to_string();
    let id = id_for(Source::Shelf, &name);
    self.resolve(&id).map_err(|_| failed())
  }

  /// Sends a shelf file to the Recycle Bin. Downloads are never removed.
  pub fn remove(&self, id: &str) -> Result<(), String> {
    let entry = self.resolve(id)?;
    if entry.source != Source::Shelf {
      return Err("Only files on the shelf can be removed here.".into());
    }
    if !win::recycle(&entry.path) {
      return Err("That file couldn't be moved to the Recycle Bin.".into());
    }
    self.changed();
    Ok(())
  }
}

/// Makes the file, numbering the name if it is taken.
pub fn create_unique(dir: &Path, name: &str) -> io::Result<(PathBuf, File)> {
  for n in 1..=9999 {
    let candidate = if n == 1 { name.to_string() } else { numbered(name, n) };
    let path = dir.join(&candidate);
    match OpenOptions::new().write(true).create_new(true).open(&path) {
      Ok(file) => return Ok((path, file)),
      Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
      // Windows answers "access denied" when a folder has the name.
      Err(e) if e.kind() == io::ErrorKind::PermissionDenied && path.exists() => continue,
      Err(e) => return Err(e),
    }
  }
  Err(io::Error::other("no free name"))
}

/// "name (n).ext", the way Windows numbers a copy.
pub fn numbered(name: &str, n: u32) -> String {
  match name.rfind('.') {
    Some(dot) if dot > 0 => format!("{} ({n}){}", &name[..dot], &name[dot..]),
    _ => format!("{name} ({n})"),
  }
}

/// A file name Windows accepts and that stays inside the shelf: only the last
/// part of anything that looks like a path, no characters Windows forbids, no
/// leading dots, no trailing dots or spaces, not a device name such as CON,
/// and not longer than 180 characters.
pub fn sanitize_name(raw: &str) -> String {
  let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
  let cleaned: String = base.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
  let trimmed = cleaned.trim_start_matches(|c: char| c == '.' || c.is_whitespace()).trim_end_matches(|c: char| c == '.' || c.is_whitespace());
  let mut name = if trimmed.is_empty() { "file".to_string() } else { trimmed.to_string() };
  if reserved(&name) {
    name.insert(0, '_');
  }
  shorten(&name, 180)
}

// CON, PRN, AUX, NUL, COM0-9, LPT0-9 (and the superscript forms), CONIN$ and
// CONOUT$ name devices, with or without an extension.
fn reserved(name: &str) -> bool {
  let stem = name.split('.').next().unwrap_or("").trim_end().to_uppercase();
  if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") {
    return true;
  }
  let mut chars = stem.chars();
  let head: String = chars.by_ref().take(3).collect();
  let tail: Vec<char> = chars.collect();
  (head == "COM" || head == "LPT") && tail.len() == 1 && matches!(tail[0], '0'..='9' | '¹' | '²' | '³')
}

// Cuts the part before the extension so the whole name is at most `max`
// UTF-16 units.
fn shorten(name: &str, max: usize) -> String {
  let units = |s: &str| s.encode_utf16().count();
  if units(name) <= max {
    return name.to_string();
  }
  let (stem, ext) = match name.rfind('.') {
    Some(dot) if dot > 0 && units(&name[dot..]) <= 16 => (&name[..dot], &name[dot..]),
    _ => (name, ""),
  };
  let room = max - units(ext);
  let mut out = String::new();
  for c in stem.chars() {
    if units(&out) + c.len_utf16() > room {
      break;
    }
    out.push(c);
  }
  let out = out.trim_end_matches(|c: char| c == '.' || c.is_whitespace()).to_string();
  format!("{out}{ext}")
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::fs::FileTimes;
  use std::os::windows::fs::{FileTimesExt, OpenOptionsExt};

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("island-shelf-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn file_at(dir: &Path, name: &str, minutes_ago: u64) {
    let path = dir.join(name);
    fs::write(&path, b"marker").unwrap();
    let when = SystemTime::now() - Duration::from_secs(minutes_ago * 60);
    let file = OpenOptions::new().write(true).open(&path).unwrap();
    file.set_times(FileTimes::new().set_modified(when).set_created(when)).unwrap();
  }

  #[test]
  fn names_are_made_safe() {
    assert_eq!(sanitize_name("report.pdf"), "report.pdf");
    assert_eq!(sanitize_name("../../marker.exe"), "marker.exe");
    assert_eq!(sanitize_name(r"C:\scratch\dir\marker.txt"), "marker.txt");
    assert_eq!(sanitize_name("a<b>c:d\"e|f?g*h.txt"), "a_b_c_d_e_f_g_h.txt");
    assert_eq!(sanitize_name("tab\there\u{0}.txt"), "tab_here_.txt");
    assert_eq!(sanitize_name(".hidden"), "hidden");
    assert_eq!(sanitize_name("...txt"), "txt");
    assert_eq!(sanitize_name(" . name . "), "name");
    assert_eq!(sanitize_name("trailing dots..."), "trailing dots");
    assert_eq!(sanitize_name(""), "file");
    assert_eq!(sanitize_name("   "), "file");
    assert_eq!(sanitize_name("dir/"), "file");
    assert_eq!(sanitize_name("résumé ünï.pdf"), "résumé ünï.pdf");
  }

  #[test]
  fn device_names_get_an_underscore() {
    assert_eq!(sanitize_name("CON"), "_CON");
    assert_eq!(sanitize_name("con.txt"), "_con.txt");
    assert_eq!(sanitize_name("Nul .tar.gz"), "_Nul .tar.gz");
    assert_eq!(sanitize_name("COM1.log"), "_COM1.log");
    assert_eq!(sanitize_name("lpt9"), "_lpt9");
    assert_eq!(sanitize_name("COM¹"), "_COM¹");
    assert_eq!(sanitize_name("conout$"), "_conout$");
    assert_eq!(sanitize_name("CONSOLE.txt"), "CONSOLE.txt");
    assert_eq!(sanitize_name("COM10"), "COM10");
    assert_eq!(sanitize_name("auxiliary"), "auxiliary");
  }

  #[test]
  fn long_names_keep_their_extension() {
    let name = sanitize_name(&format!("{}.xlsx", "é".repeat(300)));
    assert!(name.encode_utf16().count() <= 180);
    assert!(name.ends_with(".xlsx"));
    let no_ext = sanitize_name(&"m".repeat(400));
    assert_eq!(no_ext.len(), 180);
  }

  #[test]
  fn taken_names_are_numbered() {
    assert_eq!(numbered("a.txt", 2), "a (2).txt");
    assert_eq!(numbered("archive.tar.gz", 3), "archive.tar (3).gz");
    assert_eq!(numbered("noext", 2), "noext (2)");
    let dir = scratch("unique");
    let (first, _) = create_unique(&dir, "marker.txt").unwrap();
    let (second, _) = create_unique(&dir, "marker.txt").unwrap();
    let (third, _) = create_unique(&dir, "MARKER.TXT").unwrap();
    assert_eq!(first.file_name().unwrap(), "marker.txt");
    assert_eq!(second.file_name().unwrap(), "marker (2).txt");
    assert_eq!(third.file_name().unwrap(), "MARKER (3).TXT");
    fs::create_dir(dir.join("folder.txt")).unwrap();
    let (beside, _) = create_unique(&dir, "folder.txt").unwrap();
    assert_eq!(beside.file_name().unwrap(), "folder (2).txt");
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn lists_shelf_files_then_the_three_newest_downloads() {
    let shelf_dir = scratch("list-shelf");
    let downloads = scratch("list-downloads");
    file_at(&shelf_dir, "older.txt", 30);
    file_at(&shelf_dir, "newer.txt", 10);
    fs::create_dir(shelf_dir.join("a folder")).unwrap();
    for (i, name) in ["d1.txt", "d2.txt", "d3.txt", "d4.txt", "d5.txt"].iter().enumerate() {
      file_at(&downloads, name, 50 - i as u64 * 10);
    }
    file_at(&downloads, "going.crdownload", 0);
    file_at(&downloads, "going.part", 0);
    file_at(&downloads, "scratch.TMP", 0);
    OpenOptions::new().write(true).create_new(true).attributes(HIDDEN).open(downloads.join("hidden.txt")).unwrap();

    let shelf = Shelf::with_dirs(shelf_dir.clone(), Some(downloads.clone()));
    let names: Vec<(String, Source)> = shelf.list().into_iter().map(|e| (e.name, e.source)).collect();
    assert_eq!(
      names,
      vec![
        ("newer.txt".to_string(), Source::Shelf),
        ("older.txt".to_string(), Source::Shelf),
        ("d5.txt".to_string(), Source::Downloads),
        ("d4.txt".to_string(), Source::Downloads),
        ("d3.txt".to_string(), Source::Downloads),
      ]
    );
    let _ = fs::remove_dir_all(&shelf_dir);
    let _ = fs::remove_dir_all(&downloads);
  }

  #[test]
  fn ids_resolve_only_to_files_the_list_shows() {
    let shelf_dir = scratch("resolve-shelf");
    let downloads = scratch("resolve-downloads");
    file_at(&shelf_dir, "marker.txt", 5);
    for (i, name) in ["d1.txt", "d2.txt", "d3.txt", "d4.txt"].iter().enumerate() {
      file_at(&downloads, name, 40 - i as u64 * 10);
    }
    OpenOptions::new().write(true).create_new(true).attributes(HIDDEN).open(shelf_dir.join("hidden.txt")).unwrap();
    let shelf = Shelf::with_dirs(shelf_dir.clone(), Some(downloads.clone()));

    let id = id_for(Source::Shelf, "marker.txt");
    let entry = shelf.resolve(&id).expect("the shelf file resolves");
    assert_eq!(entry.path, dunce::canonicalize(shelf_dir.join("marker.txt")).unwrap());
    // Ids do not carry the name, and do not depend on its case.
    assert!(!id.contains("marker"));
    assert_eq!(id, id_for(Source::Shelf, "MARKER.TXT"));
    // The oldest download is past the three shown.
    assert!(shelf.resolve(&id_for(Source::Downloads, "d1.txt")).is_err());
    assert!(shelf.resolve(&id_for(Source::Downloads, "d4.txt")).is_ok());
    // The same name, but asked for in the other folder.
    assert!(shelf.resolve(&id_for(Source::Downloads, "marker.txt")).is_err());
    assert!(shelf.resolve(&id_for(Source::Shelf, "hidden.txt")).is_err());
    for bad in ["", "x", "s", "s0000000000000000", r"s..\..\marker.txt", "C:\\Windows\\notepad.exe", "d"] {
      assert!(shelf.resolve(bad).is_err(), "{bad:?} should not resolve");
    }
    let _ = fs::remove_dir_all(&shelf_dir);
    let _ = fs::remove_dir_all(&downloads);
  }

  #[test]
  fn saving_numbers_a_taken_name_and_moves_the_rev() {
    let shelf_dir = scratch("save");
    let shelf = Shelf::with_dirs(shelf_dir.clone(), None);
    let rev = shelf.rev();
    let first = shelf.save("../marker.txt", b"one").unwrap();
    let second = shelf.save("marker.txt", b"two").unwrap();
    assert_eq!(first.name, "marker.txt");
    assert_eq!(second.name, "marker (2).txt");
    assert_eq!(fs::read(&second.path).unwrap(), b"two");
    assert_eq!(second.size, 3);
    assert!(shelf.rev() >= rev + 2);
    assert_eq!(shelf.list().len(), 2);
    let _ = fs::remove_dir_all(&shelf_dir);
  }

  #[test]
  fn a_rescan_moves_the_rev_only_when_the_list_changes() {
    let shelf_dir = scratch("rescan");
    let shelf = Shelf::with_dirs(shelf_dir.clone(), None);
    let rev = shelf.rev();
    std::thread::sleep(Duration::from_millis(950));
    shelf.rescan();
    assert_eq!(shelf.rev(), rev);
    file_at(&shelf_dir, "marker.txt", 1);
    std::thread::sleep(Duration::from_millis(950));
    shelf.rescan();
    assert_eq!(shelf.rev(), rev + 1);
    let _ = fs::remove_dir_all(&shelf_dir);
  }

  #[test]
  fn image_files_get_thumbnails() {
    let shelf_dir = scratch("thumbs");
    let image = image::RgbaImage::from_pixel(300, 200, image::Rgba([10, 200, 30, 255]));
    fs::write(shelf_dir.join("marker.png"), imaging::encode_png(&image, true).unwrap()).unwrap();
    fs::write(shelf_dir.join("marker.txt"), b"not an image").unwrap();
    fs::write(shelf_dir.join("broken.jpg"), b"not a jpeg").unwrap();
    let shelf = Shelf::with_dirs(shelf_dir.clone(), None);
    for entry in shelf.list() {
      let thumb = shelf.thumb(&entry);
      match entry.name.as_str() {
        "marker.png" => {
          let png = thumb.expect("a thumbnail");
          let small = imaging::decode(&png, None).unwrap();
          assert_eq!(small.dimensions(), (240, 160));
        }
        _ => assert!(thumb.is_none()),
      }
    }
    let _ = fs::remove_dir_all(&shelf_dir);
  }
}
