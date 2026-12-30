"use client";

// The dock, at the left of the deck. It belongs to the desktop app: in a browser
// it stays empty and out of the way.
//
//   Screenshots  the last three pictures copied. Drag one out and it is a file,
//                press it to copy it again, right-click it to pin or remove it
//   Shelf        everything kept at hand, in one tray: the screenshots, files,
//                and the last things copied
//   Grab text    copies the words in a piece of the screen
//
// The tray drops straight down from the dock and is as wide as it is. The key
// again, a press anywhere else, or Escape closes it. A file dragged in from
// another window opens it by itself, as a place to drop it. Every call to the
// app goes through island.ts.
//
// The sound, the key clicks and the colour have one key at the end of the foot
// (FootKey), whose tray stands on the foot.
//
// The deck is the window's title bar (data-tauri-drag-region="deep"), and
// Tauri's drag script leaves buttons alone, so a press here never moves the
// window. A tray is drawn in document.body, outside the deck.

import "../dock.css";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { hasFiles, shelfFileBack, shelfFileOut, useFileDrag } from "./filedrag";
import { errorText, useClipList, useIsland, useIslandRev, useShelfList } from "./island";
import type { ClipItem, Island, IslandRev, ShelfItem } from "./island";
import { Icon, useDismiss } from "./kit";
import { useSound } from "./sound";
import type { SoundDesk } from "./sound";

const COPIED_MS = 1100; // a row reads "Copied" this long
const GRAB_MS = 2600; // what Grab text found, on its key
const FRESH_MS = 5000; // what was just copied stays lit this long
const NOTE_MS = 5000; // something that went wrong
const ASK_MS = 6000; // Clear waits this long for the second press
const GRAB_WAIT_MS = 65_000; // the app gives a grab 60 s
const OWN_MS = 60_000; // a shelf file let go over the shelf within this is the one just dragged off it
const MAX_FILE = 500 * 1024 * 1024; // the app takes nothing bigger onto the shelf

const IN_BAR = 3; // screenshots on the dock itself
const SHOTS = 5; // in the tray, before "more"
const ROWS = 6; // copied text in the tray, before "more"

type Say = (text: string) => void;

// ---- Small helpers ------------------------------------------------------------

const clipLabel = (c: ClipItem) => (c.preview.trim() || (c.kind === "files" ? "Files" : "Text"));
const isShot = (c: ClipItem) => c.kind === "image";
// "Screenshot 2026-12-29 at 3.57.04 PM.png"
const shotName = (c: ClipItem) => {
  const d = new Date(c.at), two = (n: number) => String(n).padStart(2, "0");
  return `Screenshot ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${d.getHours() % 12 || 12}.${two(d.getMinutes())}.${two(d.getSeconds())} ${d.getHours() < 12 ? "AM" : "PM"}.png`;
};
const shotLabel = (c: ClipItem) => `Screenshot from ${new Date(c.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 39).trimEnd()}\u2026` : s);
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  return min < 1440 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`;
}

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** a value that goes back to null after ms; setting it again starts the wait over */
function useFlash<T>(ms: number): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const set = useCallback((next: T | null) => {
    clearTimeout(timer.current);
    setValue(next);
    if (next !== null) timer.current = setTimeout(() => setValue(null), ms);
  }, [ms]);
  return [value, set];
}

/** the time, now and then, for the "9m" beside each item */
function useTick(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// The dock's own marks, drawn in the board's 24 box with a lighter stroke,
// because they stand at twice the size of its other icons.
const MARKS = {
  grab: "M3.5 8V3.5H8M16 3.5h4.5V8M20.5 16v4.5H16M8 20.5H3.5V16M8 8.5h8M12 8.5V16",
  shelf: "M3.5 13.5L6.5 4.5h11l3 9v6h-17zM3.5 13.5H9l1 2.5h4l1-2.5h5.5",
  pin: "M8 3.5h8M9.5 3.5v7L6 14.5h12l-3.5-4v-7M12 14.5V21",
};
const Mark = ({ name, size = 30 }: { name: keyof typeof MARKS; size?: number }) => (
  <svg className="mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false"><path d={MARKS[name]} /></svg>
);
// Dragging out: a press and about 4px of travel with the button still down hands
// the thing to the app, which starts a real Windows drag of it as a file.
function useLift<T>(ready: boolean, start: (it: T) => void) {
  const press = useRef<{ it: T; x: number; y: number } | null>(null);
  const went = useRef(false); // the press became a drag, so it is no click
  return {
    went,
    of: (it: T) => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        went.current = false;
        if (e.button !== 0) return;
        press.current = { it, x: e.clientX, y: e.clientY };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the press still counts */ }
      },
      onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
        const p = press.current;
        if (!p || !ready) return;
        if (!(e.buttons & 1)) { press.current = null; return; }
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
        press.current = null;
        went.current = true;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
        start(p.it);
      },
      onPointerUp: () => { press.current = null; },
      onPointerCancel: () => { press.current = null; },
    }),
  };
}

// ---- What each of the app's keys works ------------------------------------------

function useCopied(island: Island | null, num: number | undefined, say: Say, fail: Say) {
  const { items, error, edit, refresh } = useClipList(island, num);
  const [copied, flashCopied] = useFlash<string>(COPIED_MS);
  // Copying one again moves it to the top, so the list on screen holds still
  // for as long as the row says "Copied".
  const [held, setHeld] = useState<ClipItem[] | null>(null);
  useEffect(() => { if (copied === null) setHeld(null); }, [copied]);
  const picked = useRef({ id: "", until: 0 });
  const [taken, setTaken] = useState(0); // counts up as things are taken; 0 is nothing yet

  // Something was copied, here or in any other window: it lights up. Not for
  // what he has just taken from the list, nor for old news on opening.
  const [fresh, light] = useFlash<ClipItem>(FRESH_MS);
  const newest = useRef<number | null>(null);
  useEffect(() => {
    if (!items) return;
    const top = items.reduce<ClipItem | null>((a, c) => (a && a.at >= c.at ? a : c), null);
    const before = newest.current, now = Date.now();
    newest.current = Math.max(before ?? 0, top?.at ?? 0);
    if (!top || before === null || top.at <= before || now - top.at > FRESH_MS) return;
    if (top.id === picked.current.id && now < picked.current.until) return;
    light(top);
  }, [items, light]);

  const pick = (c: ClipItem) => {
    if (!island) return;
    setHeld((h) => h ?? items);
    picked.current = { id: c.id, until: Date.now() + 4000 };
    island.clipCopy(c.id).then(
      () => {
        flashCopied(c.id);
        say("Copied");
        setTaken((n) => n + 1);
        refresh(); // it is the newest now
      },
      (e) => { setHeld(null); fail(errorText(e)); },
    );
  };
  const change = (how: (list: ClipItem[]) => ClipItem[], sent: Promise<void>, said?: string) => {
    setTaken(0); // he is tidying the list, not done with it
    edit(how);
    setHeld((h) => (h ? how(h) : h));
    sent.then(() => { refresh(); if (said) say(said); }, (e) => { refresh(); fail(errorText(e)); });
  };
  const lift = useLift<ClipItem>(!!island, (c) => {
    shelfFileOut();
    island?.clipDrag(c.id, shotName(c)).catch((e) => { shelfFileBack(); fail(errorText(e)); });
  });
  const list = held ?? items;
  return {
    shots: list?.filter(isShot) ?? [], rows: list?.filter((c) => !isShot(c)) ?? [], loaded: list !== null,
    error, copied, fresh, taken, pick, lift,
    /** the tray has closed */
    reset: useCallback(() => { setTaken(0); flashCopied(null); }, [flashCopied]),
    pin: (c: ClipItem) => { if (island) change((l) => l.map((x) => (x.id === c.id ? { ...x, pinned: !c.pinned } : x)), island.clipPin(c.id, !c.pinned)); },
    remove: (c: ClipItem) => { if (island) change((l) => l.filter((x) => x.id !== c.id), island.clipRemove(c.id)); },
    /** these, less the pinned ones */
    clear: (these: ClipItem[]) => {
      const go = new Set(these.filter((x) => !x.pinned).map((x) => x.id));
      if (island) change((l) => l.filter((x) => !go.has(x.id)), Promise.all(Array.from(go, (id) => island.clipRemove(id))).then(() => undefined), "Cleared");
    },
  };
}

// The app lays its own picture of the screen over everything and he drags a box
// on it. What it read comes back in island_rev().grab, under a new number.
function useGrab(island: Island | null, rev: IslandRev | null, say: Say, fail: Say) {
  const [said, flash] = useFlash<string>(GRAB_MS);
  const [waiting, setWaiting] = useState(false);
  const seen = useRef<number | null>(); // the one there when the page opens is old news
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setWaiting(false), GRAB_WAIT_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  useEffect(() => {
    if (!rev) return;
    const g = rev.grab, before = seen.current;
    seen.current = g ? g.seq : null;
    if (before === undefined || !g || g.seq === before) return;
    setWaiting(false);
    if (g.ok) {
      const text = typeof g.lines === "number" ? count(g.lines, "line") : "Copied";
      flash(text);
      say(text === "Copied" ? text : `Copied ${text}`);
    } else if (g.reason === "no-text") { flash("No text"); say("No text in that"); }
    else if (g.reason !== "cancelled") fail("Couldn\u2019t read that. Try again.");
  }, [rev, flash, say, fail]);
  const run = () => {
    if (!island) return;
    setWaiting(true);
    island.grabText().catch((e) => { setWaiting(false); fail(errorText(e)); });
  };
  return { said, waiting, run };
}

function useShelf(island: Island | null, num: number | undefined, fail: Say, show: () => void) {
  const { items, error, edit, refresh } = useShelfList(island, num);
  const [saving, setSaving] = useState(0);
  const out = useRef<{ name: string; size: number; at: number } | null>(null); // the last of its own files dragged out

  const save = async (files: File[], folders: number) => {
    if (!island) return;
    let problem = folders ? "Only files go on the shelf, not folders." : "";
    setSaving((n) => n + files.length);
    for (const f of files) {
      try {
        if (f.size > MAX_FILE) throw `${f.name} is over 500 MB, too big for the shelf.`;
        await island.shelfSave(new Uint8Array(await f.arrayBuffer()), f.name);
      } catch (e) {
        problem ||= e instanceof DOMException ? `Couldn\u2019t read ${f.name}.` : errorText(e);
      } finally {
        setSaving((n) => n - 1);
      }
    }
    if (files.length) refresh();
    if (problem) fail(problem);
  };

  const drop = {
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      // read now: the browser empties the drop once this handler returns
      const files: File[] = [];
      let folders = 0;
      for (const it of Array.from(e.dataTransfer.items)) {
        if (it.kind !== "file") continue;
        if (it.webkitGetAsEntry?.()?.isDirectory) { folders += 1; continue; }
        const f = it.getAsFile();
        if (f) files.push(f);
      }
      // one of its own files, let go over the shelf again, is there already
      const own = out.current && performance.now() - out.current.at < OWN_MS ? out.current : null;
      show(); // so he sees it land
      void save(files.filter((f) => !(own && f.name === own.name && f.size === own.size)), folders);
    },
  };

  const lift = useLift<ShelfItem>(!!island, (file) => {
    out.current = file.source === "shelf" ? { name: file.name, size: file.size, at: performance.now() } : null;
    shelfFileOut();
    island?.shelfDrag(file.id).catch((err) => { shelfFileBack(); fail(errorText(err)); });
  });

  const list = items ?? [];
  return {
    files: list.filter((f) => f.source === "shelf"), downloads: list.filter((f) => f.source === "downloads"),
    loaded: items !== null, error, saving, drop, lift: lift.of,
    open: (f: ShelfItem) => { island?.shelfOpen(f.id).catch((e) => fail(errorText(e))); },
    folder: (f: ShelfItem) => { island?.shelfShow(f.id).catch((e) => fail(errorText(e))); },
    remove: (f: ShelfItem) => {
      if (!island) return;
      edit((l) => l.filter((x) => x.id !== f.id));
      island.shelfRemove(f.id).then(refresh, (e) => { refresh(); fail(errorText(e)); });
    },
  };
}

// ---- The dock ---------------------------------------------------------------------

export const Dock = memo(function Dock() {
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null); // over a screenshot
  const close = useCallback(() => { key.current?.focus({ preventScroll: true }); setOpen(false); }, []);
  const show = useCallback(() => setOpen(true), []);

  const [spoken, say] = useState(""); // what a press did, for a screen reader
  const [problem, fail] = useFlash<string>(NOTE_MS); // what went wrong, for everyone

  const island = useIsland();
  const rev = useIslandRev(island);
  const copied = useCopied(island, rev?.clip, say, fail);
  const { reset } = copied;
  useEffect(() => { if (!open) reset(); }, [open, reset]);
  const grab = useGrab(island, rev, say, fail);
  const shelf = useShelf(island, rev?.shelf, fail, show);

  const dropping = useFileDrag() === "outside" && !!island;
  const shown = dropping || open;
  const shots = copied.shots.slice(0, IN_BAR);
  const over = menu && shots.find((c) => c.id === menu.id);
  const lit = copied.fresh && !isShot(copied.fresh);

  return (
    <div ref={box} className="dock" role="group" aria-label="Shelf" data-app={island ? "" : undefined} {...(island ? shelf.drop : undefined)}>
      {/* what is let go on the tray comes up to the dock too, as it is drawn inside it */}
      {island && (
        <>
          <div className="dock-shots">
            {shots.map((c) => (
              <Shot key={c.id} of={copied} c={c} menu={(x, y) => { setOpen(false); setMenu({ id: c.id, x, y }); }} />
            ))}
            {!shots.length && copied.loaded && <p className="dock-hint">Screenshots land here<kbd>Win Shift S</kbd></p>}
          </div>
          <button
            ref={key} type="button" className="dock-key" data-panel="shelf" data-fresh={lit || undefined} title="Your screenshots, files and copied text"
            aria-haspopup="dialog" aria-expanded={shown} onClick={() => setOpen((was) => !was)}
          ><Mark name="shelf" /><span>Shelf</span></button>
          <button
            type="button" className="dock-key" title="Drag a box on the screen to copy the words in it" data-on={grab.waiting || undefined}
            onClick={() => { setOpen(false); grab.run(); }}
          ><Mark name="grab" /><span>{grab.said ?? (grab.waiting ? "Drag a box" : "Grab text")}</span></button>
          <p className="vh" aria-live="polite">{spoken}</p>
        </>
      )}
      {problem && !shown && <p className="dock-note" role="status">{problem}</p>}
      {over && menu && <ShotMenu of={copied} c={over} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}

      {shown && (
        <Tray anchor={box} name={dropping ? undefined : "Shelf"} onClose={close} done={dropping ? 0 : copied.taken}>
          {dropping ? <p className="dock-target">Drop it here<br />to keep it handy</p> : (
            <div className="dock-body">
              <Shots of={copied} />
              <Files of={shelf} />
              <Copied of={copied} />
            </div>
          )}
          {problem && !dropping && <p className="dock-err" role="status">{problem}</p>}
        </Tray>
      )}
    </div>
  );
});

// The sound, the key clicks and the colour: set once in a while, so they stand at
// the end of the foot.
export const FootKey = memo(function FootKey({ theme, onTheme }: { theme: string; onTheme: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => { key.current?.focus({ preventScroll: true }); setOpen(false); }, []);
  const sound = useSound(); // here, not in its tray: it plays on when that is closed
  const word = sound.sounds.length ? "Sound and color" : "Color";
  return (
    <div ref={box} className="foot-tools">
      <button ref={key} type="button" className="foot-key" title={sound.sounds.length ? "Sound, key clicks and color" : "Key clicks and color"} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((was) => !was)}>{word}</button>
      {open && <Tray anchor={box} name={word} onClose={close} up><Tools sound={sound} theme={theme} onTheme={onTheme} /></Tray>}
    </div>
  );
});

// ---- The tray -----------------------------------------------------------------------
// Drawn in document.body, so nothing in the deck clips it. Its top edge is the
// deck's bottom line, or with `up` its bottom edge is the foot's top line.

function Tray({ anchor, name, onClose, done = 0, up, children }: {
  anchor: RefObject<HTMLElement>; onClose: () => void; children: ReactNode;
  name?: string; // none for a place to drop on: nothing in it to work or to close
  done?: number; // over 0 once he has what he came for, and counting up
  up?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const placed = place !== null;
  const still = !name;

  useLayoutEffect(() => {
    const measure = () => {
      const r = (up ? anchor.current?.closest("footer") : anchor.current)?.getBoundingClientRect();
      if (!r) return;
      const edge = Math.max(0, Math.round(up ? window.innerHeight - r.top : r.bottom + 1));
      // on the foot it is as wide as the column at the right, where there is one
      const side = up ? document.querySelector(".strip")?.getBoundingClientRect().width ?? 0 : r.width;
      const width = Math.min(up ? (side >= 320 && side <= 480 ? Math.round(side) : 368) : Math.max(Math.round(side), 416), window.innerWidth);
      const maxHeight = Math.max(200, window.innerHeight - edge - 16);
      const next: CSSProperties = up ? { bottom: edge, right: 0, width, maxHeight } : { top: edge, left: Math.max(0, r.left), width, maxHeight };
      setPlace((p) => (p && JSON.stringify(p) === JSON.stringify(next) ? p : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    if (anchor.current) watch.observe(anchor.current);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { watch.disconnect(); window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [anchor, up]);

  useDismiss(!still, box, onClose, anchor);

  // He has what he came for, so it gets out of the way: at once if he goes to
  // another window, else once the row has said so. Never from under the pointer,
  // though. His next press would land on whatever is beneath.
  useEffect(() => {
    if (!done) return;
    const el = box.current;
    const wait = setTimeout(() => { if (el?.matches(":hover")) el.addEventListener("pointerleave", onClose); else onClose(); }, COPIED_MS);
    window.addEventListener("blur", onClose);
    return () => { clearTimeout(wait); el?.removeEventListener("pointerleave", onClose); window.removeEventListener("blur", onClose); };
  }, [done, onClose]);

  // the focus moves in with it
  useEffect(() => {
    if (!placed || still) return;
    (box.current?.querySelector<HTMLElement>("[data-autofocus]") ?? box.current)?.focus({ preventScroll: true });
  }, [placed, still]);

  // Letters typed in here stay here: outside a text field the board would take
  // them as the start of a new row in the queue.
  useEffect(() => {
    const el = box.current;
    const keep = (e: KeyboardEvent) => { if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation(); };
    el?.addEventListener("keydown", keep);
    return () => el?.removeEventListener("keydown", keep);
  }, []);

  // Tab goes round the tray, and the up and down arrows go through its rows
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const at = document.activeElement as HTMLElement | null;
    const all = (what: string) => Array.from(box.current?.querySelectorAll<HTMLElement>(what) ?? []);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = all("[data-row]");
      if (!rows.length) return;
      e.preventDefault();
      const i = rows.findIndex((r) => r === at || !!r.parentElement?.contains(at));
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
    } else if (e.key === "Tab") {
      const keys = all("button:not(:disabled), input:not(:disabled), [tabindex='0']");
      const first = keys[0], last = keys[keys.length - 1];
      if (first && (e.shiftKey ? at === first || at === box.current : at === last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    }
  };

  return createPortal(
    <div
      ref={box} className={up ? "tray tray--up" : "tray"} tabIndex={-1} style={place ?? { visibility: "hidden" }}
      role={still ? undefined : "dialog"} aria-label={name}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  );
}

const Head = ({ title, children }: { title: string; children?: ReactNode }) => <header className="pane-head"><h2>{title}</h2>{children}</header>;

// ---- Tools ---------------------------------------------------------------------------

function Tools({ sound: s, theme, onTheme }: { sound: SoundDesk; theme: string; onTheme: () => void }) {
  return (
    <>
      {s.sounds.length > 0 && (
        <>
          <Head title="Sound" />
          <div className="dock-bank" role="group" aria-label="Background sound">
            {s.sounds.map((x, i) => (
              <button
                key={x.id} type="button" aria-pressed={x.id === s.sound} data-autofocus={(s.sound ? x.id === s.sound : i === 0) || undefined}
                title={x.id === s.sound ? `Turn ${x.what} off` : `Play ${x.what}`} onClick={() => s.press(x)}
              >{x.name}</button>
            ))}
          </div>
          <div className="dock-vol">
            <label htmlFor="sound-volume">Volume</label>
            <input
              id="sound-volume" type="range" className="fader" min={0} max={100} value={s.level} disabled={!s.sound}
              title={s.sound ? `Volume of ${s.dial.what}` : "Nothing is on"}
              style={{ "--at": s.level / 100 } as CSSProperties} onChange={(e) => s.turn(Number(e.target.value))}
            />
          </div>
        </>
      )}
      <div className="dock-last">
        <button type="button" data-autofocus={!s.sounds.length || undefined} title="A soft click under every key" onClick={s.toggleClicks}>Key clicks <span>{s.clicks ? "on" : "off"}</span></button>
        <button type="button" title="Change the color" onClick={onTheme}>Color <span>{theme}</span></button>
      </div>
    </>
  );
}

// ---- The shelf --------------------------------------------------------------------------

type Clips = ReturnType<typeof useCopied>;

/** Clear asks once, then clears what is not pinned */
function Clear({ of: c, these, what }: { of: Clips; these: ClipItem[]; what: string }) {
  const [asked, ask] = useFlash<true>(ASK_MS);
  const loose = these.filter((x) => !x.pinned).length;
  if (!loose) return null;
  return (
    <button
      type="button" className="dock-word" title="Pinned ones stay" aria-label={asked ? `Clear ${loose} from ${what}?` : `Clear ${what}`}
      onClick={() => { if (!asked) return ask(true); ask(null); c.clear(these); }}
    >{asked ? `Clear ${loose}?` : "Clear"}</button>
  );
}

const More = ({ n, onClick }: { n: number; onClick: () => void }) => (n > 0 ? <button type="button" className="dock-more" onClick={onClick}>{n} more</button> : null);

/** One screenshot: drag it out as a file, or press it to copy it again. */
function Shot({ of: c, c: x, menu, first }: { of: Clips; c: ClipItem; menu?: (x: number, y: number) => void; first?: boolean }) {
  const label = shotLabel(x), done = c.copied === x.id;
  return (
    <button
      type="button" className="shot" data-copied={done || undefined} data-fresh={c.fresh?.id === x.id || undefined} data-autofocus={first || undefined}
      aria-label={`${label}. Press to copy it again`} aria-haspopup={menu ? "menu" : undefined}
      title={x.full === false ? `${label}\nOnly this small picture is still kept` : `${label}\nDrag it out as a file, or click to copy it again`}
      {...c.lift.of(x)}
      onClick={() => { if (!c.lift.went.current) c.pick(x); }}
      onKeyDown={(e) => { if (e.key === "Delete") { e.preventDefault(); c.remove(x); } }}
      onContextMenu={menu && ((e) => {
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        const r = e.currentTarget.getBoundingClientRect(); // a menu key gives no place of its own
        menu(e.clientX || r.left + 8, e.clientY || r.bottom - 8);
      })}
    >
      {x.thumb && <img src={x.thumb} alt="" draggable={false} />}
      {done && <span className="said">Copied</span>}
    </button>
  );
}

function ShotMenu({ of: c, c: x, x: left, y: top, onClose }: { of: Clips; c: ClipItem; x: number; y: number; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(true, box, onClose);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null; // the picture: the focus goes back to it
    box.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => { if (!document.activeElement || document.activeElement === document.body) from?.focus({ preventScroll: true }); };
  }, []);
  const act = (what: () => void) => () => { what(); onClose(); };
  return createPortal(
    <div
      ref={box} className="shot-menu" role="menu" aria-label={shotLabel(x)} style={{ left, top }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const all = Array.from(box.current?.querySelectorAll("button") ?? []), i = all.findIndex((b) => b === document.activeElement);
        all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      <button type="button" role="menuitem" onClick={act(() => c.pick(x))}>Copy</button>
      <button type="button" role="menuitem" onClick={act(() => c.pin(x))}>{x.pinned ? "Unpin" : "Pin"}</button>
      <button type="button" role="menuitem" onClick={act(() => c.remove(x))}>Remove</button>
    </div>,
    document.body,
  );
}

function Shots({ of: c }: { of: Clips }) {
  const [all, setAll] = useState(false);
  const list = all ? c.shots : c.shots.slice(0, SHOTS);
  return (
    <section>
      <Head title="Screenshots"><Clear of={c} these={c.shots} what="screenshots" /></Head>
      {list.length ? (
        <ul className="shots">
          {list.map((x, i) => (
            <li key={x.id} className="shot-item">
              <Shot of={c} c={x} first={i === 0} />
              <span className="acts">
                <button type="button" className="icon-btn icon-btn--bare" aria-pressed={x.pinned} aria-label={`${x.pinned ? "Unpin" : "Pin"} ${shotLabel(x)}`} title={x.pinned ? "Unpin" : "Pin it, so it stays"} onClick={() => c.pin(x)}><Mark name="pin" size={17} /></button>
                <button type="button" className="icon-btn icon-btn--bare" aria-label={`Remove ${shotLabel(x)}`} title="Remove" onClick={() => c.remove(x)}><Icon name="close" size={12} /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="dock-empty">{c.loaded ? "None yet. Take one with Win Shift S." : c.error ?? ""}</p>}
      <More n={c.shots.length - list.length} onClick={() => setAll(true)} />
    </section>
  );
}

function Copied({ of: c }: { of: Clips }) {
  const now = useTick(30_000);
  const [all, setAll] = useState(false);
  const list = all ? c.rows : c.rows.slice(0, ROWS);
  return (
    <section>
      <Head title="Copied"><Clear of={c} these={c.rows} what="copied text" /></Head>
      {list.length ? (
        <ul>
          {list.map((x) => {
            const label = clipLabel(x), done = c.copied === x.id;
            return (
              <li key={x.id} className="dock-row" data-copied={done || undefined}>
                <button type="button" className="main" data-row title={x.preview} aria-label={`Copy ${short(label)}`} onClick={() => c.pick(x)}>
                  <span className="t">{label}</span>
                  <span className="m">{done ? "Copied" : <>{x.pinned && <Mark name="pin" size={15} />}{ago(x.at, now)}</>}</span>
                </button>
                <span className="acts">
                  <button type="button" className="icon-btn icon-btn--bare" aria-pressed={x.pinned} aria-label={`${x.pinned ? "Unpin" : "Pin"} ${short(label)}`} title={x.pinned ? "Unpin" : "Pin it, so it stays"} onClick={() => c.pin(x)}><Mark name="pin" size={17} /></button>
                  <button type="button" className="icon-btn icon-btn--bare" aria-label={`Remove ${short(label)}`} title="Remove" onClick={() => c.remove(x)}><Icon name="close" size={12} /></button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="dock-empty">{c.loaded ? "Nothing copied yet." : c.error ?? ""}</p>}
      <More n={c.rows.length - list.length} onClick={() => setAll(true)} />
    </section>
  );
}

function Files({ of: s }: { of: ReturnType<typeof useShelf> }) {
  const row = (f: ShelfItem) => (
    <li key={f.id} className="dock-row dock-file">
      <div
        className="main" role="button" tabIndex={0} data-row
        aria-label={`Open ${f.name}`} title={`${f.name}\nDrag it out, or double-click to open`} {...s.lift(f)}
        onDoubleClick={() => s.open(f)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); s.open(f); } }}
      >
        <span className="t">{f.name}</span>
        <span className="m">{f.thumb && <img src={f.thumb} alt="" draggable={false} />}{fileSize(f.size)}</span>
      </div>
      <span className="acts">
        <button type="button" className="icon-btn icon-btn--bare" aria-label={`Open ${f.name}`} title="Open" onClick={() => s.open(f)}><Icon name="out" size={14} /></button>
        {f.source === "shelf" && <button type="button" className="icon-btn icon-btn--bare" aria-label={`Take ${f.name} off the shelf`} title="Move it to the Recycle Bin" onClick={() => s.remove(f)}><Icon name="close" size={12} /></button>}
      </span>
    </li>
  );
  const folder = (f: ShelfItem | undefined, what: string) => f && <button type="button" className="dock-word" aria-label={`Open the ${what} folder`} onClick={() => s.folder(f)}>Folder</button>;
  return (
    <section>
      <Head title="Files">{folder(s.files[0], "shelf")}</Head>
        {s.files.length > 0 && <ul>{s.files.map(row)}</ul>}
        <p className="dock-zone">{s.saving ? `Saving ${count(s.saving, "file")}` : s.loaded ? "Drop files here" : s.error ?? ""}</p>
        {s.downloads.length > 0 && (
          <>
            <div className="dock-sub"><h3>Latest downloads</h3>{folder(s.downloads[0], "downloads")}</div>
            <ul>{s.downloads.map(row)}</ul>
          </>
        )}
    </section>
  );
}
