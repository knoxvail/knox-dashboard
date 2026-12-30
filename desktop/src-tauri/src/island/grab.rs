// Grab text: Windows' own snip overlay takes a screenshot, and Windows' own
// OCR (Windows.Media.Ocr) reads the text in it. Nothing leaves this computer.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use image::RgbaImage;
use serde::Serialize;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};

/// The most pixels an image is enlarged to for reading: about a second's work.
const MAX_READ: f64 = 16_000_000.0;

/// How long grab text waits for the screenshot.
pub const WAIT: Duration = Duration::from_secs(60);

/// The last grab's result, as island_rev reports it. Each one has a new seq.
#[derive(Clone, Serialize)]
pub struct Outcome {
  pub seq: u64,
  pub ok: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub lines: Option<usize>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub reason: Option<&'static str>,
}

struct Armed {
  token: u64,
  until: Instant,
}

pub struct Grab {
  inner: Mutex<Inner>,
  /// Read by the clipboard thread: an image wins over text while armed.
  pub images_first: Arc<AtomicBool>,
}

struct Inner {
  armed: Option<Armed>,
  tokens: u64,
  seq: u64,
  last: Option<Outcome>,
}

impl Grab {
  pub fn new() -> Grab {
    Grab { inner: Mutex::new(Inner { armed: None, tokens: 0, seq: 0, last: None }), images_first: Arc::new(AtomicBool::new(false)) }
  }

  fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
    self.inner.lock().unwrap_or_else(|e| e.into_inner())
  }

  /// Starts waiting for a screenshot. Returns a token for disarm/expire.
  pub fn arm(&self) -> u64 {
    let mut inner = self.lock();
    inner.tokens += 1;
    let token = inner.tokens;
    inner.armed = Some(Armed { token, until: Instant::now() + WAIT });
    self.images_first.store(true, Ordering::SeqCst);
    token
  }

  /// Stops waiting without a result (the overlay did not open).
  pub fn disarm(&self, token: u64) {
    let mut inner = self.lock();
    if inner.armed.as_ref().is_some_and(|a| a.token == token) {
      inner.armed = None;
      self.images_first.store(false, Ordering::SeqCst);
    }
  }

  /// Called for each new image on the clipboard: true if grab text was waiting
  /// for it, which ends the wait. An image that comes after the wait ran out
  /// (just before the timer noticed) ends it as cancelled.
  pub fn take(&self) -> bool {
    let mut inner = self.lock();
    let Some(armed) = inner.armed.take() else {
      return false;
    };
    self.images_first.store(false, Ordering::SeqCst);
    if Instant::now() <= armed.until {
      return true;
    }
    drop(inner);
    self.finish(false, None, Some("cancelled"));
    false
  }

  /// Ends the wait as cancelled if it is still the same wait and its time is
  /// up.
  pub fn expire(&self, token: u64) {
    let mut inner = self.lock();
    if inner.armed.as_ref().is_some_and(|a| a.token == token) {
      inner.armed = None;
      self.images_first.store(false, Ordering::SeqCst);
      drop(inner);
      self.finish(false, None, Some("cancelled"));
    }
  }

  pub fn finish(&self, ok: bool, lines: Option<usize>, reason: Option<&'static str>) {
    let mut inner = self.lock();
    inner.seq += 1;
    inner.last = Some(Outcome { seq: inner.seq, ok, lines, reason });
  }

  pub fn last(&self) -> Option<Outcome> {
    self.lock().last.clone()
  }
}

/// The lines of text Windows' OCR finds in the image, in the languages of the
/// user's profile. Runs where it is called; call it from a background thread.
pub fn read_lines(image: &RgbaImage) -> Result<Vec<String>, String> {
  // SAFETY: COM (and with it WinRT) is set up for this thread and released
  // below, after every WinRT object made here is gone.
  let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
  let result = recognize(image);
  if init.is_ok() {
    unsafe { CoUninitialize() };
  }
  result
}

fn recognize(image: &RgbaImage) -> Result<Vec<String>, String> {
  let fail = |_| "Windows could not read the text.".to_string();
  let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(fail)?;
  let max = OcrEngine::MaxImageDimension().map_err(fail)?.max(1);
  let prepared = prepare(image, max);
  let (width, height) = prepared.dimensions();
  // Blue, green, red, alpha, laid over white so see-through parts read as
  // background.
  let mut bgra = Vec::with_capacity(prepared.as_raw().len());
  for p in prepared.pixels() {
    let [r, g, b, a] = p.0;
    let over = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32) + 127) / 255) as u8;
    bgra.extend_from_slice(&[over(b), over(g), over(r), 255]);
  }
  let writer = DataWriter::new().map_err(fail)?;
  writer.WriteBytes(&bgra).map_err(fail)?;
  let buffer = writer.DetachBuffer().map_err(fail)?;
  let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(&buffer, BitmapPixelFormat::Bgra8, width as i32, height as i32, BitmapAlphaMode::Premultiplied)
    .map_err(fail)?;
  let result = engine.RecognizeAsync(&bitmap).map_err(fail)?.join().map_err(fail)?;
  let mut lines = Vec::new();
  for line in result.Lines().map_err(fail)? {
    let text = line.Text().map_err(fail)?.to_string();
    let text = text.trim();
    if !text.is_empty() {
      lines.push(text.to_string());
    }
  }
  Ok(lines)
}

// The engine misses small print, so everything is read at twice its size (a
// strip a line tall at three times), as far as `max` pixels on a side and
// MAX_READ in all allow. Past twice, more words come out wrong than right.
fn prepare(image: &RgbaImage, max: u32) -> RgbaImage {
  let (w, h) = image.dimensions();
  let fits = (max as f64 / w as f64).min(max as f64 / h as f64);
  let room = (MAX_READ / (w as f64 * h as f64)).sqrt().max(1.0);
  let scale = (if h < 40 { 3.0f64 } else { 2.0 }).min(room).min(fits);
  if (scale - 1.0).abs() < f64::EPSILON {
    return image.clone();
  }
  let nw = ((w as f64 * scale).floor() as u32).clamp(1, max);
  let nh = ((h as f64 * scale).floor() as u32).clamp(1, max);
  image::imageops::resize(image, nw, nh, image::imageops::FilterType::Triangle)
}

#[cfg(test)]
pub(super) mod tests {
  use super::*;
  use std::ffi::c_void;
  use windows::Win32::Graphics::Gdi::{
    ANTIALIASED_QUALITY, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CLIP_DEFAULT_PRECIS, CreateCompatibleDC, CreateDIBSection, CreateFontW,
    DEFAULT_CHARSET, DIB_RGB_COLORS, DeleteDC, DeleteObject, FF_DONTCARE, FW_NORMAL, HGDIOBJ, OUT_DEFAULT_PRECIS, SelectObject, SetBkColor,
    SetTextColor, TextOutW,
  };
  use windows::Win32::Foundation::COLORREF;
  use windows::core::w;

  // Draws black text on white with GDI and hands back the pixels.
  pub fn render(lines: &[&str], width: i32, height: i32) -> RgbaImage {
    unsafe {
      let dc = CreateCompatibleDC(None);
      let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
          biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
          biWidth: width,
          biHeight: -height,
          biPlanes: 1,
          biBitCount: 32,
          biCompression: BI_RGB.0,
          ..Default::default()
        },
        ..Default::default()
      };
      let mut bits: *mut c_void = std::ptr::null_mut();
      let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).expect("a bitmap");
      let old = SelectObject(dc, HGDIOBJ(bitmap.0));
      let pixels = std::slice::from_raw_parts_mut(bits as *mut u8, (width * height * 4) as usize);
      pixels.fill(255);
      let font = CreateFontW(
        44,
        0,
        0,
        0,
        FW_NORMAL.0 as i32,
        0,
        0,
        0,
        DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS,
        CLIP_DEFAULT_PRECIS,
        ANTIALIASED_QUALITY,
        FF_DONTCARE.0 as u32,
        w!("Segoe UI"),
      );
      let old_font = SelectObject(dc, HGDIOBJ(font.0));
      SetTextColor(dc, COLORREF(0x000000));
      SetBkColor(dc, COLORREF(0xFFFFFF));
      for (i, line) in lines.iter().enumerate() {
        let text: Vec<u16> = line.encode_utf16().collect();
        let _ = TextOutW(dc, 24, 20 + i as i32 * 64, &text);
      }
      let image = RgbaImage::from_fn(width as u32, height as u32, |x, y| {
        let at = ((y * width as u32 + x) * 4) as usize;
        image::Rgba([pixels[at + 2], pixels[at + 1], pixels[at], 255])
      });
      SelectObject(dc, old_font);
      SelectObject(dc, old);
      let _ = DeleteObject(HGDIOBJ(font.0));
      let _ = DeleteObject(HGDIOBJ(bitmap.0));
      let _ = DeleteDC(dc);
      image
    }
  }

  #[test]
  fn reads_rendered_text() {
    let image = render(&["Island grab test 4729", "Second marker line"], 900, 170);
    let lines = read_lines(&image).expect("Windows OCR runs");
    let all = lines.join("\n").to_lowercase();
    assert!(all.contains("island") && all.contains("4729"), "got {} lines", lines.len());
    assert!(all.contains("second marker"), "got {} lines", lines.len());
    assert_eq!(lines.len(), 2);
  }

  #[test]
  fn reads_a_tiny_snip_scaled_up() {
    // A strip too short for the engine as it is.
    let big = render(&["Marker 815"], 400, 80);
    let small = image::imageops::resize(&big, 200, 40, image::imageops::FilterType::Triangle);
    let lines = read_lines(&small).expect("Windows OCR runs");
    assert!(lines.join(" ").contains("815"), "got {} lines", lines.len());
  }

  #[test]
  fn a_blank_image_has_no_text() {
    let blank = RgbaImage::from_pixel(300, 120, image::Rgba([255, 255, 255, 255]));
    assert!(read_lines(&blank).expect("Windows OCR runs").is_empty());
  }

  #[test]
  fn large_images_are_scaled_to_fit() {
    let image = RgbaImage::new(3_000, 100);
    let fitted = prepare(&image, 1_000);
    assert_eq!(fitted.dimensions(), (1_000, 33));
    let small = RgbaImage::new(100, 30);
    assert_eq!(prepare(&small, 10_000).dimensions(), (300, 90));
    let usual = RgbaImage::new(600, 400);
    assert_eq!(prepare(&usual, 10_000).dimensions(), (1_200, 800));
    // already past the limit: read as it is
    let huge = RgbaImage::new(5_000, 4_000);
    assert_eq!(prepare(&huge, 10_000).dimensions(), (5_000, 4_000));
  }

  #[test]
  fn a_wait_ends_once() {
    let grab = Grab::new();
    let token = grab.arm();
    assert!(grab.images_first.load(Ordering::SeqCst));
    assert!(grab.take());
    assert!(!grab.images_first.load(Ordering::SeqCst));
    assert!(!grab.take());
    grab.expire(token);
    assert!(grab.last().is_none());
    let token = grab.arm();
    grab.expire(token);
    let last = grab.last().expect("a result");
    assert_eq!((last.seq, last.ok, last.reason), (1, false, Some("cancelled")));
    grab.finish(true, Some(2), None);
    assert_eq!(grab.last().unwrap().seq, 2);
  }
}
