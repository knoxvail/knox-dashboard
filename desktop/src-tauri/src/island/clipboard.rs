// The Windows clipboard: a thread with a message-only window that Windows
// tells about every clipboard change (AddClipboardFormatListener), and that
// also does the app's own writes, so it can tell them apart from everyone
// else's.

use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::Duration;

use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::DataExchange::{
  AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
  OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
  CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, HWND_MESSAGE, KillTimer, MSG, PostMessageW, RegisterClassW, SetTimer,
  WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP, WM_CLIPBOARDUPDATE, WM_TIMER, WNDCLASSW,
};
use windows::core::{HSTRING, PCWSTR, w};

const CF_DIB: u32 = 8;
const CF_UNICODETEXT: u32 = 13;
const CF_HDROP: u32 = 15;

// Posted to the window: a write is waiting, or (when Windows sends the change
// notice straight to the window procedure) the clipboard changed.
const WM_WRITE: u32 = WM_APP + 1;
const WM_CHANGED: u32 = WM_APP + 2;

// A change is read this long after the last notice, not at once. Many
// programs (anything built on WinForms or WPF, PowerShell's Set-Clipboard)
// offer their data first and fill it in a moment later; reading in between
// would ask them for it while they cannot answer, and their copy would fail.
const SETTLE: Duration = Duration::from_millis(200);
const SETTLE_TIMER: usize = 1;

/// Text longer than this many UTF-16 units is not kept (about 4 MB).
const MAX_TEXT_UNITS: usize = 2 * 1024 * 1024;
const MAX_PNG_BYTES: usize = 64 * 1024 * 1024;
const MAX_DIB_BYTES: usize = 160 * 1024 * 1024;
const MAX_FILES: u32 = 10_000;

pub const BUSY: &str = "The clipboard is busy. Try again.";

/// Something another program put on the clipboard.
pub enum Captured {
  Text(String),
  Files(Vec<String>),
  Png(Vec<u8>),
  Dib(Vec<u8>),
}

/// Something the app puts on the clipboard.
pub enum Write {
  /// Plain text only.
  Text(String),
  /// The same image as a bitmap and as a PNG.
  Image { dib: Vec<u8>, png: Arc<[u8]> },
  /// A file list, as Explorer's copy makes it.
  Files(Vec<String>),
}

struct Job {
  write: Write,
  reply: Sender<Result<(), String>>,
}

pub struct Clipboard {
  hwnd: isize,
  jobs: Sender<Job>,
}

impl Clipboard {
  /// Puts something on the clipboard and waits until it is there.
  pub fn write(&self, write: Write) -> Result<(), String> {
    let (reply, answer) = mpsc::channel();
    self.jobs.send(Job { write, reply }).map_err(|_| BUSY.to_string())?;
    // SAFETY: posting to the listener's own window, from any thread.
    unsafe { PostMessageW(Some(HWND(self.hwnd as *mut _)), WM_WRITE, WPARAM(0), LPARAM(0)) }.map_err(|_| BUSY.to_string())?;
    answer.recv_timeout(Duration::from_secs(5)).map_err(|_| BUSY.to_string())?
  }
}

/// Starts the listener. Each change made by another program, unless it is
/// marked private, goes to `captured`. While `images_first` is set (grab text
/// is waiting for a screenshot), an image on the clipboard wins over any text
/// or file list next to it.
pub fn start(captured: Sender<Captured>, images_first: Arc<AtomicBool>) -> Result<Clipboard, String> {
  let (jobs, job_queue) = mpsc::channel::<Job>();
  let (ready, wait) = mpsc::channel::<Result<isize, String>>();
  std::thread::Builder::new()
    .name("island-clipboard".into())
    .spawn(move || listen(ready, job_queue, captured, images_first))
    .map_err(|_| "The clipboard watcher could not start.".to_string())?;
  let hwnd = wait.recv().map_err(|_| "The clipboard watcher could not start.".to_string())??;
  Ok(Clipboard { hwnd, jobs })
}

struct Formats {
  png: u32,
  exclude: u32,
  ignore: u32,
  history: u32,
  drop_effect: u32,
}

impl Formats {
  fn register() -> Formats {
    let id = |name: &str| unsafe { RegisterClipboardFormatW(&HSTRING::from(name)) };
    Formats {
      png: id("PNG"),
      // What password managers and other private copies set (see
      // https://learn.microsoft.com/windows/win32/dataxchg/clipboard-formats).
      exclude: id("ExcludeClipboardContentFromMonitorProcessing"),
      ignore: id("Clipboard Viewer Ignore"),
      history: id("CanIncludeInClipboardHistory"),
      drop_effect: id("Preferred DropEffect"),
    }
  }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
  if msg == WM_CLIPBOARDUPDATE {
    // Handled in the loop below, the same way however it arrives.
    let _ = unsafe { PostMessageW(Some(hwnd), WM_CHANGED, WPARAM(0), LPARAM(0)) };
    return LRESULT(0);
  }
  unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

fn listen(ready: Sender<Result<isize, String>>, jobs: Receiver<Job>, captured: Sender<Captured>, images_first: Arc<AtomicBool>) {
  // SAFETY: the window is created, used and pumped on this thread only.
  unsafe {
    let instance = GetModuleHandleW(PCWSTR::null()).unwrap_or_default();
    let class = w!("DashboardTopBarClipboard");
    let wc = WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: instance.into(), lpszClassName: class, ..Default::default() };
    RegisterClassW(&wc);
    let hwnd = match CreateWindowExW(
      WINDOW_EX_STYLE::default(),
      class,
      PCWSTR::null(),
      WINDOW_STYLE::default(),
      0,
      0,
      0,
      0,
      Some(HWND_MESSAGE),
      None,
      Some(instance.into()),
      None,
    ) {
      Ok(hwnd) => hwnd,
      Err(_) => {
        let _ = ready.send(Err("The clipboard watcher could not start.".into()));
        return;
      }
    };
    if AddClipboardFormatListener(hwnd).is_err() {
      let _ = ready.send(Err("The clipboard watcher could not start.".into()));
      return;
    }
    let mut state = State { formats: Formats::register(), own: VecDeque::new(), last: GetClipboardSequenceNumber() };
    let _ = ready.send(Ok(hwnd.0 as isize));

    let mut msg = MSG::default();
    while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
      match msg.message {
        // Each notice starts the wait over, so a burst of changes is read once.
        WM_CLIPBOARDUPDATE | WM_CHANGED => {
          SetTimer(Some(hwnd), SETTLE_TIMER, SETTLE.as_millis() as u32, None);
        }
        WM_TIMER if msg.wParam.0 == SETTLE_TIMER => {
          let _ = KillTimer(Some(hwnd), SETTLE_TIMER);
          state.changed(hwnd, &captured, images_first.load(Ordering::SeqCst));
        }
        WM_WRITE => {
          while let Ok(job) = jobs.try_recv() {
            let result = state.write(hwnd, job.write);
            let _ = job.reply.send(result);
          }
        }
        _ => {
          DispatchMessageW(&msg);
        }
      }
    }
  }
}

struct State {
  formats: Formats,
  /// The clipboard's sequence numbers right after the app's own writes.
  own: VecDeque<u32>,
  /// The last sequence number looked at.
  last: u32,
}

// Another program can hold the clipboard open for a moment; try a few times.
unsafe fn open(hwnd: HWND) -> bool {
  for attempt in 0..12u64 {
    if unsafe { OpenClipboard(Some(hwnd)) }.is_ok() {
      return true;
    }
    std::thread::sleep(Duration::from_millis(10 + attempt * 10));
  }
  false
}

fn available(format: u32) -> bool {
  format != 0 && unsafe { IsClipboardFormatAvailable(format) }.is_ok()
}

// The bytes of a clipboard format, if it is there and no larger than max.
unsafe fn bytes(format: u32, max: usize) -> Option<Vec<u8>> {
  unsafe {
    let handle = GetClipboardData(format).ok()?;
    let global = HGLOBAL(handle.0);
    let size = GlobalSize(global);
    if size == 0 || size > max {
      return None;
    }
    let ptr = GlobalLock(global) as *const u8;
    if ptr.is_null() {
      return None;
    }
    let out = std::slice::from_raw_parts(ptr, size).to_vec();
    let _ = GlobalUnlock(global);
    Some(out)
  }
}

unsafe fn text() -> Option<String> {
  unsafe {
    let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
    let global = HGLOBAL(handle.0);
    let units = GlobalSize(global) / 2;
    if units == 0 || units > MAX_TEXT_UNITS {
      return None;
    }
    let ptr = GlobalLock(global) as *const u16;
    if ptr.is_null() {
      return None;
    }
    let all = std::slice::from_raw_parts(ptr, units);
    let end = all.iter().position(|&u| u == 0).unwrap_or(all.len());
    let out = String::from_utf16_lossy(&all[..end]);
    let _ = GlobalUnlock(global);
    Some(out)
  }
}

unsafe fn files() -> Option<Vec<String>> {
  unsafe {
    let handle = GetClipboardData(CF_HDROP).ok()?;
    let drop = HDROP(handle.0);
    let count = DragQueryFileW(drop, u32::MAX, None).min(MAX_FILES);
    let mut out = Vec::with_capacity(count as usize);
    for i in 0..count {
      let len = DragQueryFileW(drop, i, None) as usize;
      let mut buf = vec![0u16; len + 1];
      let got = DragQueryFileW(drop, i, Some(&mut buf)) as usize;
      out.push(String::from_utf16(&buf[..got.min(len)]).ok()?);
    }
    (!out.is_empty()).then_some(out)
  }
}

fn u32_format(format: u32) -> Option<u32> {
  let data = unsafe { bytes(format, 1024) }?;
  Some(u32::from_le_bytes(data.get(..4)?.try_into().ok()?))
}

// A global memory block holding the bytes, for SetClipboardData.
unsafe fn put(format: u32, data: &[u8]) -> windows::core::Result<()> {
  unsafe {
    let global = GlobalAlloc(GMEM_MOVEABLE, data.len().max(1))?;
    let ptr = GlobalLock(global) as *mut u8;
    if ptr.is_null() {
      let _ = GlobalFree(Some(global));
      return Err(windows::core::Error::from_thread());
    }
    std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
    let _ = GlobalUnlock(global);
    // Once the clipboard takes the block it owns it; until then it is ours.
    if let Err(e) = SetClipboardData(format, Some(HANDLE(global.0))) {
      let _ = GlobalFree(Some(global));
      return Err(e);
    }
    Ok(())
  }
}

fn utf16_with_nul(text: &str) -> Vec<u8> {
  text.encode_utf16().chain(Some(0)).flat_map(u16::to_le_bytes).collect()
}

// DROPFILES (20 bytes: offset of the list, a point, two flags) and then the
// paths in UTF-16, each ended by NUL, the list by one more.
pub fn drop_files(paths: &[String]) -> Vec<u8> {
  let mut out = Vec::new();
  out.extend_from_slice(&20u32.to_le_bytes());
  out.extend_from_slice(&[0u8; 8]);
  out.extend_from_slice(&0i32.to_le_bytes());
  out.extend_from_slice(&1i32.to_le_bytes());
  for path in paths {
    out.extend(path.encode_utf16().chain(Some(0)).flat_map(u16::to_le_bytes));
  }
  out.extend_from_slice(&[0, 0]);
  out
}

impl State {
  fn remember(&mut self, seq: u32) {
    if !self.own.contains(&seq) {
      self.own.push_back(seq);
    }
    while self.own.len() > 16 {
      self.own.pop_front();
    }
  }

  // Marked as not for clipboard managers or clipboard history.
  fn private(&self) -> bool {
    let f = &self.formats;
    available(f.exclude) || available(f.ignore) || (available(f.history) && u32_format(f.history) == Some(0))
  }

  unsafe fn changed(&mut self, hwnd: HWND, captured: &Sender<Captured>, images_first: bool) {
    unsafe {
      if !open(hwnd) {
        return;
      }
      let seq = GetClipboardSequenceNumber();
      let skip = seq == self.last || self.own.contains(&seq) || self.private();
      self.last = seq;
      let content = if skip { None } else { self.read(images_first) };
      let _ = CloseClipboard();
      if let Some(content) = content {
        let _ = captured.send(content);
      }
    }
  }

  // One kind per item: a file list, else text, else an image. Grab text puts
  // the image first.
  unsafe fn read(&self, images_first: bool) -> Option<Captured> {
    let image = || unsafe {
      if available(self.formats.png)
        && let Some(png) = bytes(self.formats.png, MAX_PNG_BYTES)
      {
        return Some(Captured::Png(png));
      }
      if available(CF_DIB)
        && let Some(dib) = bytes(CF_DIB, MAX_DIB_BYTES)
      {
        return Some(Captured::Dib(dib));
      }
      None
    };
    let others = || unsafe {
      if available(CF_HDROP)
        && let Some(paths) = files()
      {
        return Some(Captured::Files(paths));
      }
      if available(CF_UNICODETEXT)
        && let Some(text) = text()
        && !text.is_empty()
      {
        return Some(Captured::Text(text));
      }
      None
    };
    if images_first { image().or_else(others) } else { others().or_else(image) }
  }

  unsafe fn write(&mut self, hwnd: HWND, write: Write) -> Result<(), String> {
    unsafe {
      if !open(hwnd) {
        return Err(BUSY.into());
      }
      let done = (|| -> windows::core::Result<()> {
        EmptyClipboard()?;
        match &write {
          Write::Text(text) => put(CF_UNICODETEXT, &utf16_with_nul(text))?,
          Write::Image { dib, png } => {
            put(CF_DIB, dib)?;
            put(self.formats.png, png)?;
          }
          Write::Files(paths) => {
            put(CF_HDROP, &drop_files(paths))?;
            // Pasting in Explorer copies the files, never moves them.
            put(self.formats.drop_effect, &1u32.to_le_bytes())?;
          }
        }
        Ok(())
      })();
      let seq = GetClipboardSequenceNumber();
      let _ = CloseClipboard();
      self.remember(seq);
      self.remember(GetClipboardSequenceNumber());
      done.map_err(|_| "That couldn't be put on the clipboard.".to_string())
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_file_list_is_laid_out_as_dropfiles() {
    let list = drop_files(&["C:\\a".to_string(), "D:\\é".to_string()]);
    assert_eq!(&list[..4], &20u32.to_le_bytes());
    assert_eq!(&list[16..20], &1i32.to_le_bytes()); // wide characters
    let units: Vec<u16> = list[20..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let expected: Vec<u16> = "C:\\a\0D:\\é\0\0".encode_utf16().collect();
    assert_eq!(units, expected);
  }

  #[test]
  fn text_goes_on_as_utf16_with_a_nul() {
    assert_eq!(utf16_with_nul("hi"), vec![b'h', 0, b'i', 0, 0, 0]);
  }
}
