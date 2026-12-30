// The top bar tools, the native half: clipboard history, screenshots dragged
// out as files, grab text (OCR), and the shelf with the newest downloads. The
// page (app/ in the repo) calls these commands through Tauri's bridge; each one
// is granted by name in capabilities/default.json.
//
// What reaches the page: clipboard previews and thumbnails, shelf and
// download file names, sizes and thumbnails. Nothing here sends anything over
// the network, and nothing here logs content or file names. The clipboard
// history is kept only on this computer, encrypted for the Windows account
// (store.rs). A screenshot, or a file of the bucket's,
// dragged out is a plain file for a while (outbox.rs).

mod clipboard;
mod grab;
mod history;
mod imaging;
mod outbox;
mod shelf;
mod store;
mod win;

use std::borrow::Cow;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use image::{ImageFormat, RgbaImage};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, Runtime, State, Webview};

use clipboard::{Captured, Clipboard, Write};
use grab::Grab;
use history::{History, Item, Kind};
use outbox::{Outbox, png_name};
use shelf::{Entry, Shelf};
use store::Store;

/// Images over this size as PNG keep only their thumbnail.
const MAX_IMAGE_BYTES: usize = 24 * 1024 * 1024;

const GONE: &str = "That item isn't in the history anymore.";
const NOT_HERE: &str = "These tools work only on the dashboard's own page.";

/// Managed state: everything the commands share.
pub struct Island(Arc<Core>);

struct Core {
  history: Mutex<History>,
  clip_rev: AtomicU64,
  save: Sender<()>,
  clipboard: Clipboard,
  grab: Grab,
  shelf: Shelf,
  store: Store,
  outbox: Outbox,
  /// The bucket's files the page has handed over, to be dragged out.
  bucket: Outbox,
}

fn now() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Core {
  fn history(&self) -> MutexGuard<'_, History> {
    self.history.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// The history changed: the page refetches, and it is saved soon.
  fn changed(&self) {
    self.clip_rev.fetch_add(1, Ordering::SeqCst);
    let _ = self.save.send(());
  }

  fn add(&self, item: Item) {
    let changed = {
      let mut history = self.history();
      let added = history.add(item);
      history.prune(now()) || added
    };
    if changed {
      self.changed();
    }
  }

  // Writes what changed: new payload files first, then the index, then the
  // payload files nothing refers to are removed.
  fn save_now(&self) {
    let blobs: Vec<(String, Arc<[u8]>)> = {
      let history = self.history();
      history
        .items
        .iter()
        .filter(|item| item.in_blob() && !item.saved)
        .filter_map(|item| item.data.clone().map(|data| (item.id.clone(), data)))
        .collect()
    };
    let written = self.store.write_blobs(&blobs);
    let (index, live) = {
      let mut history = self.history();
      for item in history.items.iter_mut() {
        if item.data.is_some() && written.contains(&item.id) {
          item.saved = true;
        }
      }
      let live: HashSet<String> = history.items.iter().filter(|i| i.saved && i.data.is_some()).map(|i| i.id.clone()).collect();
      (history::encode(&history.items), live)
    };
    self.store.write_index(&index, &live);
    self.tidy_out();
  }

  // The plain files made for drags go when their item is gone, or in time.
  fn tidy_out(&self) {
    let live: HashSet<String> = self.history().items.iter().map(|item| item.id.clone()).collect();
    self.outbox.tidy(&live, SystemTime::now());
    self.bucket.expire(SystemTime::now());
  }
}

/// Starts the clipboard watcher and the threads behind it, and hands the
/// commands their state. If the watcher cannot start, the commands are left
/// without state and reject, and the page hides the tools.
pub fn start<R: Runtime>(app: &tauri::App<R>) {
  let Ok(data) = app.path().app_local_data_dir() else {
    return;
  };
  let grab = Grab::new();
  let (captured_tx, captured_rx) = mpsc::channel();
  let Ok(clipboard) = clipboard::start(captured_tx, grab.images_first.clone()) else {
    return;
  };
  let (save_tx, save_rx) = mpsc::channel();
  let core = Arc::new(Core {
    history: Mutex::new(History::default()),
    clip_rev: AtomicU64::new(1),
    save: save_tx,
    clipboard,
    grab,
    shelf: Shelf::from_env(),
    store: Store::new(data.join("clip")),
    outbox: Outbox::new(data.join("out")),
    bucket: Outbox::new(data.join("bucket")),
  });
  let worker = core.clone();
  let _ = std::thread::Builder::new().name("island-capture".into()).spawn(move || capture_loop(worker, captured_rx));
  let saver = core.clone();
  let _ = std::thread::Builder::new().name("island-save".into()).spawn(move || save_loop(saver, save_rx));
  app.manage(Island(core));
}

fn capture_loop(core: Arc<Core>, captured: Receiver<Captured>) {
  for content in captured {
    match content {
      Captured::Text(text) => core.add(Item::text(&text, now())),
      Captured::Files(paths) => core.add(Item::files(&paths, now())),
      Captured::Png(png) => {
        let image = imaging::decode(&png, Some(ImageFormat::Png));
        image_captured(&core, image, Some(png));
      }
      Captured::Dib(dib) => image_captured(&core, imaging::decode_dib(&dib), None),
    }
  }
}

fn image_captured(core: &Arc<Core>, image: Option<RgbaImage>, png: Option<Vec<u8>>) {
  let grabbing = core.grab.take();
  let Some(image) = image else {
    if grabbing {
      core.grab.finish(false, None, Some("failed"));
    }
    return;
  };
  let png = png.or_else(|| imaging::encode_png(&image, true));
  let sig = match &png {
    Some(png) => history::fnv(png),
    None => history::fnv(image.as_raw()),
  };
  let thumb = imaging::thumbnail_png(&image);
  core.add(Item::image(png.filter(|png| png.len() <= MAX_IMAGE_BYTES), thumb, sig, now()));
  if grabbing {
    // The picture is kept like any other screenshot, and its words are read too.
    let core = core.clone();
    let _ = std::thread::Builder::new().name("island-ocr".into()).spawn(move || read_screenshot(&core, &image));
  }
}

// The words in a screenshot go into the history. The clipboard is left alone:
// the picture is on it, ready to paste.
fn read_screenshot(core: &Core, image: &RgbaImage) {
  match grab::read_lines(image) {
    Err(_) => core.grab.finish(false, None, Some("failed")),
    Ok(lines) if lines.is_empty() => core.grab.finish(false, None, Some("no-text")),
    Ok(lines) => {
      let text = lines.join("\r\n");
      core.add(Item::text(&text, now()));
      core.grab.finish(true, Some(lines.len()), None);
    }
  }
}

fn save_loop(core: Arc<Core>, wake: Receiver<()>) {
  // What was saved goes under anything copied since the app opened.
  let saved = core.store.load();
  {
    let mut history = core.history();
    let fresh = std::mem::take(&mut history.items);
    let mut merged = History::new(saved);
    for item in fresh.into_iter().rev() {
      merged.add(item);
    }
    merged.prune(now());
    *history = merged;
  }
  core.clip_rev.fetch_add(1, Ordering::SeqCst);
  core.save_now();
  loop {
    match wake.recv_timeout(Duration::from_secs(600)) {
      Ok(()) => {
        // Gather a burst of changes into one write.
        std::thread::sleep(Duration::from_millis(300));
        while wake.try_recv().is_ok() {}
        core.save_now();
      }
      Err(RecvTimeoutError::Timeout) => {
        // Items run out of time even while nobody is looking.
        if core.history().prune(now()) {
          core.clip_rev.fetch_add(1, Ordering::SeqCst);
          core.save_now();
        } else {
          core.tidy_out();
        }
      }
      Err(RecvTimeoutError::Disconnected) => break,
    }
  }
}

// Tauri already gives these commands only to the app's own pages; this checks
// the address again, so a page from anywhere else never reaches them.
fn own_page(webview: &Webview) -> Result<(), String> {
  let url = webview.url().map_err(|_| NOT_HERE.to_string())?;
  match url.host_str() {
    Some(host) if crate::DASHBOARD_HOSTS.contains(&host) => Ok(()),
    _ => Err(NOT_HERE.into()),
  }
}

#[derive(Serialize)]
struct Hello {
  version: u32,
}

#[derive(Serialize)]
struct Rev {
  clip: u64,
  shelf: u64,
  grab: Option<grab::Outcome>,
}

#[derive(Serialize)]
struct ClipItem {
  id: String,
  kind: &'static str,
  preview: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  thumb: Option<String>,
  at: u64,
  pinned: bool,
  /// Whether the whole thing is held; false for an image kept only as a
  /// thumbnail, which can be neither copied nor dragged out.
  full: bool,
}

#[derive(Serialize)]
struct ShelfItem {
  id: String,
  name: String,
  size: u64,
  at: u64,
  source: &'static str,
  #[serde(skip_serializing_if = "Option::is_none")]
  thumb: Option<String>,
}

fn shelf_item(shelf: &Shelf, entry: &Entry) -> ShelfItem {
  ShelfItem {
    id: entry.id.clone(),
    name: entry.name.clone(),
    size: entry.size,
    at: entry.at,
    source: entry.source.name(),
    thumb: shelf.thumb(entry).map(|png| imaging::data_url(&png)),
  }
}

#[tauri::command]
async fn island_hello(webview: Webview, state: State<'_, Island>) -> Result<Hello, String> {
  own_page(&webview)?;
  let _ = &state.0;
  Ok(Hello { version: 3 })
}

#[tauri::command]
async fn island_rev(webview: Webview, state: State<'_, Island>) -> Result<Rev, String> {
  own_page(&webview)?;
  let core = &state.0;
  core.shelf.rescan();
  Ok(Rev { clip: core.clip_rev.load(Ordering::SeqCst), shelf: core.shelf.rev(), grab: core.grab.last() })
}

#[tauri::command]
async fn clip_list(webview: Webview, state: State<'_, Island>) -> Result<Vec<ClipItem>, String> {
  own_page(&webview)?;
  let core = &state.0;
  let mut history = core.history();
  if history.prune(now()) {
    let _ = core.save.send(());
  }
  Ok(
    history
      .items
      .iter()
      .map(|item| ClipItem {
        id: item.id.clone(),
        kind: item.kind.name(),
        preview: item.preview.clone(),
        thumb: item.thumb.as_deref().map(imaging::data_url),
        at: item.at,
        pinned: item.pinned,
        full: item.data.is_some(),
      })
      .collect(),
  )
}

#[tauri::command]
async fn clip_copy(webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let core = &state.0;
  let (kind, data, paths) = {
    let history = core.history();
    let item = history.get(&id).ok_or(GONE)?;
    (item.kind, item.data.clone(), item.paths())
  };
  let write = match kind {
    Kind::Text => Write::Text(data.map(|d| String::from_utf8_lossy(&d).into_owned()).unwrap_or_default()),
    Kind::Image => {
      let png = data.ok_or("Only a small preview of that image is kept, so it can't be copied.")?;
      let image = imaging::decode(&png, Some(ImageFormat::Png)).ok_or("That image couldn't be read.")?;
      Write::Image { dib: imaging::dib_from_rgba(&image), png }
    }
    Kind::Files => {
      let there: Vec<String> = paths.into_iter().filter(|p| Path::new(p).exists()).collect();
      if there.is_empty() {
        return Err("None of those files are there anymore.".into());
      }
      Write::Files(there)
    }
  };
  core.clipboard.write(write)?;
  core.history().bring_to_top(&id, now());
  core.changed();
  Ok(())
}

#[tauri::command]
async fn clip_pin(webview: Webview, state: State<'_, Island>, id: String, pinned: bool) -> Result<(), String> {
  own_page(&webview)?;
  let core = &state.0;
  {
    let mut history = core.history();
    if !history.pin(&id, pinned, now()) {
      return Err(GONE.into());
    }
    history.prune(now());
  }
  core.changed();
  Ok(())
}

#[tauri::command]
async fn clip_remove(webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let core = &state.0;
  if !core.history().remove(&id) {
    return Err(GONE.into());
  }
  core.changed();
  Ok(())
}

#[tauri::command]
async fn clip_clear(webview: Webview, state: State<'_, Island>) -> Result<(), String> {
  own_page(&webview)?;
  let core = &state.0;
  core.history().clear_unpinned();
  core.changed();
  Ok(())
}

/// Drags a copied image out of the window as a PNG file. The page gives the
/// name it should have; the app makes that name safe.
#[tauri::command]
async fn clip_drag(app: AppHandle, webview: Webview, state: State<'_, Island>, id: String, name: String) -> Result<(), String> {
  own_page(&webview)?;
  let core = &state.0;
  let (png, thumb) = {
    let history = core.history();
    let item = history.get(&id).ok_or(GONE)?;
    if item.kind != Kind::Image {
      return Err("Only pictures can be dragged out.".into());
    }
    let png = item.data.clone().ok_or("Only a small preview of that picture is kept, so it can't be dragged out.")?;
    (png, item.thumb.clone())
  };
  let path = core.outbox.put(&id, &png_name(&name), &png).map_err(|_| "That picture couldn't be saved for the drag.")?;
  drag_file(&app, &webview, path, thumb.map(|t| t.to_vec()).unwrap_or_default())
}

#[tauri::command]
async fn grab_text(webview: Webview, state: State<'_, Island>) -> Result<(), String> {
  own_page(&webview)?;
  let core = state.0.clone();
  let token = core.grab.arm();
  // DASHBOARD_GRAB_NO_OVERLAY is for tests: it waits for a screenshot
  // without opening the overlay, so a test can put the image on the
  // clipboard itself.
  if std::env::var_os("DASHBOARD_GRAB_NO_OVERLAY").is_none() && !win::shell_open(OsStr::new("ms-screenclip:")) {
    core.grab.disarm(token);
    return Err("The snipping tool didn't open.".into());
  }
  let _ = std::thread::Builder::new().name("island-grab-wait".into()).spawn(move || {
    std::thread::sleep(grab::WAIT);
    core.grab.expire(token);
  });
  Ok(())
}

#[tauri::command]
async fn shelf_list(webview: Webview, state: State<'_, Island>) -> Result<Vec<ShelfItem>, String> {
  own_page(&webview)?;
  let shelf = &state.0.shelf;
  Ok(shelf.list().iter().map(|entry| shelf_item(shelf, entry)).collect())
}

// encodeURIComponent, undone. Only well-formed %XX escapes and UTF-8.
fn percent_decode(text: &str) -> Option<String> {
  let bytes = text.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    if bytes[i] == b'%' {
      let hex = bytes.get(i + 1..i + 3)?;
      if !hex.iter().all(u8::is_ascii_hexdigit) {
        return None;
      }
      out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
      i += 3;
    } else {
      out.push(bytes[i]);
      i += 1;
    }
  }
  String::from_utf8(out).ok()
}

// The bytes and the name of a file the page hands over: raw bytes, the name in a
// header. If Tauri ever falls back from its custom protocol to postMessage, the
// same bytes come as a JSON array.
fn sent_file<'a>(request: &'a Request<'_>) -> Result<(Cow<'a, [u8]>, String), String> {
  let bytes: Cow<'a, [u8]> = match request.body() {
    InvokeBody::Raw(bytes) => Cow::Borrowed(bytes),
    InvokeBody::Json(serde_json::Value::Array(values)) => {
      Cow::Owned(values.iter().map(|v| v.as_u64().filter(|n| *n <= 255).map(|n| n as u8)).collect::<Option<Vec<u8>>>().ok_or("The file has to be sent as raw bytes.")?)
    }
    _ => return Err("The file has to be sent as raw bytes.".into()),
  };
  let name = header(request, "x-name").ok_or("The file needs a name.")?;
  Ok((bytes, name))
}

fn header(request: &Request<'_>, name: &str) -> Option<String> {
  request.headers().get(name).and_then(|value| value.to_str().ok()).and_then(percent_decode)
}

#[tauri::command]
async fn shelf_save(webview: Webview, state: State<'_, Island>, request: Request<'_>) -> Result<ShelfItem, String> {
  own_page(&webview)?;
  let (bytes, name) = sent_file(&request)?;
  let shelf = &state.0.shelf;
  let entry = shelf.save(&name, &bytes)?;
  Ok(shelf_item(shelf, &entry))
}

/// Takes one of the bucket's files from the page, ready to be dragged out. It
/// came off the web, so it is marked that way, as a browser marks a download.
#[tauri::command]
async fn bucket_put(webview: Webview, state: State<'_, Island>, request: Request<'_>) -> Result<(), String> {
  own_page(&webview)?;
  let (bytes, name) = sent_file(&request)?;
  let id = header(&request, "x-id").filter(|id| !id.is_empty()).ok_or("The file needs an id.")?;
  if bytes.len() > shelf::MAX_UPLOAD {
    return Err("That file is over 500 MB, too big to drag out.".into());
  }
  let path = state.0.bucket.put(&id, &name, &bytes).map_err(|_| "That file couldn't be saved for the drag.")?;
  let mut mark = path.into_os_string();
  mark.push(":Zone.Identifier");
  let _ = std::fs::write(mark, "[ZoneTransfer]\r\nZoneId=3\r\n");
  Ok(())
}

/// Drags out a file handed over by bucket_put.
#[tauri::command]
async fn bucket_drag(app: AppHandle, webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let path = state.0.bucket.ready(&id).ok_or("That file isn't ready yet. Try again.")?;
  let picture = imaging::decode_file(&path).and_then(|image| imaging::thumbnail_png(&image)).or_else(|| win::shell_icon_png(&path, 64)).unwrap_or_default();
  drag_file(&app, &webview, path, picture)
}

#[tauri::command]
async fn shelf_open(webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let entry = state.0.shelf.resolve(&id)?;
  // A file the page could have put on the shelf must not be able to start a
  // program with one click from the page.
  if win::runs_code(&entry.path) {
    return Err("That file can run programs, so it opens only from Explorer. Use Show in folder.".into());
  }
  if !win::shell_open(entry.path.as_os_str()) {
    return Err("Windows couldn't open that file.".into());
  }
  Ok(())
}

#[tauri::command]
async fn shelf_show(webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let entry = state.0.shelf.resolve(&id)?;
  if !win::show_in_folder(&entry.path) {
    return Err("Explorer couldn't show that file.".into());
  }
  Ok(())
}

#[tauri::command]
async fn shelf_remove(webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  state.0.shelf.remove(&id)
}

#[tauri::command]
async fn shelf_drag(app: AppHandle, webview: Webview, state: State<'_, Island>, id: String) -> Result<(), String> {
  own_page(&webview)?;
  let shelf = &state.0.shelf;
  let entry = shelf.resolve(&id)?;
  // The picture under the pointer: the thumbnail for an image, else the
  // file's icon.
  let picture = shelf.thumb(&entry).map(|png| png.to_vec()).or_else(|| win::shell_icon_png(&entry.path, 64)).unwrap_or_default();
  drag_file(&app, &webview, entry.path, picture)
}

// Starts a real Windows drag of the file, with the picture under the pointer.
fn drag_file(app: &AppHandle, webview: &Webview, path: PathBuf, picture: Vec<u8>) -> Result<(), String> {
  const FAILED: &str = "The drag couldn't start.";
  let window = webview.window();
  let (started, answer) = mpsc::channel();
  app
    .run_on_main_thread(move || {
      // A drag that starts after the button is up would drop the file
      // wherever the pointer is. Only start while it is held.
      if !win::primary_button_down() {
        let _ = started.send(false);
        return;
      }
      let _ = started.send(true);
      let _ = drag::start_drag(&window, drag::DragItem::Files(vec![path]), drag::Image::Raw(picture), |_, _| {}, drag::Options::default());
    })
    .map_err(|_| FAILED.to_string())?;
  match answer.recv_timeout(Duration::from_secs(3)) {
    Ok(true) => Ok(()),
    Ok(false) => Err("Hold the mouse button down to drag a file out.".into()),
    Err(_) => Err(FAILED.into()),
  }
}

/// The commands, for the app's invoke handler. The same names are listed in
/// build.rs, which makes a permission for each.
pub fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
  tauri::generate_handler![
    island_hello,
    island_rev,
    clip_list,
    clip_copy,
    clip_pin,
    clip_remove,
    clip_clear,
    clip_drag,
    grab_text,
    shelf_list,
    shelf_save,
    shelf_open,
    shelf_show,
    shelf_remove,
    shelf_drag,
    bucket_put,
    bucket_drag,
  ]
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_screenshot_is_kept_and_its_words_are_read() {
    let dir = std::env::temp_dir().join(format!("island-shot-{}", std::process::id()));
    let grab = Grab::new();
    // What is copied meanwhile is not looked at.
    let (captured, _ignored) = mpsc::channel();
    let clipboard = clipboard::start(captured, grab.images_first.clone()).ok().expect("a watcher");
    let (save, _unsaved) = mpsc::channel();
    let core = Arc::new(Core {
      history: Mutex::new(History::default()),
      clip_rev: AtomicU64::new(1),
      save,
      clipboard,
      grab,
      shelf: Shelf::from_env(),
      store: Store::new(dir.join("clip")),
      outbox: Outbox::new(dir.join("out")),
      bucket: Outbox::new(dir.join("bucket")),
    });
    core.grab.arm();
    let picture = grab::tests::render(&["Marker 4729"], 500, 110);
    image_captured(&core, Some(picture.clone()), None);
    assert!(core.history().items.iter().any(|i| i.kind == Kind::Image && i.data.is_some()), "kept at once");
    for _ in 0..100 {
      if core.grab.last().is_some() {
        break;
      }
      std::thread::sleep(Duration::from_millis(50));
    }
    let last = core.grab.last().expect("a result");
    assert_eq!((last.ok, last.lines), (true, Some(1)));
    let kinds = || core.history().items.iter().map(|i| i.kind == Kind::Image).collect::<Vec<_>>();
    assert_eq!(kinds(), [false, true]);
    // The same snip arriving again is the same screenshot.
    image_captured(&core, Some(picture), None);
    assert_eq!(kinds().iter().filter(|image| **image).count(), 1);
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn names_come_through_uri_encoding() {
    assert_eq!(percent_decode("marker%20file%20%C3%BC.txt").as_deref(), Some("marker file ü.txt"));
    assert_eq!(percent_decode("plain.txt").as_deref(), Some("plain.txt"));
    assert_eq!(percent_decode("..%2F..%2Fmarker.exe").as_deref(), Some("../../marker.exe"));
    assert!(percent_decode("bad%2").is_none());
    assert!(percent_decode("bad%zz").is_none());
    assert!(percent_decode("bad%+1").is_none());
    assert!(percent_decode("%FF%FE").is_none());
  }
}
