// The clipboard history on disk. It never leaves this computer: everything is
// encrypted with DPAPI for the signed-in Windows account and kept in the app's
// local data folder, in a "clip" folder:
//
//   index.bin   every item's details, small payloads inline
//   <id>.bin    one per image (and per long text), written once
//
// Writes go to a temporary file first and are then renamed over the old one.

use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use super::history::{self, Item, Payload};
use super::win;

const INDEX: &str = "index.bin";

pub struct Store {
  dir: PathBuf,
}

impl Store {
  pub fn new(dir: PathBuf) -> Store {
    Store { dir }
  }

  fn write_sealed(&self, name: &str, plain: &[u8]) -> bool {
    let Some(sealed) = win::protect(plain) else {
      return false;
    };
    if fs::create_dir_all(&self.dir).is_err() {
      return false;
    }
    let temp = self.dir.join(format!("{name}.tmp"));
    if fs::write(&temp, &sealed).is_err() {
      let _ = fs::remove_file(&temp);
      return false;
    }
    if fs::rename(&temp, self.dir.join(name)).is_err() {
      let _ = fs::remove_file(&temp);
      return false;
    }
    true
  }

  fn read_sealed(&self, name: &str) -> Option<Vec<u8>> {
    win::unprotect(&fs::read(self.dir.join(name)).ok()?)
  }

  /// Writes the payload files the snapshot lists. Returns the ids written.
  pub fn write_blobs(&self, blobs: &[(String, Arc<[u8]>)]) -> Vec<String> {
    blobs.iter().filter(|(id, data)| self.write_sealed(&format!("{id}.bin"), data)).map(|(id, _)| id.clone()).collect()
  }

  /// Writes the index, then removes payload files nothing refers to any more.
  pub fn write_index(&self, index: &[u8], live: &HashSet<String>) -> bool {
    if !self.write_sealed(INDEX, index) {
      return false;
    }
    self.sweep(live);
    true
  }

  fn sweep(&self, live: &HashSet<String>) {
    let Ok(entries) = fs::read_dir(&self.dir) else {
      return;
    };
    for entry in entries.flatten() {
      let name = entry.file_name().to_string_lossy().into_owned();
      if name == INDEX {
        continue;
      }
      let stale = match name.strip_suffix(".bin") {
        Some(id) => !live.contains(id),
        None => name.ends_with(".tmp"),
      };
      if stale {
        let _ = fs::remove_file(entry.path());
      }
    }
  }

  /// The saved history. Anything that cannot be read is left out: a missing
  /// image file leaves the item with its thumbnail only, a missing text or
  /// file list drops the item. A damaged or foreign index starts the history
  /// over.
  pub fn load(&self) -> Vec<Item> {
    let Some(index) = self.read_sealed(INDEX) else {
      return Vec::new();
    };
    let Some(entries) = history::decode(&index) else {
      return Vec::new();
    };
    let mut items = Vec::with_capacity(entries.len());
    for (mut item, payload) in entries {
      match payload {
        Payload::None => {}
        Payload::Inline(bytes) => item.data = Some(Arc::from(bytes)),
        Payload::Blob(len) => {
          match self.read_sealed(&format!("{}.bin", item.id)) {
            Some(bytes) if bytes.len() as u64 == len => {
              item.data = Some(Arc::from(bytes));
              item.saved = true;
            }
            _ => {}
          }
        }
      }
      if item.data.is_none() && item.kind != history::Kind::Image {
        continue;
      }
      items.push(item);
    }
    items
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::island::history::History;

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("island-store-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
  }

  fn save(store: &Store, history: &mut History) {
    let blobs: Vec<(String, Arc<[u8]>)> = history
      .items
      .iter()
      .filter(|i| i.in_blob() && !i.saved)
      .filter_map(|i| i.data.clone().map(|d| (i.id.clone(), d)))
      .collect();
    let written = store.write_blobs(&blobs);
    for item in history.items.iter_mut() {
      if written.contains(&item.id) {
        item.saved = true;
      }
    }
    let live: HashSet<String> = history.items.iter().filter(|i| i.saved && i.data.is_some()).map(|i| i.id.clone()).collect();
    assert!(store.write_index(&history::encode(&history.items), &live));
  }

  #[test]
  fn saves_encrypted_and_loads_back() {
    let dir = scratch("round");
    let store = Store::new(dir.clone());
    let mut h = History::default();
    h.add(Item::text("island store marker", 1_000));
    h.add(Item::image(Some(vec![9u8; 5000]), Some(vec![1, 2]), 42, 2_000));
    let long = "long marker ".repeat(10_000);
    h.add(Item::text(&long, 3_000));
    save(&store, &mut h);

    // Nothing on disk reads as the plain text.
    for entry in fs::read_dir(&dir).unwrap().flatten() {
      let bytes = fs::read(entry.path()).unwrap();
      assert!(!bytes.windows(19).any(|w| w == b"island store marker"));
      assert!(!bytes.windows(11).any(|w| w == b"long marker"));
    }
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);

    let loaded = Store::new(dir.clone()).load();
    assert_eq!(loaded.len(), 3);
    assert_eq!(loaded[0].text_value().as_deref(), Some(long.as_str()));
    assert_eq!(loaded[1].data.as_deref(), Some(&[9u8; 5000][..]));
    assert_eq!(loaded[2].text_value().as_deref(), Some("island store marker"));

    // Removing the image leaves its file behind only until the next save.
    let image_id = loaded[1].id.clone();
    let mut h = History::new(loaded);
    h.remove(&image_id);
    save(&store, &mut h);
    assert!(!dir.join(format!("{image_id}.bin")).exists());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_missing_image_file_keeps_the_thumbnail() {
    let dir = scratch("missing");
    let store = Store::new(dir.clone());
    let mut h = History::default();
    h.add(Item::image(Some(vec![3u8; 100]), Some(vec![7, 7]), 1, 1_000));
    save(&store, &mut h);
    let id = h.items[0].id.clone();
    fs::remove_file(dir.join(format!("{id}.bin"))).unwrap();
    let loaded = store.load();
    assert_eq!(loaded.len(), 1);
    assert!(loaded[0].data.is_none());
    assert_eq!(loaded[0].thumb.as_deref(), Some(&[7u8, 7][..]));
    let _ = fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_damaged_index_starts_over() {
    let dir = scratch("damaged");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(INDEX), b"not encrypted at all").unwrap();
    assert!(Store::new(dir.clone()).load().is_empty());
    let _ = fs::remove_dir_all(&dir);
  }
}
