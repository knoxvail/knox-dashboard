use std::time::Duration;

use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

// The dashboard's own addresses: the hosted site, and the dev server that a
// debug build loads instead.
const DASHBOARD_HOSTS: [&str; 3] = ["knox-dashboard-pnsj.vercel.app", "localhost", "127.0.0.1"];

// The brown noise loop for the Noise key on the deck. It is cut from a
// recording that is not ours to publish, so it lives only in this app: the
// file is kept out of git, and build.rs turns this on only when it is there.
#[cfg(brown_noise)]
const BROWN_NOISE: &[u8] = include_bytes!("../sounds/brown-noise.opus");

// Hands the loop to the page before any of the page's own scripts run, as a
// data: URL on window.__dashboardSound. The file carries half a second of
// wrap-around on each side, so the page loops only the 120 seconds between
// loopStart and loopEnd, where the encoder had sound on both sides and the
// seam cannot click. Tauri runs this on every page the window opens, sign-in
// pages included, so it fills in only the dashboard's own addresses.
#[cfg(brown_noise)]
fn sound_script() -> Option<String> {
  use base64::Engine;
  let data = base64::engine::general_purpose::STANDARD.encode(BROWN_NOISE);
  let hosts = serde_json::to_string(&DASHBOARD_HOSTS).ok()?;
  Some(format!(
    r#"(function(){{if({hosts}.indexOf(location.hostname)<0)return;window.__dashboardSound={{brownNoise:"data:audio/ogg;base64,{data}",loopStart:0.5,loopEnd:120.5}};}})();"#
  ))
}

#[cfg(not(brown_noise))]
fn sound_script() -> Option<String> {
  None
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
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
      if let Some(script) = sound_script() {
        window = window.initialization_script(script.as_str());
      }
      window.build()?;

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
