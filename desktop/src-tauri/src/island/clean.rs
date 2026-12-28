// Clean paste: text copied out of a PDF, an email or a narrow web column comes
// with a line break at the end of every printed line. This puts the lines of
// each paragraph back together and leaves the breaks that mean something:
// blank lines between paragraphs, list items, and the line after a colon.

/// Cleans text for pasting. Line breaks in the result are `\n`.
pub fn clean(text: &str) -> String {
  let text = normalize(text);
  let mut paragraphs: Vec<String> = Vec::new();
  let mut current: Option<String> = None;
  for line in text.split('\n').map(tidy) {
    if line.is_empty() {
      // A blank line ends the paragraph. A run of them is one break.
      if let Some(paragraph) = current.take() {
        paragraphs.push(finish(paragraph));
      }
      continue;
    }
    let Some(paragraph) = current.as_mut() else {
      current = Some(line);
      continue;
    };
    if hyphenated(paragraph, &line) {
      // "inter-" + "national": the word was split to fit the line.
      paragraph.pop();
      paragraph.push_str(&line);
    } else if paragraph.ends_with(SOFT_HYPHEN) && !starts_list_item(&line) {
      // A soft hyphen only ever marks where a word was split.
      paragraph.pop();
      paragraph.push_str(&line);
    } else if starts_list_item(&line) || paragraph.ends_with(':') {
      drop_soft_hyphen(paragraph);
      paragraph.push('\n');
      paragraph.push_str(&line);
    } else {
      drop_soft_hyphen(paragraph);
      paragraph.push(' ');
      paragraph.push_str(&line);
    }
  }
  if let Some(paragraph) = current {
    paragraphs.push(finish(paragraph));
  }
  paragraphs.join("\n\n")
}

const SOFT_HYPHEN: char = '\u{AD}';

// One kind of line break and one kind of space: Windows and old Mac line
// endings, Unicode's own line and paragraph separators, form feeds (a page
// break in text from a PDF), and the non-breaking spaces that web pages and
// word processors use. Invisible zero-width characters go.
fn normalize(text: &str) -> String {
  let mut out = String::with_capacity(text.len());
  let mut chars = text.chars().peekable();
  while let Some(c) = chars.next() {
    match c {
      '\r' => {
        if chars.peek() == Some(&'\n') {
          chars.next();
        }
        out.push('\n');
      }
      '\n' | '\u{0B}' | '\u{85}' | '\u{2028}' => out.push('\n'),
      '\u{0C}' | '\u{2029}' => out.push_str("\n\n"),
      '\u{A0}' | '\u{2007}' | '\u{202F}' => out.push(' '),
      '\u{200B}' | '\u{FEFF}' => {}
      _ => out.push(c),
    }
  }
  out
}

// A line trimmed, with each run of spaces and tabs inside it made one space.
// Soft hyphens inside the line are dropped; one at the very end is kept for
// clean() to read.
fn tidy(line: &str) -> String {
  let line = line.trim();
  let mut out = String::with_capacity(line.len());
  let mut space = false;
  let count = line.chars().count();
  for (i, c) in line.chars().enumerate() {
    if c == ' ' || c == '\t' {
      space = true;
      continue;
    }
    if c == SOFT_HYPHEN && i + 1 < count {
      continue;
    }
    if space && !out.is_empty() {
      out.push(' ');
    }
    space = false;
    out.push(c);
  }
  out
}

// A line that ends in a hyphen between two lowercase letters, followed by a
// line that starts with a lowercase letter.
fn hyphenated(previous: &str, next: &str) -> bool {
  let mut tail = previous.chars().rev();
  tail.next() == Some('-')
    && tail.next().is_some_and(char::is_lowercase)
    && next.chars().next().is_some_and(char::is_lowercase)
}

// A bullet (•, or - or * and a space) or a number of up to three digits
// followed by . or ) and then a space or the end of the line. "3.5 million"
// does not count.
fn starts_list_item(line: &str) -> bool {
  let mut chars = line.chars();
  match chars.next() {
    Some('•') => true,
    Some('-' | '*') => chars.next() == Some(' '),
    Some(c) if c.is_ascii_digit() => {
      let digits = line.chars().take_while(char::is_ascii_digit).count();
      let mut rest = line[digits..].chars();
      digits <= 3 && matches!(rest.next(), Some('.' | ')')) && matches!(rest.next(), None | Some(' '))
    }
    _ => false,
  }
}

fn drop_soft_hyphen(paragraph: &mut String) {
  if paragraph.ends_with(SOFT_HYPHEN) {
    paragraph.pop();
  }
}

fn finish(mut paragraph: String) -> String {
  drop_soft_hyphen(&mut paragraph);
  paragraph
}

#[cfg(test)]
mod tests {
  use super::clean;

  #[test]
  fn joins_the_lines_of_a_paragraph() {
    let pdf = "The quick brown fox\njumps over the lazy\ndog near the river.";
    assert_eq!(clean(pdf), "The quick brown fox jumps over the lazy dog near the river.");
  }

  #[test]
  fn rejoins_a_word_split_with_a_hyphen() {
    assert_eq!(clean("an inter-\nnational marker"), "an international marker");
    assert_eq!(clean("ac-\ncount"), "account");
  }

  #[test]
  fn keeps_hyphens_that_are_not_between_lowercase_letters() {
    // An uppercase letter or a digit on either side is not a split word.
    assert_eq!(clean("TEST-\nmarker"), "TEST- marker");
    assert_eq!(clean("covid-\n19"), "covid- 19");
    assert_eq!(clean("e-\nMail"), "e- Mail");
    // A hyphen on its own at the end of a line.
    assert_eq!(clean("a -\nb"), "a - b");
  }

  #[test]
  fn keeps_blank_lines_as_paragraph_breaks() {
    let text = "First para line one\nline two.\n\nSecond para\nline two.";
    assert_eq!(clean(text), "First para line one line two.\n\nSecond para line two.");
  }

  #[test]
  fn a_run_of_blank_lines_is_one_break_and_the_ends_are_trimmed() {
    let text = "\n\n  \nOne.\n\n\n \t \n\nTwo.\n\n";
    assert_eq!(clean(text), "One.\n\nTwo.");
  }

  #[test]
  fn keeps_list_items_on_their_own_lines() {
    let text = "Bring:\n• alpha\n• beta that wraps\nonto a second line\n- gamma\n* delta";
    assert_eq!(clean(text), "Bring:\n• alpha\n• beta that wraps onto a second line\n- gamma\n* delta");
  }

  #[test]
  fn keeps_numbered_items_on_their_own_lines() {
    let text = "Steps\n1. open the file\n2) save it\n10. close\nit after";
    assert_eq!(clean(text), "Steps\n1. open the file\n2) save it\n10. close it after");
  }

  #[test]
  fn numbers_that_are_not_list_items_join() {
    assert_eq!(clean("about\n3.5 million"), "about 3.5 million");
    assert_eq!(clean("in the year\n2024. Then"), "in the year 2024. Then");
    assert_eq!(clean("see\n-5 degrees"), "see -5 degrees");
    assert_eq!(clean("a\n*marker*"), "a *marker*");
  }

  #[test]
  fn keeps_the_break_after_a_colon() {
    assert_eq!(clean("Marker one:\nmarker two\nmarker three"), "Marker one:\nmarker two marker three");
  }

  #[test]
  fn normalizes_line_endings_and_spaces() {
    let text = "alpha\r\nbeta\rgamma\u{2028}delta\u{A0}epsilon\u{202F}zeta";
    assert_eq!(clean(text), "alpha beta gamma delta epsilon zeta");
    assert_eq!(clean("a\r\n\r\nb"), "a\n\nb");
    assert_eq!(clean("page one\u{0C}page two"), "page one\n\npage two");
  }

  #[test]
  fn collapses_runs_of_spaces_and_tabs_and_trims_lines() {
    assert_eq!(clean("  lots   of \t\t space  \n   here\t"), "lots of space here");
  }

  #[test]
  fn handles_soft_hyphens() {
    assert_eq!(clean("exam\u{AD}\nple text"), "example text");
    assert_eq!(clean("mid\u{AD}word"), "midword");
    assert_eq!(clean("end\u{AD}\n\nnext"), "end\n\nnext");
  }

  #[test]
  fn drops_zero_width_characters() {
    assert_eq!(clean("\u{FEFF}mark\u{200B}er"), "marker");
  }

  #[test]
  fn empty_and_blank_text_stays_empty() {
    assert_eq!(clean(""), "");
    assert_eq!(clean(" \n\t\r\n "), "");
  }

  #[test]
  fn leaves_clean_text_alone() {
    let text = "Already clean.\n\nTwo paragraphs:\n- one\n- two";
    assert_eq!(clean(text), text);
  }
}
