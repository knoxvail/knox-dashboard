// The clipboard history in memory, the rules for how long things stay, and
// the format it is saved in (store.rs encrypts that and writes it).

use std::sync::Arc;

/// Unpinned items go three days after they were copied, or after they were
/// unpinned if that was later.
pub const KEEP_MS: u64 = 3 * 24 * 60 * 60 * 1000;
/// At most this many unpinned texts and file lists. Pinned items do not count.
pub const MAX_UNPINNED: usize = 40;
/// At most this many unpinned images, counted on their own, so copied text
/// never pushes a screenshot out.
pub const MAX_IMAGES: usize = 24;
/// The whole history, saved, stays under about this size.
pub const BUDGET: usize = 150 * 1024 * 1024;
/// Payloads up to this size are saved inside the index; larger ones, and every
/// image, in a file of their own.
pub const INLINE_MAX: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
  Text,
  Image,
  Files,
}

impl Kind {
  pub fn name(self) -> &'static str {
    match self {
      Kind::Text => "text",
      Kind::Image => "image",
      Kind::Files => "files",
    }
  }
  fn code(self) -> u8 {
    match self {
      Kind::Text => 0,
      Kind::Image => 1,
      Kind::Files => 2,
    }
  }
  fn from_code(code: u8) -> Option<Kind> {
    match code {
      0 => Some(Kind::Text),
      1 => Some(Kind::Image),
      2 => Some(Kind::Files),
      _ => None,
    }
  }
}

#[derive(Clone, Debug)]
pub struct Item {
  pub id: String,
  pub kind: Kind,
  /// When it was copied, or last put back on the clipboard. Milliseconds.
  pub at: u64,
  /// When the three days started: `at`, or the moment it was unpinned.
  pub kept: u64,
  pub pinned: bool,
  /// A hash of the content, to spot the same thing copied again.
  pub sig: u64,
  pub preview: String,
  /// A small PNG, images only.
  pub thumb: Option<Arc<[u8]>>,
  /// The content: UTF-8 text, a PNG, or file paths joined by NUL. An image
  /// that is not kept in full has none.
  pub data: Option<Arc<[u8]>>,
  /// Whether `data` is already in its own file on disk. Not saved.
  pub saved: bool,
}

impl Item {
  pub fn text(text: &str, at: u64) -> Item {
    Item::new(Kind::Text, text_preview(text), None, Some(text.as_bytes().to_vec()), fnv(text.as_bytes()), at)
  }

  pub fn files(paths: &[String], at: u64) -> Item {
    let joined = paths.join("\0");
    Item::new(Kind::Files, files_preview(paths), None, Some(joined.clone().into_bytes()), fnv(joined.as_bytes()), at)
  }

  pub fn image(png: Option<Vec<u8>>, thumb: Option<Vec<u8>>, sig: u64, at: u64) -> Item {
    Item::new(Kind::Image, String::new(), thumb, png, sig, at)
  }

  fn new(kind: Kind, preview: String, thumb: Option<Vec<u8>>, data: Option<Vec<u8>>, sig: u64, at: u64) -> Item {
    Item {
      id: String::new(),
      kind,
      at,
      kept: at,
      pinned: false,
      sig,
      preview,
      thumb: thumb.map(Arc::from),
      data: data.map(Arc::from),
      saved: false,
    }
  }

  #[cfg(test)]
  pub fn text_value(&self) -> Option<String> {
    match self.kind {
      Kind::Text => self.data.as_ref().map(|data| String::from_utf8_lossy(data).into_owned()),
      _ => None,
    }
  }

  pub fn paths(&self) -> Vec<String> {
    match (self.kind, &self.data) {
      (Kind::Files, Some(data)) => String::from_utf8_lossy(data).split('\0').filter(|p| !p.is_empty()).map(String::from).collect(),
      _ => Vec::new(),
    }
  }

  /// Roughly what the item takes up saved.
  pub fn size(&self) -> usize {
    64 + self.id.len()
      + self.preview.len()
      + self.thumb.as_ref().map_or(0, |t| t.len())
      + self.data.as_ref().map_or(0, |d| d.len())
  }

  fn same_content(&self, other: &Item) -> bool {
    if self.kind != other.kind || self.sig != other.sig {
      return false;
    }
    match (self.kind, &self.data, &other.data) {
      // Text and file lists are compared in full, not just by hash.
      (Kind::Text | Kind::Files, Some(a), Some(b)) => a == b,
      (Kind::Image, _, _) => true,
      _ => false,
    }
  }

  /// Whether the payload is saved in a file of its own.
  pub fn in_blob(&self) -> bool {
    self.kind == Kind::Image || self.data.as_ref().is_some_and(|d| d.len() > INLINE_MAX)
  }
}

/// First 120 characters with every run of whitespace made one space. It never
/// starts or ends with a space.
pub fn text_preview(text: &str) -> String {
  let mut out = String::new();
  let mut count = 0;
  let mut space = false;
  for c in text.chars() {
    if c.is_whitespace() {
      space = count > 0;
      continue;
    }
    if c.is_control() {
      continue;
    }
    if space {
      if count + 1 >= 120 {
        break;
      }
      out.push(' ');
      count += 1;
      space = false;
    }
    if count >= 120 {
      break;
    }
    out.push(c);
    count += 1;
  }
  out
}

/// The file names, without folders, joined by ", ". A very long list stops
/// after 200 names with "…".
pub fn files_preview(paths: &[String]) -> String {
  let names: Vec<&str> = paths
    .iter()
    .take(200)
    .map(|p| p.rsplit(['\\', '/']).find(|part| !part.is_empty()).unwrap_or(p.as_str()))
    .collect();
  let mut out = names.join(", ");
  if paths.len() > 200 {
    out.push_str(", …");
  }
  out
}

/// FNV-1a, 64 bit. Saved with each item, so it has to stay the same from one
/// build to the next, which the standard library's hasher does not promise.
pub fn fnv(bytes: &[u8]) -> u64 {
  let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
  for &b in bytes {
    hash ^= b as u64;
    hash = hash.wrapping_mul(0x0100_0000_01b3);
  }
  hash
}

#[derive(Default)]
pub struct History {
  /// Newest first.
  pub items: Vec<Item>,
  counter: u64,
}

impl History {
  pub fn new(items: Vec<Item>) -> History {
    History { items, counter: 0 }
  }

  fn fresh_id(&mut self, at: u64) -> String {
    loop {
      self.counter += 1;
      let id = format!("{at:x}-{:x}", self.counter);
      if !self.items.iter().any(|item| item.id == id) {
        return id;
      }
    }
  }

  /// Adds a new item at the top. The same content as the newest item is
  /// dropped; the same content as an older item moves that item to the top
  /// instead of adding a second copy. Returns whether anything changed.
  pub fn add(&mut self, mut item: Item) -> bool {
    if let Some(at) = self.items.iter().position(|old| old.same_content(&item)) {
      if at == 0 {
        return false;
      }
      let mut old = self.items.remove(at);
      old.at = item.at;
      old.kept = old.kept.max(item.at);
      if old.data.is_none() && item.data.is_some() {
        old.data = item.data.take();
        old.saved = false;
      }
      self.items.insert(0, old);
      return true;
    }
    if item.id.is_empty() || self.items.iter().any(|old| old.id == item.id) {
      item.id = self.fresh_id(item.at);
    }
    self.items.insert(0, item);
    true
  }

  pub fn get(&self, id: &str) -> Option<&Item> {
    self.items.iter().find(|item| item.id == id)
  }

  /// Moves an item to the top, as just copied.
  pub fn bring_to_top(&mut self, id: &str, now: u64) -> bool {
    let Some(at) = self.items.iter().position(|item| item.id == id) else {
      return false;
    };
    let mut item = self.items.remove(at);
    item.at = now;
    item.kept = item.kept.max(now);
    self.items.insert(0, item);
    true
  }

  pub fn pin(&mut self, id: &str, pinned: bool, now: u64) -> bool {
    let Some(item) = self.items.iter_mut().find(|item| item.id == id) else {
      return false;
    };
    if item.pinned && !pinned {
      // The three days start over when an item is unpinned, so it does not
      // vanish the moment it is let go.
      item.kept = now;
    }
    item.pinned = pinned;
    true
  }

  pub fn remove(&mut self, id: &str) -> bool {
    let before = self.items.len();
    self.items.retain(|item| item.id != id);
    self.items.len() != before
  }

  pub fn clear_unpinned(&mut self) -> bool {
    let before = self.items.len();
    self.items.retain(|item| item.pinned);
    self.items.len() != before
  }

  pub fn size(&self) -> usize {
    self.items.iter().map(Item::size).sum()
  }

  /// Applies the rules, oldest things first. Returns whether anything changed.
  pub fn prune(&mut self, now: u64) -> bool {
    let mut changed = false;

    // Three days, then the newest unpinned items, images counted on their own.
    let (mut images, mut others) = (0, 0);
    self.items.retain(|item| {
      if item.pinned {
        return true;
      }
      if now.saturating_sub(item.kept.max(item.at)) > KEEP_MS {
        changed = true;
        return false;
      }
      let (count, max) = if item.kind == Kind::Image { (&mut images, MAX_IMAGES) } else { (&mut others, MAX_UNPINNED) };
      *count += 1;
      if *count > max {
        changed = true;
        return false;
      }
      true
    });

    // The size budget: the oldest unpinned full images give way first, then
    // the oldest unpinned items, then the oldest pinned full images.
    while self.size() > BUDGET {
      if let Some(item) = self.items.iter_mut().rev().find(|i| !i.pinned && i.kind == Kind::Image && i.data.is_some()) {
        item.data = None;
      } else if let Some(at) = self.items.iter().rposition(|i| !i.pinned) {
        self.items.remove(at);
      } else if let Some(item) = self.items.iter_mut().rev().find(|i| i.kind == Kind::Image && i.data.is_some()) {
        item.data = None;
      } else {
        break;
      }
      changed = true;
    }
    changed
  }
}

// The saved index: every item's details, small payloads inline, and for the
// rest the length of the payload file. Little-endian throughout.
//
//   "KDIH" 1  count:u32
//   per item: id:str kind:u8 at:u64 kept:u64 pinned:u8 sig:u64 preview:str
//             thumb:bytes  payload: 0 | 1 bytes | 2 len:u64
//   str and bytes are a u32 length and then the bytes.

const MAGIC: &[u8; 4] = b"KDIH";
const VERSION: u8 = 1;

pub enum Payload {
  None,
  Inline(Vec<u8>),
  /// In "<id>.bin" next to the index, this many bytes long.
  Blob(u64),
}

fn put_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
  out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
  out.extend_from_slice(bytes);
}

/// The index for these items. An item whose payload belongs in a file of its
/// own is written with it only if `saved` says the file is there; an image
/// without it keeps its thumbnail, and text or files without it are left out
/// until the next save.
pub fn encode(items: &[Item]) -> Vec<u8> {
  let mut out = Vec::new();
  out.extend_from_slice(MAGIC);
  out.push(VERSION);
  let count_at = out.len();
  out.extend_from_slice(&0u32.to_le_bytes());
  let mut count: u32 = 0;
  for item in items {
    let payload = match &item.data {
      None => 0u8,
      Some(_) if !item.in_blob() => 1,
      Some(_) if item.saved => 2,
      Some(_) if item.kind == Kind::Image => 0,
      Some(_) => continue,
    };
    count += 1;
    put_bytes(&mut out, item.id.as_bytes());
    out.push(item.kind.code());
    out.extend_from_slice(&item.at.to_le_bytes());
    out.extend_from_slice(&item.kept.to_le_bytes());
    out.push(item.pinned as u8);
    out.extend_from_slice(&item.sig.to_le_bytes());
    put_bytes(&mut out, item.preview.as_bytes());
    put_bytes(&mut out, item.thumb.as_deref().unwrap_or(&[]));
    out.push(payload);
    match (payload, &item.data) {
      (1, Some(data)) => put_bytes(&mut out, data),
      (2, Some(data)) => out.extend_from_slice(&(data.len() as u64).to_le_bytes()),
      _ => {}
    }
  }
  out[count_at..count_at + 4].copy_from_slice(&count.to_le_bytes());
  out
}

struct Reader<'a> {
  data: &'a [u8],
  at: usize,
}

impl Reader<'_> {
  fn take(&mut self, n: usize) -> Option<&[u8]> {
    let end = self.at.checked_add(n)?;
    let out = self.data.get(self.at..end)?;
    self.at = end;
    Some(out)
  }
  fn u8(&mut self) -> Option<u8> {
    Some(self.take(1)?[0])
  }
  fn u32(&mut self) -> Option<u32> {
    Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
  }
  fn u64(&mut self) -> Option<u64> {
    Some(u64::from_le_bytes(self.take(8)?.try_into().ok()?))
  }
  fn bytes(&mut self) -> Option<Vec<u8>> {
    let n = self.u32()? as usize;
    Some(self.take(n)?.to_vec())
  }
  fn string(&mut self) -> Option<String> {
    String::from_utf8(self.bytes()?).ok()
  }
}

/// The items in a saved index, each with where its payload is. Nothing if the
/// index is damaged.
pub fn decode(data: &[u8]) -> Option<Vec<(Item, Payload)>> {
  let mut r = Reader { data, at: 0 };
  if r.take(4)? != MAGIC || r.u8()? != VERSION {
    return None;
  }
  let count = r.u32()?;
  let mut out = Vec::new();
  for _ in 0..count {
    let id = r.string()?;
    let kind = Kind::from_code(r.u8()?)?;
    let at = r.u64()?;
    let kept = r.u64()?;
    let pinned = r.u8()? != 0;
    let sig = r.u64()?;
    let preview = r.string()?;
    let thumb = r.bytes()?;
    let payload = match r.u8()? {
      0 => Payload::None,
      1 => Payload::Inline(r.bytes()?),
      2 => Payload::Blob(r.u64()?),
      _ => return None,
    };
    // Ids become file names, so only the shape fresh_id makes is taken.
    if id.is_empty() || id.len() > 40 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
      return None;
    }
    let item = Item {
      id,
      kind,
      at,
      kept,
      pinned,
      sig,
      preview,
      thumb: (!thumb.is_empty()).then(|| Arc::from(thumb)),
      data: None,
      saved: false,
    };
    out.push((item, payload));
  }
  Some(out)
}

#[cfg(test)]
mod tests {
  use super::*;

  const NOW: u64 = 1_800_000_000_000;
  const MINUTE: u64 = 60_000;

  fn text(history: &mut History, value: &str, at: u64) -> String {
    history.add(Item::text(value, at));
    history.items[0].id.clone()
  }

  fn image(history: &mut History, n: u64, at: u64, size: usize) -> String {
    history.add(Item::image(Some(vec![n as u8; size]), Some(vec![1, 2, 3]), n, at));
    history.items[0].id.clone()
  }

  #[test]
  fn previews_collapse_whitespace_and_stop_at_120_characters() {
    assert_eq!(text_preview("  marker\n\n\tone   two \r\n"), "marker one two");
    let long = "word ".repeat(100);
    let preview = text_preview(&long);
    assert!(preview.starts_with("word word "));
    assert!(preview.chars().count() <= 120 && preview.chars().count() >= 115);
    assert!(!preview.ends_with(' '));
    assert_eq!(text_preview(&"é".repeat(300)).chars().count(), 120);
    assert_eq!(text_preview("a\u{0}b"), "ab");
  }

  #[test]
  fn file_previews_are_names_without_folders() {
    let paths = vec![r"C:\scratch\one.txt".to_string(), r"C:\scratch\sub folder\".to_string(), "two.pdf".to_string()];
    assert_eq!(files_preview(&paths), "one.txt, sub folder, two.pdf");
  }

  #[test]
  fn the_same_text_as_the_newest_is_dropped() {
    let mut h = History::default();
    text(&mut h, "marker", NOW);
    assert!(!h.add(Item::text("marker", NOW + 1)));
    assert_eq!(h.items.len(), 1);
    assert_eq!(h.items[0].at, NOW);
  }

  #[test]
  fn the_same_text_as_an_older_item_moves_it_to_the_top() {
    let mut h = History::default();
    let first = text(&mut h, "marker one", NOW);
    text(&mut h, "marker two", NOW + 1);
    assert!(h.add(Item::text("marker one", NOW + 2)));
    assert_eq!(h.items.len(), 2);
    assert_eq!(h.items[0].id, first);
    assert_eq!(h.items[0].at, NOW + 2);
  }

  #[test]
  fn ids_are_unique() {
    let mut h = History::default();
    for n in 0..50 {
      text(&mut h, &format!("marker {n}"), NOW);
    }
    let mut ids: Vec<&str> = h.items.iter().map(|i| i.id.as_str()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 50);
  }

  #[test]
  fn unpinned_items_expire_after_three_days() {
    let mut h = History::default();
    let old = text(&mut h, "old marker", NOW - KEEP_MS - MINUTE);
    let pinned = text(&mut h, "old pinned marker", NOW - KEEP_MS - MINUTE);
    h.pin(&pinned, true, NOW - KEEP_MS);
    let fresh = text(&mut h, "fresh marker", NOW - KEEP_MS + MINUTE);
    assert!(h.prune(NOW));
    assert!(h.get(&old).is_none());
    assert!(h.get(&pinned).is_some());
    assert!(h.get(&fresh).is_some());
    assert!(!h.prune(NOW));
  }

  #[test]
  fn unpinning_starts_the_three_days_over() {
    let mut h = History::default();
    let id = text(&mut h, "marker", NOW - 10 * KEEP_MS);
    h.pin(&id, true, NOW - 9 * KEEP_MS);
    h.pin(&id, false, NOW);
    h.prune(NOW + KEEP_MS - MINUTE);
    assert!(h.get(&id).is_some());
    h.prune(NOW + KEEP_MS + MINUTE);
    assert!(h.get(&id).is_none());
  }

  #[test]
  fn keeps_forty_unpinned_items_and_every_pinned_one() {
    let mut h = History::default();
    let mut pinned = Vec::new();
    for n in 0..60u64 {
      let id = text(&mut h, &format!("marker {n}"), NOW + n);
      if n % 10 == 0 {
        pinned.push(id.clone());
        h.pin(&id, true, NOW + n);
      }
    }
    h.prune(NOW + 100);
    assert_eq!(h.items.iter().filter(|i| !i.pinned).count(), MAX_UNPINNED);
    assert_eq!(h.items.iter().filter(|i| i.pinned).count(), pinned.len());
    // The ones that went are the oldest.
    assert!(h.items.iter().any(|i| i.preview == "marker 59"));
    assert!(!h.items.iter().any(|i| i.preview == "marker 1"));
    // Still newest first.
    assert!(h.items.windows(2).all(|w| w[0].at >= w[1].at));
  }

  #[test]
  fn keeps_twenty_four_unpinned_images_in_full() {
    let mut h = History::default();
    let pinned = image(&mut h, 100, NOW, 10);
    h.pin(&pinned, true, NOW);
    for n in 0..30u64 {
      image(&mut h, n, NOW + 1 + n, 10);
    }
    h.prune(NOW + 100);
    assert_eq!(h.items.len(), MAX_IMAGES + 1);
    assert!(h.items.iter().all(|i| i.data.is_some()));
    assert!(h.get(&pinned).is_some());
    // The ones that went are the oldest.
    assert_eq!(h.items[MAX_IMAGES - 1].sig, 30 - MAX_IMAGES as u64);
  }

  #[test]
  fn text_and_images_do_not_push_each_other_out() {
    let mut h = History::default();
    let shot = image(&mut h, 500, NOW, 10);
    let note = text(&mut h, "first marker", NOW + 1);
    for n in 0..60u64 {
      text(&mut h, &format!("marker {n}"), NOW + 2 + n);
    }
    h.prune(NOW + 100);
    assert!(h.get(&shot).unwrap().data.is_some());
    assert!(h.get(&note).is_none());
    let last = h.items[0].id.clone();
    for n in 0..60u64 {
      image(&mut h, n, NOW + 200 + n, 10);
    }
    h.prune(NOW + 300);
    assert!(h.get(&last).is_some());
    assert_eq!(h.items.iter().filter(|i| i.kind == Kind::Image).count(), MAX_IMAGES);
    assert_eq!(h.items.iter().filter(|i| i.kind == Kind::Text).count(), MAX_UNPINNED);
  }

  #[test]
  fn stays_under_the_size_budget() {
    let mut h = History::default();
    let big = BUDGET / 8;
    let text_id = text(&mut h, &"x".repeat(big), NOW);
    let pinned = image(&mut h, 200, NOW + 1, big);
    h.pin(&pinned, true, NOW + 1);
    for n in 0..9u64 {
      image(&mut h, n, NOW + 10 + n, big);
    }
    assert!(h.size() > BUDGET);
    h.prune(NOW + 100);
    assert!(h.size() <= BUDGET);
    // Older unpinned images gave up their data before any item went.
    assert!(h.get(&text_id).is_some());
    assert!(h.get(&pinned).unwrap().data.is_some());
    assert!(h.items[0].data.is_some());
    assert_eq!(h.items.len(), 11);
  }

  #[test]
  fn a_huge_text_goes_when_nothing_else_frees_enough() {
    let mut h = History::default();
    let pinned = text(&mut h, "pinned marker", NOW);
    h.pin(&pinned, true, NOW);
    text(&mut h, &"y".repeat(BUDGET), NOW + 1);
    h.prune(NOW + 2);
    assert_eq!(h.items.len(), 1);
    assert_eq!(h.items[0].id, pinned);
  }

  #[test]
  fn clear_keeps_pinned_items() {
    let mut h = History::default();
    let pinned = text(&mut h, "pinned marker", NOW);
    h.pin(&pinned, true, NOW);
    text(&mut h, "marker", NOW + 1);
    assert!(h.clear_unpinned());
    assert_eq!(h.items.len(), 1);
    assert!(!h.clear_unpinned());
  }

  // The bytes of a saved index, spelled out, so a change to the format that
  // would lose the history on people's disks fails here.
  #[test]
  fn a_history_already_on_disk_still_loads() {
    let mut saved = b"KDIH\x01\x02\x00\x00\x00".to_vec();
    // An image kept only as a thumbnail.
    saved.extend_from_slice(b"\x03\x00\x00\x00a-1\x01");
    saved.extend_from_slice(&NOW.to_le_bytes());
    saved.extend_from_slice(&NOW.to_le_bytes());
    saved.extend_from_slice(b"\x00\x07\x00\x00\x00\x00\x00\x00\x00");
    saved.extend_from_slice(b"\x00\x00\x00\x00\x02\x00\x00\x00\x05\x06\x00");
    // A pinned text.
    saved.extend_from_slice(b"\x03\x00\x00\x00b-2\x00");
    saved.extend_from_slice(&NOW.to_le_bytes());
    saved.extend_from_slice(&NOW.to_le_bytes());
    saved.extend_from_slice(b"\x01\x08\x00\x00\x00\x00\x00\x00\x00");
    saved.extend_from_slice(b"\x04\x00\x00\x00note\x00\x00\x00\x00\x01\x04\x00\x00\x00note");
    let items = decode(&saved).expect("decodes");
    assert_eq!(items.len(), 2);
    assert_eq!((items[0].0.id.as_str(), items[0].0.kind, items[0].0.sig), ("a-1", Kind::Image, 7));
    assert_eq!(items[0].0.thumb.as_deref(), Some(&[5u8, 6][..]));
    assert!(matches!(items[0].1, Payload::None));
    assert!(items[1].0.pinned);
    assert!(matches!(&items[1].1, Payload::Inline(bytes) if bytes == b"note"));
  }

  #[test]
  fn the_index_round_trips() {
    let mut h = History::default();
    let small = text(&mut h, "marker text", NOW);
    let big = text(&mut h, &"z".repeat(INLINE_MAX + 1), NOW + 1);
    h.add(Item::files(&[r"C:\scratch\a.txt".into(), r"C:\scratch\b.txt".into()], NOW + 2));
    let img = image(&mut h, 7, NOW + 3, 100);
    h.pin(&small, true, NOW + 4);
    for item in h.items.iter_mut() {
      if item.id == img {
        item.saved = true;
      }
    }
    // The big text's file is not written yet, so it waits for the next save.
    let decoded = decode(&encode(&h.items)).expect("decodes");
    assert_eq!(decoded.len(), 3);
    assert!(!decoded.iter().any(|(item, _)| item.id == big));
    let (item, payload) = decoded.iter().find(|(item, _)| item.id == small).unwrap();
    assert!(item.pinned);
    assert_eq!(item.preview, "marker text");
    assert!(matches!(payload, Payload::Inline(bytes) if bytes == b"marker text"));
    let (item, payload) = decoded.iter().find(|(item, _)| item.id == img).unwrap();
    assert_eq!(item.kind, Kind::Image);
    assert_eq!(item.thumb.as_deref(), Some(&[1u8, 2, 3][..]));
    assert!(matches!(payload, Payload::Blob(100)));
    let (item, _) = decoded.iter().find(|(item, _)| item.kind == Kind::Files).unwrap();
    assert_eq!(item.preview, "a.txt, b.txt");
  }

  #[test]
  fn a_damaged_index_reads_as_nothing() {
    let mut h = History::default();
    text(&mut h, "marker", NOW);
    let good = encode(&h.items);
    assert!(decode(&good[..good.len() - 3]).is_none());
    assert!(decode(b"KDIX\x01\0\0\0\0").is_none());
    assert!(decode(&[]).is_none());
  }
}
