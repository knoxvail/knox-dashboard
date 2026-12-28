// Small wrappers around the Windows calls the top bar tools use: DPAPI, known
// folders, and the shell (open, show in Explorer, the Recycle Bin, icons).

use std::ffi::{OsStr, OsString, c_void};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};

use windows::Win32::Foundation::{HLOCAL, HWND, LocalFree, SIZE};
use windows::Win32::Graphics::Gdi::{
  BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, GetObjectW, HGDIOBJ, ReleaseDC,
};
use windows::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoTaskMemFree, CoUninitialize};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::Shell::{
  AssocIsDangerous, FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, ILCreateFromPathW, ILFree,
  IShellItemImageFactory, KNOWN_FOLDER_FLAG, SHCreateItemFromParsingName, SHFILEOPSTRUCTW, SHFileOperationW, SHGetKnownFolderPath,
  SHOpenFolderAndSelectItems, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON, SW_SHOWNORMAL};
use windows::core::{GUID, PCWSTR};

pub fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
  s.as_ref().encode_wide().chain(Some(0)).collect()
}

// Mixed into the encryption, so a blob made by another program for the same
// Windows account does not decrypt as ours by accident.
const ENTROPY: &[u8] = b"dashboard top bar clipboard history v1";

fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
  CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 }
}

fn take_blob(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
  // SAFETY: DPAPI handed back out.cbData bytes at out.pbData, which are freed
  // with LocalFree once copied.
  unsafe {
    let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
    let _ = LocalFree(Some(HLOCAL(out.pbData as *mut c_void)));
    bytes
  }
}

/// Encrypts with DPAPI for the current Windows account: only this account on
/// this computer can read it back.
pub fn protect(plain: &[u8]) -> Option<Vec<u8>> {
  let input = blob(plain);
  let entropy = blob(ENTROPY);
  let mut out = CRYPT_INTEGER_BLOB::default();
  // SAFETY: the blobs point at live slices for the length of the call.
  unsafe { CryptProtectData(&input, PCWSTR::null(), Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
  Some(take_blob(out))
}

pub fn unprotect(sealed: &[u8]) -> Option<Vec<u8>> {
  let input = blob(sealed);
  let entropy = blob(ENTROPY);
  let mut out = CRYPT_INTEGER_BLOB::default();
  // SAFETY: as above.
  unsafe { CryptUnprotectData(&input, None, Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
  Some(take_blob(out))
}

pub fn known_folder(id: &GUID) -> Option<PathBuf> {
  // SAFETY: the returned string is copied and then freed with CoTaskMemFree.
  unsafe {
    let raw = SHGetKnownFolderPath(id, KNOWN_FOLDER_FLAG(0), None).ok()?;
    let path = PathBuf::from(OsString::from_wide(raw.as_wide()));
    CoTaskMemFree(Some(raw.0 as *const c_void));
    Some(path)
  }
}

// Runs f on a thread of its own with COM set up the way the shell wants it
// (single-threaded), and waits for it.
fn with_shell<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
  std::thread::spawn(move || {
    // SAFETY: COM is initialized and released on this same thread.
    let init = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    let out = f();
    if init.is_ok() {
      unsafe { CoUninitialize() };
    }
    out
  })
  .join()
  .ok()
}

/// Opens a file, folder or address with its default program, as a double
/// click in Explorer would.
pub fn shell_open(target: &OsStr) -> bool {
  let target = wide(target);
  with_shell(move || {
    // SAFETY: target is a NUL-terminated wide string that outlives the call.
    let done = unsafe { ShellExecuteW(None, PCWSTR::null(), PCWSTR(target.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    done.0 as isize > 32
  })
  .unwrap_or(false)
}

/// Opens Explorer on the file's folder with the file selected.
pub fn show_in_folder(path: &Path) -> bool {
  let path = wide(path);
  with_shell(move || {
    // SAFETY: the item list is created from a live wide string and freed here.
    unsafe {
      let item = ILCreateFromPathW(PCWSTR(path.as_ptr()));
      if item.is_null() {
        return false;
      }
      let done = SHOpenFolderAndSelectItems(item, None, 0).is_ok();
      ILFree(Some(item));
      done
    }
  })
  .unwrap_or(false)
}

/// Sends a file to the Recycle Bin. If Windows cannot recycle it (a drive with
/// no Recycle Bin), Windows asks before deleting it for good.
pub fn recycle(path: &Path) -> bool {
  // A list of paths, each ended by NUL, the whole list by another NUL.
  let mut from: Vec<u16> = path.as_os_str().encode_wide().collect();
  from.extend([0, 0]);
  let mut op = SHFILEOPSTRUCTW {
    hwnd: HWND::default(),
    wFunc: FO_DELETE,
    pFrom: PCWSTR(from.as_ptr()),
    pTo: PCWSTR::null(),
    fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING).0 as u16,
    ..Default::default()
  };
  // SAFETY: op and the path list it points at live through the call.
  let result = unsafe { SHFileOperationW(&mut op) };
  result == 0 && !op.fAnyOperationsAborted.as_bool()
}

/// Whether Windows counts this file type as one that can run code (programs,
/// scripts, shortcuts and the like).
pub fn runs_code(path: &Path) -> bool {
  const ALSO: [&str; 12] = ["exe", "com", "bat", "cmd", "ps1", "vbs", "js", "msi", "scr", "lnk", "url", "hta"];
  let Some(ext) = path.extension().and_then(OsStr::to_str) else {
    return false;
  };
  if ALSO.iter().any(|e| e.eq_ignore_ascii_case(ext)) {
    return true;
  }
  let dotted = wide(format!(".{ext}"));
  // SAFETY: dotted is a NUL-terminated wide string.
  unsafe { AssocIsDangerous(PCWSTR(dotted.as_ptr())) }.as_bool()
}

/// Whether the primary mouse button is down right now.
pub fn primary_button_down() -> bool {
  // SAFETY: plain reads of input state.
  unsafe {
    let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
    (GetAsyncKeyState(key.0 as i32) as u16 & 0x8000) != 0
  }
}

/// The file's icon from the shell, as a PNG about `size` pixels square, for
/// the picture that follows the pointer while a file is dragged.
pub fn shell_icon_png(path: &Path, size: i32) -> Option<Vec<u8>> {
  let path = wide(path);
  with_shell(move || {
    // SAFETY: COM is set up by with_shell; the bitmap is read and deleted here.
    unsafe {
      let factory: IShellItemImageFactory = SHCreateItemFromParsingName(PCWSTR(path.as_ptr()), None).ok()?;
      let bitmap = factory.GetImage(SIZE { cx: size, cy: size }, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK).ok()?;
      let object = HGDIOBJ(bitmap.0);
      let mut info = BITMAP::default();
      let got = GetObjectW(object, std::mem::size_of::<BITMAP>() as i32, Some(&mut info as *mut BITMAP as *mut c_void));
      let (w, h) = (info.bmWidth, info.bmHeight.abs());
      let mut pixels = vec![0u8; (w.max(0) * h * 4) as usize];
      let mut header = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
          biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
          biWidth: w,
          biHeight: -h,
          biPlanes: 1,
          biBitCount: 32,
          biCompression: BI_RGB.0,
          ..Default::default()
        },
        ..Default::default()
      };
      let dc = GetDC(None);
      let lines = if got == 0 || w <= 0 || h <= 0 {
        0
      } else {
        GetDIBits(dc, bitmap, 0, h as u32, Some(pixels.as_mut_ptr() as *mut c_void), &mut header, DIB_RGB_COLORS)
      };
      ReleaseDC(None, dc);
      let _ = DeleteObject(object);
      if lines == 0 {
        return None;
      }
      // Premultiplied blue, green, red, alpha to straight red, green, blue,
      // alpha.
      for p in pixels.chunks_exact_mut(4) {
        let a = p[3] as u32;
        let straight = |c: u8| if a == 0 { 0 } else { ((c as u32 * 255 + a / 2) / a).min(255) as u8 };
        let (b, g, r) = (straight(p[0]), straight(p[1]), straight(p[2]));
        p[0] = r;
        p[1] = g;
        p[2] = b;
      }
      let image = image::RgbaImage::from_raw(w as u32, h as u32, pixels)?;
      super::imaging::encode_png(&image, false)
    }
  })
  .flatten()
}
