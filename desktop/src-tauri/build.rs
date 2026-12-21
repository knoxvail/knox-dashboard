use std::path::Path;

fn main() {
  // The sounds the app hands to the page are kept out of git (see
  // ../.gitignore): the Noise key's loop and the recorded key click. Build with
  // each one that is here and without each one that is not. The app works the
  // same either way: with no loop the page shows no Noise key, and with no
  // recorded click it plays the click it makes itself.
  println!("cargo::rustc-check-cfg=cfg(brown_noise)");
  println!("cargo::rustc-check-cfg=cfg(key_click)");
  println!("cargo::rerun-if-changed=sounds");
  if Path::new("sounds/brown-noise.opus").exists() {
    println!("cargo::rustc-cfg=brown_noise");
  }
  if Path::new("sounds/key-click.wav").exists() {
    println!("cargo::rustc-cfg=key_click");
  }
  tauri_build::build()
}
