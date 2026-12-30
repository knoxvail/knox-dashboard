use std::time::Duration;

use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

// The top bar tools: clipboard history, screenshots dragged out as files, grab
// text and the shelf (see src/island/mod.rs and the README).
#[cfg(windows)]
mod island;

// The dashboard's own addresses: the hosted site, and the dev server that a
// debug build loads instead.
const DASHBOARD_HOSTS: [&str; 3] = ["knox-dashboard-pnsj.vercel.app", "localhost", "127.0.0.1"];

// The sounds for the deck. They stay out of the public repo, so they live only
// in this app: the files are kept out of git, and build.rs turns each one on
// only when it is there.
//
// The background sounds, by the name the page knows them by, each with the
// length of its loop in seconds. The page puts the keys in order and sets how
// loud each one plays (app/_board/sound.tsx).
const TRACKS: &[(&str, &[u8], f64)] = &[
  #[cfg(brown_noise)]
  ("brown", include_bytes!("../sounds/brown-noise.opus"), 120.0),
  #[cfg(rain)]
  ("rain", include_bytes!("../sounds/rain.opus"), 180.0),
  #[cfg(meadow)]
  ("meadow", include_bytes!("../sounds/meadow.opus"), 9_554_345.0 / 48_000.0),
];
// Each of those files carries this much wrap-around at both ends, so the page
// loops a part where the encoder had sound on both sides and the seam cannot
// click.
const PAD: f64 = 0.5;
// The key click: 98 ms cut from a sound made with OpenArt.
const KEY_CLICK: Option<&[u8]> = {
  #[cfg(key_click)]
  {
    Some(include_bytes!("../sounds/key-click.wav"))
  }
  #[cfg(not(key_click))]
  {
    None
  }
};

fn data_url(mime: &str, bytes: &[u8]) -> String {
  use base64::Engine;
  format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

// Hands the sounds to the page before any of the page's own scripts run, as
// data: URLs on window.__dashboardSound. Tauri runs this on every page the
// window opens, sign-in pages included, so it fills in only the dashboard's
// own addresses.
fn sound_script() -> Option<String> {
  if TRACKS.is_empty() && KEY_CLICK.is_none() {
    return None;
  }
  let tracks = TRACKS
    .iter()
    .map(|(id, file, length)| {
      let url = data_url("audio/ogg", file);
      format!(r#"{id}:{{url:"{url}",loopStart:{PAD},loopEnd:{}}}"#, PAD + length)
    })
    .collect::<Vec<_>>()
    .join(",");
  let click = KEY_CLICK.map(|file| format!(r#",click:"{}""#, data_url("audio/wav", file))).unwrap_or_default();
  let hosts = serde_json::to_string(&DASHBOARD_HOSTS).ok()?;
  Some(format!(
    r#"(function(){{if({hosts}.indexOf(location.hostname)<0)return;window.__dashboardSound={{tracks:{{{tracks}}}{click}}};}})();"#
  ))
}

// The window's start page: the dev server in a debug build, the hosted site in
// a release build, the same choice Tauri makes when it opens the window. The
// back key returns here.
fn board_url<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
  let config = app.config();
  let base = if tauri::is_dev() {
    config.build.dev_url.clone()?
  } else {
    match config.build.frontend_dist.as_ref()? {
      tauri::utils::config::FrontendDist::Url(url) => url.clone(),
      _ => return None,
    }
  };
  let start = match &config.app.windows.first()?.url {
    tauri::WebviewUrl::App(path) => path.to_string_lossy().replace('\\', "/"),
    _ => "/".to_string(),
  };
  base.join(&start).ok().map(|url| url.to_string())
}

// The back key for pages outside the board (see back-key.js).
fn back_script(board: &str) -> Option<String> {
  let hosts = serde_json::to_string(&DASHBOARD_HOSTS).ok()?;
  let board = serde_json::to_string(board).ok()?;
  Some(
    include_str!("back-key.js")
      .replace("__HOSTS__", &hosts)
      .replace("__BOARD__", &board),
  )
}

// The window opens hidden. The board shows it itself, right after it has
// dropped the system title bar (the boot script in app/layout.tsx), so the
// first frame is already seamless. Any other page is shown when it has
// loaded: an older version of the site, a sign-in page, the error page when
// the site cannot be reached.
fn show<R: Runtime>(window: &WebviewWindow<R>) {
  if !window.is_visible().unwrap_or(true) {
    let _ = window.show();
  }
}

// Windows draws the frosted glass only behind the window in use. When another
// app comes to the front it swaps the glass for flat grey. It goes by
// WM_NCACTIVATE, the message that has a window redraw its frame as active or
// not, so every one of those is passed on as "active" and the glass stays. A
// window that opens behind another one is never sent it, so that is done here,
// once the window is up. Which window has the keyboard is settled by other
// messages, left alone here.
#[cfg(windows)]
fn stay_see_through<R: Runtime>(window: &WebviewWindow<R>) {
  use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
  use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
  use windows::Win32::UI::WindowsAndMessaging::{SWP_SHOWWINDOW, WINDOWPOS, WM_NCACTIVATE, WM_WINDOWPOSCHANGED};

  unsafe extern "system" fn always_active(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    unsafe {
      match msg {
        WM_NCACTIVATE => {
          DefSubclassProc(hwnd, msg, WPARAM(1), lparam);
          LRESULT(1) // the switch to the other window may go ahead
        }
        WM_WINDOWPOSCHANGED => {
          let done = DefSubclassProc(hwnd, msg, wparam, lparam);
          let change = lparam.0 as *const WINDOWPOS;
          if !change.is_null() && (*change).flags.contains(SWP_SHOWWINDOW) {
            DefSubclassProc(hwnd, WM_NCACTIVATE, WPARAM(1), LPARAM(0));
          }
          done
        }
        _ => DefSubclassProc(hwnd, msg, wparam, lparam),
      }
    }
  }

  if let Ok(hwnd) = window.hwnd() {
    let _ = unsafe { SetWindowSubclass(hwnd, Some(always_active), 1, 0) };
  }
}

// Where a shortcut asks for the window, by the names Chrome gives these flags:
//   --window-position=X,Y   on the screen that has this point, in pixels
//   --start-maximized       filling that screen
fn asked_for() -> (Option<(f64, f64)>, bool) {
  let mut point = None;
  let mut maximized = false;
  for arg in std::env::args().skip(1) {
    if arg == "--start-maximized" {
      maximized = true;
    } else if let Some((x, y)) = arg.strip_prefix("--window-position=").and_then(|at| at.split_once(',')) {
      point = x.parse().ok().zip(y.parse().ok());
    }
  }
  (point, maximized)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let mut builder = tauri::Builder::default();
  // One copy at a time. The app opens with the computer, so its icon brings up
  // the window that is already there; a second copy would play a second sound
  // over the first. A debug build is let through, so the site can be worked on
  // with the app open.
  if !tauri::is_dev() {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _folder| {
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
      }
    }));
  }
  // The top bar tools' commands. Each is granted by name in
  // capabilities/default.json; build.rs declares them so none is open by
  // default.
  #[cfg(windows)]
  {
    builder = builder.invoke_handler(island::handler());
  }
  builder
    .setup(|app| {
      #[cfg(windows)]
      island::start(app);
      let handle = app.handle().clone();
      // The window is described in tauri.conf.json with "create": false, so
      // Tauri does not open it by itself. It is built here from that same
      // entry, which is the only place the handlers below can be attached.
      let mut window = WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
        // A link that asks for a new tab or window (target="_blank",
        // window.open) is sent to the default browser. No second app window
        // is opened.
        .on_new_window(|url, _features| {
          // Web links only. Anything else (file:, custom schemes) is dropped.
          if matches!(url.scheme(), "http" | "https") {
            std::thread::spawn(move || {
              let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
            });
          }
          NewWindowResponse::Deny
        })
        // Every page starts out with the system title bar, so a page that
        // cannot stand in for it (a sign-in, an API route, an error page) can
        // always be moved and closed. The board takes it off again as it
        // loads. Done from a thread of its own, not inside the navigation
        // event.
        .on_navigation(move |_url| {
          let handle = handle.clone();
          std::thread::spawn(move || {
            if let Some(window) = handle.get_webview_window("main") {
              if !window.is_decorated().unwrap_or(true) {
                let _ = window.set_decorations(true);
              }
            }
          });
          true
        })
        .on_page_load(|window, payload| {
          if matches!(payload.event(), PageLoadEvent::Finished) {
            show(&window);
          }
        });
      let (point, maximized) = asked_for();
      // A screen that is not plugged in is passed over, so the window never
      // opens out of sight. The window centers itself on the screen it is given.
      if let Some((x, y)) = point
        && let Some(screen) = app.monitor_from_point(x, y)?
      {
        window = window.position(x / screen.scale_factor(), y / screen.scale_factor());
      }
      if maximized {
        window = window.maximized(true);
      }
      if let Some(script) = sound_script() {
        window = window.initialization_script(script.as_str());
      }
      if let Some(script) = board_url(app.handle()).and_then(|board| back_script(&board)) {
        window = window.initialization_script(script.as_str());
      }
      let window = window.build()?;
      #[cfg(windows)]
      stay_see_through(&window);

      // The last resort, for a page that hangs while loading.
      let handle = app.handle().clone();
      std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        if let Some(window) = handle.get_webview_window("main") {
          show(&window);
        }
      });
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
