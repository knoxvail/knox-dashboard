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

Windows shows a flat color instead of the material when Transparency effects is
off (Settings > Personalization > Colors) and in battery saver. Left to itself
it would do the same whenever another window is in use. `stay_see_through` in
`src-tauri/src/lib.rs` prevents that: Windows goes by the message that has a
window redraw its frame as active or not, and the app always answers it as
active.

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
- That mark brings up the keys (`app/_board/frame.tsx`), over the end of the
  deck, where the date is. The deck and the lock screen carry
  `data-tauri-drag-region="deep"`, which Tauri's drag script reads: a press
  anywhere on them moves the window, except on a key or field.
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

## Opening with the computer

A shortcut in the Startup folder (Win+R, `shell:startup`) opens the app at
sign-in. It carries two flags, which go by the names Chrome gives them and are
read by `asked_for` in `src-tauri/src/lib.rs`:

- `--window-position=X,Y`: open on the screen that has this point, in pixels.
  If that screen is not plugged in, the app opens on the main one.
- `--start-maximized`: fill that screen.

To make the shortcut, or to change where the app opens:

```powershell
$app = "$env:LOCALAPPDATA\Dashboard"; $link = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Startup'))\dashboard.lnk"); $link.TargetPath = "$app\dashboard.exe"; $link.Arguments = '--window-position=2840,0 --start-maximized'; $link.WorkingDirectory = $app; $link.IconLocation = "$app\dashboard.exe,0"; $link.Save()
```

Opened before the network is up, the window shows the browser's error page, and
the board loads by itself a few seconds after the connection comes back.

Only one copy runs at a time (`tauri-plugin-single-instance`). Opening the app
again brings up the window that is already there. It goes by the `identifier` in
`tauri.conf.json`, so to try a release build next to the installed app, build it
with an identifier of its own (`--config` takes a JSON file with the change).
`npm run dev` is not held to this.

## Sound

The bottom bar has the background sound, Noise, Rain or Meadow, with its
volume, and the key clicks. The code is `app/_board/sound.tsx`.

- **Noise, Rain, Meadow.** One plays at a time. Pressing another crosses
  over to it, and pressing the one that is down turns the sound off. The brown
  noise starts by itself each time the app opens, whatever was on or off when it
  closed. Another choice holds for as long as the window is open, through a
  reload or a trip to a sign-in page.
- **Key clicks** plays a click on every press of a button or link, and on the
  Alt+digit view keys. Each device keeps it as it was left. In the app it is a
  recorded click: 98 ms cut from a sound made with OpenArt, played at 0.15. A
  browser has no recording, so there the click is made in code from a few
  milliseconds of shaped noise, as loud as the recorded one.

The recordings are Knox's to use and not ours to publish, so they live only in
this app. The files in `src-tauri/sounds/` are git-ignored, the build packs them
into the program, and `src-tauri/src/lib.rs` hands them to the page before the
page's own scripts run, as `window.__dashboardSound` (on the dashboard's own
addresses only). A browser has none of it, so the three sounds show only in
the app. The app builds without the files too: a sound with no file gets no
key, and without the click file the page makes its own click.

| File | What it is |
| --- | --- |
| `brown-noise.opus` | 2:00 of brown noise |
| `rain.opus` | 3:00 of rain, with some far-off thunder |
| `meadow.opus` | 3:19 of cows and birdsong |
| `key-click.wav` | the key click |

The app and the site have to agree on the shape of `window.__dashboardSound`
(`tracks` and `click`). When it changes, deploy the site and reinstall the app
together, or the sounds go missing until both are new.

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

### Remaking a loop

Every file carries half a second of wrap-around at each end, because Opus
disturbs the first and last few milliseconds. The page loops the part between,
where the encoder had sound on both sides. If a length changes, change it in
`TRACKS` in `src-tauri/src/lib.rs`.

**Brown noise**, from a long, even MP3, with ffmpeg, in this folder:

```powershell
ffmpeg -ss 1200 -t 124 -i brown.mp3 -filter_complex "[0:a]aresample=48000,asplit=2[a][b];[a]atrim=start=4:end=124,asetpts=PTS-STARTPTS[body];[b]atrim=start=0:end=4,asetpts=PTS-STARTPTS[head];[body][head]acrossfade=d=4:c1=qsin:c2=qsin,volume=-11dB[out]" -map "[out]" -f f32le -acodec pcm_f32le loop.f32
```

```powershell
ffmpeg -f f32le -ar 48000 -ac 2 -i loop.f32 -filter_complex "[0:a]asplit=3[x][y][z];[x]atrim=start=119.5,asetpts=PTS-STARTPTS[t];[z]atrim=end=0.5,asetpts=PTS-STARTPTS[h];[t][y][h]concat=n=3:v=0:a=1[out]" -map "[out]" -c:a libopus -b:a 96k -vbr constrained src-tauri\sounds\brown-noise.opus
```

The first takes two minutes from 20 minutes in, crossfades its tail into its
head so it loops with no seam, and brings it down 11 dB to about -24 LUFS (the
recording is -13).

**Rain and meadow.** Both hour-long recordings are one short piece on
repeat, so each loop is exactly one pass of it and nothing is left out. The
numbers, in samples at 48 kHz after the seek:

| | Seek | Pass starts | Pass length | Threshold | Ratio | Gain |
| --- | --- | --- | --- | --- | --- | --- |
| Rain | 60 s | 3072000 | 8640000 | 0 dB | 1 | -10.3 dB |
| Meadow | 302 s | 254345 | 9554345 | -42 dB | 3 | 18 dB |

```powershell
$mp3 = 'rain.mp3'; $name = 'rain'; $seek = 60; $a = 3072000; $p = 8640000; $th = 0; $ra = 1; $g = -10.3
```

```powershell
ffmpeg -ss $seek -t ([int](($a + $p) / 48000) + 3) -i $mp3 -filter_complex "[0:a]aresample=48000,acrossover=split=2500:order=4th[lo][hi];[hi]acompressor=threshold=${th}dB:ratio=${ra}:attack=5:release=200:knee=4:detection=rms:link=maximum[soft];[lo][soft]amix=inputs=2:normalize=0,asplit=2[x][y];[x]atrim=start_sample=${a}:end_sample=$($a + $p),asetpts=PTS-STARTPTS[body];[y]atrim=start_sample=$($a - 2400):end_sample=${a},asetpts=PTS-STARTPTS[head];[body][head]acrossfade=ns=2400:c1=tri:c2=tri,volume=${g}dB[out]" -map "[out]" -f f32le -acodec pcm_f32le loop.f32
```

```powershell
ffmpeg -f f32le -ar 48000 -ac 2 -i loop.f32 -filter_complex "[0:a]asplit=3[x][y][z];[x]atrim=start_sample=$($p - 24000),asetpts=PTS-STARTPTS[t];[z]atrim=end_sample=24000,asetpts=PTS-STARTPTS[h];[t][y][h]concat=n=3:v=0:a=1[out]" -map "[out]" -c:a libopus -b:a 96k -vbr constrained -map_metadata -1 "src-tauri\sounds\$name.opus"
```

The first softens only what is above 2.5 kHz, where the meadow's loudest bird
calls are (a ratio of 1 leaves the rain as it is), cuts the pass out, and blends 50 ms across the join. The second adds the
wrap-around and encodes.

**How loud each one plays.** All three files read about -24 LUFS, but that meter
is made for speech and music. Most of the brown noise sits so low that the ear
hears it as far softer than rain or birdsong at the same reading. A model of how
loud a sound seems (Zwicker's) puts the rain about 19 dB and the meadow about
16 dB above the noise, so `SOUNDS` in `app/_board/sound.tsx` plays them at
0.11 and 0.155. That was worked out, not judged by ear.

By ear that was still too loud to work to. So each sound has a volume on the
slider under it, and those two start at 45%, 8 dB under that match. The
noise starts at 70%, which is its match. All the way up is 6 dB over it. The
page remembers where each slider was left. To change where one starts, edit its
`at` there and deploy the site; the app does not need a rebuild.

## The dock's tools

At the left of the deck are the last three screenshots, Shelf and Screenshot.
Shelf opens one tray with the screenshots, the files and the copied text in it.
The page draws all of it (`app/_board/dock.tsx`); this app does the work, in
`src-tauri/src/island/`. They exist only in the app. The page first asks for
them (`island_hello`, which answers version 3); a browser, or an app older than
the page, does not answer as it should, and the page leaves them out.

- **Copied text and screenshots.** The clipboard's history. The app watches the
  clipboard and keeps what is copied: text, images and file lists, newest
  first. Picking one puts it back on the clipboard, text as plain text. Pinned
  items stay until they are unpinned. The rest go after three days, or once
  there are more than 40 texts and file lists or 24 images. The two are counted
  apart, so copied text never pushes a screenshot out. A copy that its program
  marks as private is never kept. Password managers do this, with the clipboard
  formats `ExcludeClipboardContentFromMonitorProcessing`,
  `Clipboard Viewer Ignore`, or `CanIncludeInClipboardHistory` set to 0.
- **Dragging a screenshot out.** It lands where it is dropped as a real PNG
  file (`clip_drag`). For that the app writes the picture, not encrypted, to its
  `out` folder (`outbox.rs`). What takes the drop may read the file a while
  later, so it stays for about an hour. It goes sooner when the screenshot
  leaves the history, and the folder is emptied each time the app starts.
- **Dragging a file out of the bucket.** The page reads the file from the web
  and hands it over (`bucket_put`), and the app writes it to its `bucket` folder
  and starts the drag (`bucket_drag`). It is kept as long as a screenshot is,
  and marked as coming from the web, as a browser marks a download.
- **Screenshot** (`grab_text`). Opens Windows' own snip overlay, the one
  Win+Shift+S opens, and waits 60 seconds for the snip. The picture is kept with
  the other screenshots and stays on the clipboard, ready to paste. Windows' own
  text recognition reads it at twice its size, in the languages of the Windows
  profile, and the words go into the history as copied text. Windows installs the
  recognizer with each language (Settings > Time & language > Language & region).
- **Shelf.** A folder for files kept at hand, `%USERPROFILE%\Shelf`, made on
  first start. The page shows it with the three newest files in Downloads.
  Dropping a file on the shelf copies it into the folder; a name already there
  gets " (2)". From the page a file can be opened, shown in Explorer, dragged
  out as the real file, or sent to the Recycle Bin. Files in Downloads are
  only listed, never removed. Programs and scripts on the shelf do not open
  from the page; Show in folder opens Explorer, where they can be run.

| What | Where |
| --- | --- |
| Clipboard history | `%LOCALAPPDATA%\app.knox.dashboard\clip\`, encrypted |
| Screenshots being dragged out | `%LOCALAPPDATA%\app.knox.dashboard\out\`, plain PNG, for about an hour |
| Bucket files being dragged out | `%LOCALAPPDATA%\app.knox.dashboard\bucket\`, for about an hour |
| Shelf | `%USERPROFILE%\Shelf` |
| Newest downloads | the Downloads folder, as Windows knows it |

The clipboard history never leaves the computer. It is encrypted with
Windows' DPAPI for the signed-in account, so only that account on this
computer can read it, and it is kept under about 150 MB.

**What the website gets.** These tools make no network requests. The page
gets, inside the window, only what it draws: the first 120 characters of a
copied text, small thumbnails, and file names, sizes and dates. Full clipboard
contents, file contents, folders and paths stay in the app; the page names
items by opaque ids, and the app accepts no path from it. Keep it that way on
the page's side: none of what it gets should go into a request to the site.

For tests, environment variables point the tools elsewhere:
`DASHBOARD_SHELF_DIR` and `DASHBOARD_DOWNLOADS_DIR` replace the shelf and the
downloads, and
`DASHBOARD_GRAB_NO_OVERLAY` makes grab text wait for an image without opening
the overlay.

## What is set up

- Links that open a new tab, such as Open in Gmail, go to the default browser.
  `src-tauri/src/lib.rs` does this. For it to work the window has
  `"create": false` in the config and is opened from that file, so leave that
  key as it is.
- The page gets window commands and the dock's commands, nothing else.
  `src-tauri/capabilities/default.json` lists them: drop the title bar, show,
  minimize, maximize, close, drag, and each tool command by name.
  `src-tauri/build.rs` declares the app's commands, so a command that is not
  granted there cannot run. Tauri counts the hosted site as the app's own
  page, so anything added there is handed to that site; keep it to what the
  window needs. The sounds and the back key reach the page through scripts the
  window runs on load, not through commands.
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
  installer (about 8 MB, most of it the sounds).
- The window opens frosted, without the old bug where a transparent window
  stayed solid until resized.
- The three sounds reach the page and decode in the window's WebView2 to their
  full length. Brown noise starts with nothing pressed, the keys switch between
  them, and a reload keeps the choice. The step across each loop's join is no
  bigger than any other step. Loading the page takes no longer than it did.
- The window stays see-through: over four colored blocks it shows the same
  colors in use, with another window in use, and opened behind another window.
  The version before went flat grey in the last two.
- Opening with the computer: started with the two flags, the window fills the
  screen that holds the point, and the main screen when that one is not there.
  A second start brings up the window already open, minimized or not, and
  closes itself. Opened with no network, the board loads by itself a few
  seconds after the connection is back.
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
- Drag and drop inside the page, and dragging a screenshot out to other
  programs.
- The window size on the laptop screen. `"preventOverflow": true` should
  shrink the window to fit.
