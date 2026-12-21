use std::path::Path;

// The sounds the app hands to the page are kept out of git (see
// ../.gitignore): the loops for the background sound keys and the recorded key
// click. Build with each one that is here and without each one that is not. The
// app works the same either way: a sound with no file gets no key on the page,
// and with no recorded click the page plays the click it makes itself.
const SOUNDS: [(&str, &str); 4] = [
  ("brown_noise", "sounds/brown-noise.opus"),
  ("rainforest", "sounds/rainforest.opus"),
  ("meadow", "sounds/meadow.opus"),
  ("key_click", "sounds/key-click.wav"),
];

fn main() {
  println!("cargo::rerun-if-changed=sounds");
  for (name, file) in SOUNDS {
    println!("cargo::rustc-check-cfg=cfg({name})");
    if Path::new(file).exists() {
      println!("cargo::rustc-cfg={name}");
    }
  }
  tauri_build::build()
}
