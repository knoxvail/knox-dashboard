// Launch keys: a short list of links and files on the top bar. The list lives
// in a file on this computer that only its owner edits, read again on every
// call, so a change shows up without restarting the app:
//
//   %USERPROFILE%\.dashboard\launch.json   (DASHBOARD_LAUNCH_FILE overrides it)
//   { "items": [ { "label": "Sheet", "target": "C:/folder/file.xlsx" },
//                { "label": "Site", "target": "https://example.com" } ] }
//
// The page gets each item's id and label, never its target, and asks to open
// one by id. The app never writes this file.

use std::path::{Path, PathBuf};

use serde_json::Value;

pub struct Item {
  pub id: String,
  pub label: String,
  pub target: String,
}

pub enum Target {
  Url(String),
  Path(PathBuf),
}

pub const BAD_TARGET: &str = "That launch key points at something that can't be opened. Only https links and files or folders that exist can.";

pub fn file() -> Option<PathBuf> {
  if let Some(path) = std::env::var_os("DASHBOARD_LAUNCH_FILE") {
    return Some(PathBuf::from(path));
  }
  std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".dashboard").join("launch.json"))
}

/// The items in the launch file. A missing or unreadable file, or one that is
/// not the expected shape, gives an empty list.
pub fn read(path: &Path) -> Vec<Item> {
  match std::fs::read(path) {
    Ok(bytes) => parse(String::from_utf8_lossy(&bytes).trim_start_matches('\u{FEFF}')),
    Err(_) => Vec::new(),
  }
}

pub fn parse(json: &str) -> Vec<Item> {
  let Ok(value) = serde_json::from_str::<Value>(json) else {
    return Vec::new();
  };
  let Some(entries) = value.get("items").and_then(Value::as_array) else {
    return Vec::new();
  };
  let mut items: Vec<Item> = Vec::new();
  for entry in entries {
    let label = entry.get("label").and_then(Value::as_str).map(str::trim).unwrap_or("");
    let target = entry.get("target").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if label.is_empty() || target.is_empty() {
      continue;
    }
    // Two labels can make the same id ("Sheet" and "sheet!"). The later one
    // gets -2, -3 and so on, so every id names one item.
    let base = slug(label);
    let mut id = base.clone();
    let mut n = 2;
    while items.iter().any(|item| item.id == id) {
      id = format!("{base}-{n}");
      n += 1;
    }
    items.push(Item { id, label: label.to_string(), target: target.to_string() });
  }
  items
}

/// An item's id: its label lowercased, with every run of characters that are
/// not letters or digits turned into "-".
pub fn slug(label: &str) -> String {
  let mut out = String::with_capacity(label.len());
  let mut run = false;
  for c in label.chars().flat_map(char::to_lowercase) {
    if c.is_alphanumeric() {
      out.push(c);
      run = false;
    } else if !run {
      out.push('-');
      run = true;
    }
  }
  out
}

/// What an item opens: an https address, or a file or folder on this computer
/// that is there now. Anything else is refused.
pub fn check(target: &str) -> Result<Target, &'static str> {
  let target = target.trim();
  if target.len() > 8 && target.is_char_boundary(8) && target[..8].eq_ignore_ascii_case("https://") {
    let url = tauri::Url::parse(target).map_err(|_| BAD_TARGET)?;
    if url.scheme() != "https" || url.host_str().is_none_or(str::is_empty) {
      return Err(BAD_TARGET);
    }
    return Ok(Target::Url(url.to_string()));
  }
  if has_scheme(target) {
    // http:, file:, mailto:, ms-settings: and the rest.
    return Err(BAD_TARGET);
  }
  let path = PathBuf::from(target.replace('/', "\\"));
  let text = path.as_os_str().to_string_lossy();
  if !path.is_absolute() || text.starts_with(r"\\?\") || text.starts_with(r"\\.\") {
    return Err(BAD_TARGET);
  }
  if !path.exists() {
    return Err(BAD_TARGET);
  }
  Ok(Target::Path(path))
}

// "name:" at the start, two or more characters long, the way a URL scheme is.
// A drive letter ("C:") is one character and does not count.
fn has_scheme(target: &str) -> bool {
  match target.find(':') {
    Some(at) if at >= 2 => target[..at].chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')),
    _ => false,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn ids_are_lowercased_labels_with_dashes_for_runs() {
    assert_eq!(slug("Weekly Sheet"), "weekly-sheet");
    assert_eq!(slug("Q4 -- Report (final)!"), "q4-report-final-");
    assert_eq!(slug("  Two  Spaces"), "-two-spaces");
    assert_eq!(slug("A/B_c.d"), "a-b-c-d");
    assert_eq!(slug("Café Menü"), "café-menü");
    assert_eq!(slug("ALLCAPS123"), "allcaps123");
  }

  #[test]
  fn parses_the_items_and_skips_broken_ones() {
    let json = r#"{ "items": [
      { "label": " Marker Sheet ", "target": "C:/marker/one.xlsx" },
      { "label": "No target" },
      { "label": "", "target": "https://example.com" },
      { "label": 5, "target": "https://example.com" },
      { "label": "Marker Site", "target": "https://example.com/a" }
    ] }"#;
    let items = parse(json);
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].id, "marker-sheet");
    assert_eq!(items[0].label, "Marker Sheet");
    assert_eq!(items[0].target, "C:/marker/one.xlsx");
    assert_eq!(items[1].id, "marker-site");
  }

  #[test]
  fn repeated_ids_get_a_number() {
    let json = r#"{ "items": [
      { "label": "Sheet", "target": "https://example.com/1" },
      { "label": "sheet", "target": "https://example.com/2" },
      { "label": "SHEET", "target": "https://example.com/3" }
    ] }"#;
    let ids: Vec<String> = parse(json).into_iter().map(|item| item.id).collect();
    assert_eq!(ids, ["sheet", "sheet-2", "sheet-3"]);
  }

  #[test]
  fn a_bad_file_is_an_empty_list() {
    assert!(parse("").is_empty());
    assert!(parse("not json").is_empty());
    assert!(parse(r#"{ "things": [] }"#).is_empty());
    assert!(parse(r#"{ "items": "nope" }"#).is_empty());
    assert!(parse("[1, 2]").is_empty());
    assert!(read(Path::new(r"C:\no-such-folder-island-test\launch.json")).is_empty());
  }

  #[test]
  fn only_https_links_and_existing_paths_open() {
    assert!(matches!(check("https://example.com/page"), Ok(Target::Url(_))));
    assert!(matches!(check("HTTPS://example.com"), Ok(Target::Url(_))));
    assert!(check("http://example.com").is_err());
    assert!(check("https://").is_err());
    assert!(check("file:///C:/Windows").is_err());
    assert!(check("ms-settings:display").is_err());
    assert!(check("mailto:someone@example.com").is_err());
    assert!(check("javascript:alert(1)").is_err());
    assert!(check("relative/path.txt").is_err());
    assert!(check(r"\\?\C:\Windows").is_err());
    assert!(check(r"\\.\PhysicalDrive0").is_err());
    assert!(check(r"C:\no-such-folder-island-test\file.txt").is_err());
  }

  #[test]
  fn local_paths_use_backslashes() {
    let dir = std::env::temp_dir();
    let forward = dir.to_string_lossy().replace('\\', "/");
    match check(&forward) {
      Ok(Target::Path(path)) => assert!(!path.to_string_lossy().contains('/')),
      _ => panic!("the temp folder should open"),
    }
  }
}
