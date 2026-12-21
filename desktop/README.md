# Dashboard desktop app

A small Tauri v2 app that shows the dashboard in its own window. It has no web
code of its own. The window loads the same site the browser does, with
`?shell=desktop` on the address so the page drops its background. The window is
transparent, and Windows 11 draws its acrylic material, a frosted glass, behind
the page.

| How it is run | Page it loads |
| --- | --- |
| `npm run dev` | `http://localhost:3000/?shell=desktop` |
| The built app | `https://knox-dashboard-pnsj.vercel.app/?shell=desktop` |

Changes to the site show up on the next reload (F5). The app needs a rebuild
only when something in this folder changes.

## Install first

Two things have to be installed once before this builds. Run both in
PowerShell, then open a new terminal.

1. Visual Studio 2022 Build Tools with the C++ workload. It is a large
   download and Windows asks for admin rights.

   ```powershell
   winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

   Keep `--includeRecommended`. The compiler and the Windows SDK are in the
   recommended set, and `--add` alone leaves them out.

2. Rust, through rustup.

   ```powershell
   winget install --id Rustlang.Rustup -e
   ```

WebView2 is part of Windows 11, so there is nothing to install for it.

Then check the setup from this folder:

```powershell
npm install
npx tauri info
```

`tauri info` should show a check mark for WebView2, MSVC, rustc and Cargo, and
the Rust toolchain line should end in `-msvc`. If it does not, run
`rustup default stable-msvc`. It also lists `@tauri-apps/api` and
`@tauri-apps/plugin-opener` as not installed. That is expected. The page does
not use them.

## Run

Start the site first, from the repo root, with `npm run dev` (port 3000). Then
in a second terminal:

```powershell
cd desktop
npm run dev
```

This runs `tauri dev`. It waits up to three minutes for port 3000 to answer,
then compiles and opens the window. The first compile is slow because it builds
Tauri itself. Later ones are quick.

## Build

```powershell
cd desktop
npm run build
```

- Installer: `src-tauri\target\release\bundle\nsis\Dashboard_0.1.0_x64-setup.exe`
- The program on its own: `src-tauri\target\release\dashboard.exe`

The installer installs for the current user and needs no admin rights. The
first build downloads the NSIS installer tools. Use `npm run build`, not a
plain `cargo build`: only the Tauri build makes a release app that loads the
hosted site. For an `.msi` as well, set `bundle.targets` to `"all"` in
`src-tauri/tauri.conf.json`.

## Window material

In `src-tauri/tauri.conf.json`, in the window entry:

```json
"windowEffects": { "effects": ["acrylic"] }
```

Windows applies the first name in the list and ignores the rest, so a second
name is not a fallback.

- `acrylic` (now): frosted glass. It blurs the wallpaper and the windows behind
  it. Uses more GPU.
- `mica`: opaque. It takes a soft tint from the desktop wallpaper and does not
  show the windows behind it. Cheap to draw.

To switch, change the name in the list. `micaDark`, `micaLight` and `tabbed` also work
on Windows 11.

Both follow the Windows light or dark setting, and the board's default colors
need the dark one. If Windows is ever set to light, `"theme": "Dark"` on the
window entry is the setting to try. That has not been tested.

Windows shows a flat color instead of the material when the window is not the
active one, when Transparency effects is off (Settings > Personalization >
Colors), and in battery saver.

## How see-through

Two strengths near the top of `app/globals.css`, on `:root[data-shell="desktop"]`,
set how much of the desktop shows through. Lower is clearer.

- `--shell-slab` (36%): the slab under the whole board.
- `--shell-box` (28%): the tint each box adds on top of it.

They were 50% and 34% before the window was made more see-through. When
Windows has Transparency effects turned off, both go solid.

## Seamless top

On the board the window has no system title bar: the deck runs to the top
edge and is the title bar. Drag it to move the window, double click it to
maximize. Minimize, maximize and close sit in the top right corner, the size
and place of the system's, drawn with the system's own glyphs. Custom keys do
not get the snap layouts that hover over the system maximize button shows;
Win+Z opens them.

How it fits together:

- The window opens hidden, with the system title bar (`"visible": false` and
  `"decorations": true` in `src-tauri/tauri.conf.json`).
- The board's boot script (`SHELL_BOOT` in `app/layout.tsx`) asks the window
  to drop the title bar and then to show itself, so the first frame is already
  seamless. It then marks `<html data-titlebar="own">`.
- That mark brings up the keys (`app/_board/frame.tsx`) and drops the board's
  own keys below them (`globals.css`, after the deck rules). The deck and the lock
  screen carry `data-tauri-drag-region="deep"`, which Tauri's drag script
  reads: a press anywhere on them moves the window, except on a key or field.
- Every navigation gives the title bar back (`on_navigation` in
  `src-tauri/src/lib.rs`), so a sign-in page, an API route or the error page
  for a site that cannot be reached can always be moved and closed. A page
  that never asks is shown once it has loaded, or after four seconds at most.

To go back to the system title bar for good, delete the request in
`SHELL_BOOT` and set `"visible": true`.

## Back key

The window has no address bar and no back button, so a page that leaves the
board (a sign-in, a link that opens in the window) would be a dead end. On
any page that is not the board, the app puts a key in the top left corner,
an arrow and "Dashboard", that goes straight back to the window's start page:
the hosted site in the built app, the dev server in a debug build. The board
is the root page on any of the dashboard's addresses, and it never shows the
key.

The key is `src-tauri/src/back-key.js`, which `src-tauri/src/lib.rs` runs at
the start of every page in the main frame. It sits in a closed shadow root,
so a page's styles and scripts cannot reach it. Its look comes from a
constructed style sheet and it is built from elements and text only, which is
what lets it through on sign-in pages: they set strict Content Security
Policies and require Trusted Types. Alt+Left still works as the browser's own
back.

## Sound

The deck has two keys that latch, Noise and Clicks. Each device keeps them as
they were left. The code is `app/_board/sound.tsx`.

- **Noise** plays brown noise: a two-minute loop cut from a recording Knox
  supplied. It is not ours to publish, so it lives only in this app.
  `src-tauri/sounds/brown-noise.opus` is git-ignored, the build packs it into
  the program, and `src-tauri/src/lib.rs` hands it to the page before the
  page's own scripts run, as `window.__dashboardSound` (on the dashboard's own
  addresses only). A browser has no loop, so the Noise key shows only in the
  app. Without the file the app still builds; the key just does not appear.
- **Clicks** plays a key click on every press of a button or link, and on the
  Alt+digit view keys. In the app it is a recorded click: 98 ms cut from a
  sound made with OpenArt. Like the loop it stays out of the public repo
  (`src-tauri/sounds/key-click.wav`, git-ignored) and reaches the page as
  `window.__dashboardSound.click`. The page decodes it as the deck mounts and
  plays it at 0.15. A browser has no recording, so there the click is made in
  code from a few milliseconds of shaped noise, as loud as the recorded one.
  Without the file the app still builds and plays the made click.

Sound can only start after a press, so noise that was left on starts again at
the first click or key after the window opens.

### Remaking the click

From the one-second OpenArt MP3, with ffmpeg, in this folder:

```powershell
ffmpeg -i click.mp3 -af "atrim=start=0.052:end=0.150,asetpts=PTS-STARTPTS,afade=t=in:d=0.001,afade=t=out:st=0.058:d=0.040:curve=qsin" -ar 48000 -ac 1 -c:a pcm_s16le -map_metadata -1 -fflags +bitexact -flags:a +bitexact src-tauri\sounds\key-click.wav
```

The strike starts 52 ms into the file and has faded into the noise floor by
150 ms. The two channels are the same sound (correlation 0.998), so it is
kept as mono. A 1 ms fade in and a 40 ms fade out keep the cut ends from
clicking on their own. The level in the page, `RECORDED_CLICK_LEVEL` in
`app/_board/sound.tsx`, was set so the recorded click carries the same
K-weighted energy (the measure LUFS uses) as the made one; with a different
file, start from there and adjust by ear. To make every click louder or softer,
change it and `CLICK_LEVEL` by the same ratio.

### Remaking the loop

From a long, even brown noise MP3, with ffmpeg, in this folder:

```powershell
ffmpeg -ss 1200 -t 124 -i brown.mp3 -filter_complex "[0:a]aresample=48000,asplit=2[a][b];[a]atrim=start=4:end=124,asetpts=PTS-STARTPTS[body];[b]atrim=start=0:end=4,asetpts=PTS-STARTPTS[head];[body][head]acrossfade=d=4:c1=qsin:c2=qsin,volume=-11dB[out]" -map "[out]" -f f32le -acodec pcm_f32le loop.f32
```

```powershell
ffmpeg -f f32le -ar 48000 -ac 2 -i loop.f32 -filter_complex "[0:a]asplit=3[x][y][z];[x]atrim=start=119.5,asetpts=PTS-STARTPTS[t];[z]atrim=end=0.5,asetpts=PTS-STARTPTS[h];[t][y][h]concat=n=3:v=0:a=1[out]" -map "[out]" -c:a libopus -b:a 96k -vbr constrained src-tauri\sounds\brown-noise.opus
```

The first takes two minutes from 20 minutes in, crossfades its tail into its
head so it loops with no seam, and brings it down 11 dB to about -24 LUFS (the
recording is -13). The second adds half a second of wrap-around to each end
before encoding, because Opus disturbs the first and last few milliseconds of
a file; the page loops 0.5 s to 120.5 s, where the encoder had sound on both
sides. Checked on 2026-12-21: Chromium decodes the file to exactly 121 s, and
the step across the loop point is no bigger than any other step. If the length
or the padding changes, change `loopStart` and `loopEnd` in
`src-tauri/src/lib.rs` to match.

## What is set up

- Links that open a new tab, such as Open in Gmail, go to the default browser.
  `src-tauri/src/lib.rs` does this. For it to work the window has
  `"create": false` in the config and is opened from that file, so leave that
  key as it is.
- The page gets window commands and nothing else.
  `src-tauri/capabilities/default.json` lists them: drop the title bar, show,
  minimize, maximize, close, drag. Tauri counts the hosted site as the app's
  own page, so anything added there is handed to that site; keep it to what
  the window needs. The sounds and the back key reach the page through
  scripts the window runs on load, not through commands.
- `"dragDropEnabled": false` turns off Tauri's own file-drop handling. With it
  on, drag and drop inside the page does not work on Windows.
- The app keeps its own cookies and storage, apart from the browser. Gmail and
  Spotify have to be connected again inside the app.
- The icon is the Tauri default. `npx tauri icon path\to\icon.png` replaces the
  set.
- After the first build, commit `src-tauri/Cargo.lock`.

## Checked

On 2026-12-21, with Rust 1.100.1 and Tauri 2.13.1 on Windows 11, against the
dev server (a debug build loads `devUrl`):

- Debug and release builds compile, and `npm run build` makes the NSIS
  installer (about 3 MB).
- The window opens frosted, without the old bug where a transparent window
  stayed solid until resized.
- The noise loop reaches the page and decodes in the window's WebView2 to
  exactly 121 seconds. Noise and Clicks latch, and each device keeps them.
- The seamless top: the board drops the system title bar before the window
  shows, the keys sit flush in the corner, and the maximize key turns into
  restore while the window fills the screen.
- The recorded click reaches the page and decodes to 98 ms, mono, 48 kHz.
- The back key, in a test copy on a throwaway profile: it shows on the
  Spotify and Google sign-in pages and on a missing page, never on the board,
  and a real mouse press on it returns to the board, which drops the title
  bar again.

## Not tested yet

- The window keys by hand (minimize, maximize, close), moving the window by
  dragging the deck, and resizing it from its edges with no title bar.
- New-tab links opening in the default browser.
- Signing in to Google inside the built app (Spotify works). Google can refuse
  sign-in inside an embedded webview. A debug build cannot finish a sign-in
  where it started: both send the window back to the hosted site
  (`SITE_URL` in their callback routes), not to the dev server.
- Drag and drop inside the page.
- The window size on the laptop screen. `"preventOverflow": true` should
  shrink the window to fit.
