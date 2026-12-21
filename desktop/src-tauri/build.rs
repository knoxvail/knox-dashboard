use std::path::Path;

fn main() {
  // The Noise key's loop is kept out of git (see ../.gitignore). Build with it
  // when the file is here, and without it when it is not: the app then works
  // the same and the page simply shows no Noise key.
  println!("cargo::rustc-check-cfg=cfg(brown_noise)");
  println!("cargo::rerun-if-changed=sounds");
  if Path::new("sounds/brown-noise.opus").exists() {
    println!("cargo::rustc-cfg=brown_noise");
  }
  tauri_build::build()
}
