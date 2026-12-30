use std::path::Path;

// The sounds the app hands to the page are kept out of git (see
// ../.gitignore): the loops for the background sound keys and the recorded key
// click. Build with each one that is here and without each one that is not. The
// app works the same either way: a sound with no file gets no key on the page,
// and with no recorded click the page plays the click it makes itself.
const SOUNDS: [(&str, &str); 4] = [
  ("brown_noise", "sounds/brown-noise.opus"),
  ("rain", "sounds/rain.opus"),
  ("meadow", "sounds/meadow.opus"),
  ("key_click", "sounds/key-click.wav"),
];

// The app's own commands, the top bar tools (src/island/mod.rs). Listing them
// here makes an allow-<name> permission for each, and once an app declares
// its commands, a command runs only where a capability grants it
// (capabilities/default.json).
const COMMANDS: &[&str] = &[
  "island_hello",
  "island_rev",
  "clip_list",
  "clip_copy",
  "clip_pin",
  "clip_remove",
  "clip_clear",
  "clip_drag",
  "grab_text",
  "shelf_list",
  "shelf_save",
  "shelf_open",
  "shelf_show",
  "shelf_remove",
  "shelf_drag",
  "bucket_put",
  "bucket_drag",
];

fn main() {
  println!("cargo::rerun-if-changed=sounds");
  for (name, file) in SOUNDS {
    println!("cargo::rustc-check-cfg=cfg({name})");
    if Path::new(file).exists() {
      println!("cargo::rustc-cfg={name}");
    }
  }
  let attributes = tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
  tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
