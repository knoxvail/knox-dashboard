"use client";

// The desktop app's tools on the right of the deck, in one row: the three
// newest things copied (and the whole history behind All), Clean, Grab text,
// the shelf, and Open. Every native call goes through island.ts. In a browser
// tab, or in an app from before these tools, nothing renders.
//
// The deck is the window's title bar (data-tauri-drag-region="deep"), so a
// press on it moves the window. Tauri's drag script leaves buttons alone, and
// each box here carries data-tauri-drag-region="false", so a press between
// two items never moves the window and a double click there never maximizes
// it. The space between the boxes still moves it. The panels and the Open menu
// are drawn in document.body, just below the deck, outside the drag region.

import "../island.css";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./kit";
import { errorText, useClipList, useIsland, useIslandRev, useShelfList } from "./island";
import type { ClipItem, Island, LaunchItem, ShelfItem } from "./island";

// Where the row folds, by its width in px. Under FOLD_PREVIEWS the boxes go
// and the All key says Copied; under FOLD_KEYS the keys get smaller and Clean
// and Grab text move into the Copied panel, so nothing is out of reach.
const FOLD_PREVIEWS = 520;
const FOLD_KEYS = 340;
const COPIED_MS = 1200; // a box reads "Copied" this long
const SAID_MS = 1800; // Clean's answer
const GRAB_SAID_MS = 2600; // what the grab found
const NOTE_MS = 5000; // an error near its tool
const MAX_FILE = 500 * 1024 * 1024; // the app takes nothing bigger onto the shelf

type Panel = "clips" | "shelf" | "open";

// ---- Small helpers ------------------------------------------------------------

const clipLabel = (c: ClipItem) => (c.kind === "image" ? "Picture" : c.preview.trim() || (c.kind === "files" ? "Files" : "Text"));
const clip40 = (s: string) => (s.length > 40 ? `${s.slice(0, 39).trimEnd()}\u2026` : s);

function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hr`;
  const days = Math.floor(hr / 24);
  return days === 1 ? "Yesterday" : `${days} days`;
}

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const extOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? "file";

/** a value that goes back to null after ms; setting it again starts the wait over */
function useFlash<T>(ms: number): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const set = useCallback((next: T | null) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setValue(next);
    if (next !== null) timer.current = setTimeout(() => setValue(null), ms);
  }, [ms]);
  return [value, set];
}

/** the clock, a tick at a time, for the "6 min" beside each item */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// ---- Dragging a file out --------------------------------------------------------
// A press and about 4px of travel with the button still held hands the file to
// the app, which starts a real Windows drag of it. The shelf remembers which of
// its own files is out, so that one landing back on the shelf is not saved twice.

type Out = { name: string; size: number } | null;

function useDragOut(island: Island, out: { current: Out }, onError: (text: string) => void) {
  const press = useRef<{ file: ShelfItem; x: number; y: number; pointer: number } | null>(null);
  const fail = useRef(onError);
  fail.current = onError;
  return useCallback((file: ShelfItem) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      press.current = { file, x: e.clientX, y: e.clientY, pointer: e.pointerId };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the press still counts */ }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p || p.pointer !== e.pointerId) return;
      if ((e.buttons & 1) === 0) { press.current = null; return; }
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
      press.current = null;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
      out.current = p.file.source === "shelf" ? { name: p.file.name, size: p.file.size } : null;
      island.shelfDrag(p.file.id).catch((err) => {
        out.current = null;
        fail.current(errorText(err));
      });
    },
    onPointerUp: () => { press.current = null; },
    onPointerCancel: () => { press.current = null; },
  }), [island, out]);
}

type Bind = ReturnType<typeof useDragOut>;

// ---- The row ----------------------------------------------------------------------

export function IslandTools() {
  const island = useIsland();
  return island ? <Strip island={island} /> : null;
}

function Strip({ island }: { island: Island }) {
  const rev = useIslandRev(island);
  const clips = useClipList(island, rev?.clip);
  const shelf = useShelfList(island, rev?.shelf);
  const { edit: editClipList, refresh: refreshClips } = clips;
  const { edit: editShelfList, refresh: refreshShelf } = shelf;

  const [panel, setPanel] = useState<Panel | null>(null);
  const panelNow = useRef(panel);
  panelNow.current = panel;
  const allKey = useRef<HTMLButtonElement>(null);
  const shelfKey = useRef<HTMLButtonElement>(null);
  const openKey = useRef<HTMLButtonElement>(null);
  const clipBox = useRef<HTMLDivElement>(null);
  const shelfBox = useRef<HTMLDivElement>(null);
  const openBox = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // how much of the row fits the slot the deck gives it
  const row = useRef<HTMLDivElement>(null);
  const [fold, setFold] = useState(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      setFold(w < FOLD_KEYS ? 2 : w < FOLD_PREVIEWS ? 1 : 0);
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(el);
    window.addEventListener("resize", measure);
    return () => { watch?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));
  const close = useCallback((back: boolean) => {
    const was = panelNow.current;
    setPanel(null);
    if (back && was) (was === "clips" ? allKey : was === "shelf" ? shelfKey : openKey).current?.focus();
  }, []);

  // A short message under the tool it is about, for a call that failed.
  const [notes, setNotes] = useState<Partial<Record<Panel, string>>>({});
  const noteTimers = useRef<Partial<Record<Panel, ReturnType<typeof setTimeout>>>>({});
  const say = useCallback((where: Panel, text: string) => {
    setNotes((n) => ({ ...n, [where]: text }));
    const t = noteTimers.current[where];
    if (t) clearTimeout(t);
    noteTimers.current[where] = setTimeout(() => setNotes((n) => ({ ...n, [where]: undefined })), NOTE_MS);
  }, []);
  useEffect(() => {
    const timers = noteTimers.current;
    return () => Object.values(timers).forEach((t) => t && clearTimeout(t));
  }, []);

  // The same kind of message inside an open panel, about one of its rows.
  const [panelError, setPanelError] = useFlash<string>(NOTE_MS);
  useEffect(() => { setPanelError(null); }, [panel, setPanelError]);

  // read out by screen readers: what the last press did
  const [spoken, setSpoken] = useState("");

  // ---- Copied ----
  // A box that was pressed reads "Copied" for a moment. Copying moves the item
  // to the top, so the order on the page holds still until then.
  const [copied, flashCopied] = useFlash<string>(COPIED_MS);
  const [held, setHeld] = useState<ClipItem[] | null>(null);
  useEffect(() => { if (copied === null) setHeld(null); }, [copied]);
  const clipItems = held ?? clips.items;

  const copy = useCallback((item: ClipItem, onError: (text: string) => void) => {
    setHeld((h) => h ?? clips.items);
    island.clipCopy(item.id).then(
      () => { flashCopied(item.id); setSpoken("Copied"); },
      (e) => { setHeld(null); onError(errorText(e)); },
    );
  }, [island, clips.items, flashCopied]);

  const editClips = useCallback((change: (items: ClipItem[]) => ClipItem[]) => {
    editClipList(change);
    setHeld((h) => (h ? change(h) : h));
  }, [editClipList]);

  const pin = useCallback((item: ClipItem, pinned: boolean) => {
    editClips((list) => list.map((c) => (c.id === item.id ? { ...c, pinned } : c)));
    island.clipPin(item.id, pinned).then(refreshClips, (e) => { refreshClips(); setPanelError(errorText(e)); });
  }, [island, editClips, refreshClips, setPanelError]);

  const removeClip = useCallback((item: ClipItem) => {
    editClips((list) => list.filter((c) => c.id !== item.id));
    island.clipRemove(item.id).then(refreshClips, (e) => { refreshClips(); setPanelError(errorText(e)); });
  }, [island, editClips, refreshClips, setPanelError]);

  const clearClips = useCallback(() => {
    editClips((list) => list.filter((c) => c.pinned));
    island.clipClear().then(
      () => { refreshClips(); setSpoken("Cleared"); },
      (e) => { refreshClips(); setPanelError(errorText(e)); },
    );
  }, [island, editClips, refreshClips, setPanelError]);

  // ---- Clean ----
  const [cleanSaid, flashClean] = useFlash<string>(SAID_MS);
  const [cleaning, setCleaning] = useState(false);
  const clean = () => {
    if (cleaning) return;
    setCleaning(true);
    island.clipClean().then(
      (r) => {
        const text = r && r.ok ? "Cleaned" : "Nothing to clean";
        flashClean(text);
        setSpoken(text);
        if (r && r.ok) refreshClips();
      },
      (e) => say("clips", errorText(e)),
    ).finally(() => setCleaning(false));
  };

  // ---- Grab text ----
  // The app opens the snip; what it read comes back in island_rev().grab
  // with a new seq. The seq there when the page loads is old news.
  const [grabSaid, flashGrab] = useFlash<string>(GRAB_SAID_MS);
  const [grabbing, setGrabbing] = useState(false);
  const grabSeen = useRef<{ first: boolean; seq: number | null }>({ first: true, seq: null });
  const grab = () => {
    setGrabbing(true);
    island.grabText().catch((e) => { setGrabbing(false); say("clips", errorText(e)); });
  };
  useEffect(() => {
    if (!grabbing) return;
    const t = setTimeout(() => setGrabbing(false), 65_000); // the app gives a snip 60 s
    return () => clearTimeout(t);
  }, [grabbing]);
  useEffect(() => {
    if (!rev) return;
    const g = rev.grab;
    const seq = g ? g.seq : null;
    if (grabSeen.current.first) { grabSeen.current = { first: false, seq }; return; }
    if (seq === null || seq === grabSeen.current.seq) return;
    grabSeen.current.seq = seq;
    setGrabbing(false);
    if (!g || (!g.ok && g.reason === "cancelled")) return;
    const text = g.ok
      ? typeof g.lines === "number" ? `Copied ${g.lines} ${g.lines === 1 ? "line" : "lines"}` : "Copied"
      : g.reason === "no-text" ? "No text found" : "Couldn\u2019t read that";
    flashGrab(text);
    setSpoken(text);
  }, [rev, flashGrab]);

  // ---- Shelf ----
  const out = useRef<Out>(null);
  const bindChip = useDragOut(island, out, (text) => say("shelf", text));
  const bindRow = useDragOut(island, out, (text) => setPanelError(text));
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const [saving, setSaving] = useState(0);

  const saveFiles = async (files: File[], folders: number) => {
    const own = out.current;
    out.current = null;
    // the shelf's own file, dragged out and let go over the shelf again
    const take = files.filter((f) => !(own && f.name === own.name && f.size === own.size));
    let problem: string | null = folders ? "Only files go on the shelf, not folders." : null;
    if (take.length) setSaving((n) => n + take.length);
    for (const f of take) {
      try {
        if (f.size > MAX_FILE) throw `${f.name} is over 500 MB, too big for the shelf.`;
        const buf = await f.arrayBuffer();
        await island.shelfSave(new Uint8Array(buf), f.name);
      } catch (e) {
        problem ??= e instanceof DOMException ? `Couldn\u2019t read ${f.name}.` : errorText(e);
      } finally {
        setSaving((n) => Math.max(0, n - 1));
      }
    }
    if (take.length) refreshShelf();
    if (problem) say("shelf", problem);
  };

  const hasFiles = (dt: DataTransfer | null) => !!dt && Array.from(dt.types || []).includes("Files");
  const dropProps = {
    onDragEnter: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      depth.current = 0;
      setOver(false);
      // read now: the browser empties the drop once this handler returns
      const files: File[] = [];
      let folders = 0;
      const items = Array.from(e.dataTransfer.items || []);
      for (const it of items) {
        if (it.kind !== "file") continue;
        const entry = typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null;
        if (entry && entry.isDirectory) { folders += 1; continue; }
        const f = it.getAsFile();
        if (f) files.push(f);
      }
      if (!items.length) files.push(...Array.from(e.dataTransfer.files || []));
      void saveFiles(files, folders);
    },
  };

  const openFile = (f: ShelfItem, onError: (text: string) => void) => { island.shelfOpen(f.id).catch((e) => onError(errorText(e))); };
  const showFile = (f: ShelfItem) => { island.shelfShow(f.id).catch((e) => setPanelError(errorText(e))); };
  const removeFile = (f: ShelfItem) => {
    editShelfList((list) => list.filter((x) => x.id !== f.id));
    island.shelfRemove(f.id).then(refreshShelf, (e) => { refreshShelf(); setPanelError(errorText(e)); });
  };

  // ---- Open ----
  const launch = (item: LaunchItem) => {
    close(true);
    island.launch(item.id).catch((e) => say("open", errorText(e)));
  };

  const shown = (clipItems ?? []).slice(0, 3);
  const unpinned = (clipItems ?? []).filter((c) => !c.pinned).length;
  const shelfFiles = (shelf.items ?? []).filter((f) => f.source === "shelf");
  const downloads = (shelf.items ?? []).filter((f) => f.source === "downloads");
  const chips = shelfFiles.slice(0, 2);
  const count = shelfFiles.length;

  return (
    <div ref={row} className="isl" data-fold={fold || undefined}>
      <div ref={clipBox} className="isl-sec isl-clips" role="group" aria-label="Copied" data-tauri-drag-region="false">
        <ul className="isl-items" aria-label="Newest copied">
          {clipItems === null ? null : shown.length === 0 ? (
            <li className="isl-hint">Nothing copied yet</li>
          ) : (
            shown.map((c) => (
              <li key={c.id}>
                <ClipBox item={c} copied={copied === c.id} onCopy={() => copy(c, (text) => say("clips", text))} />
              </li>
            ))
          )}
        </ul>
        <button
          ref={allKey}
          type="button"
          className="isl-key"
          aria-haspopup="dialog"
          aria-expanded={panel === "clips"}
          aria-label="All copied items"
          title="Everything copied"
          onClick={() => toggle("clips")}
        >{fold ? "Copied" : "All"}</button>
        {fold < 2 ? (
          <>
            <button type="button" className="isl-key" aria-busy={cleaning || undefined} title="Fix the line breaks and spacing in the newest copied text" onClick={clean}>
              <Swap now={cleanSaid ?? "Clean"} keep={["Clean", "Cleaned"]} />
            </button>
            <button type="button" className="isl-key" data-on={grabbing || undefined} title="Snip part of the screen and copy the words in it" onClick={grab}>
              <Swap now={grabSaid ?? "Grab text"} keep={["Grab text"]} />
            </button>
          </>
        ) : null}
        {notes.clips ? <p className="isl-note" role="status">{notes.clips}</p> : null}
      </div>

      <div ref={shelfBox} className="isl-sec isl-shelf" role="group" aria-label="Shelf" data-tauri-drag-region="false" data-over={over || undefined} {...dropProps}>
        <button
          ref={shelfKey}
          type="button"
          className="isl-key"
          aria-haspopup="dialog"
          aria-expanded={panel === "shelf"}
          aria-label={`Shelf, ${count} ${count === 1 ? "file" : "files"}`}
          title="Files kept on the shelf, and the latest downloads"
          onClick={() => toggle("shelf")}
        >
          <span className="isl-pair">
            <span>Shelf</span>
            <span className="isl-fig">{shelf.items === null ? "" : count}</span>
          </span>
        </button>
        <ul className="isl-items" aria-label="Newest on the shelf">
          {saving ? (
            <li className="isl-hint">Saving</li>
          ) : shelf.items === null ? null : chips.length === 0 ? (
            <li className="isl-hint">Drop files here</li>
          ) : (
            chips.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  className="isl-item isl-chip"
                  draggable={false}
                  {...bindChip(f)}
                  onDoubleClick={() => openFile(f, (text) => say("shelf", text))}
                  // Enter or Space opens it too; a single click with the mouse does nothing
                  onClick={(e) => { if (e.detail === 0) openFile(f, (text) => say("shelf", text)); }}
                  aria-label={`Open ${f.name}`}
                  title={`${f.name}\nDouble-click to open, or drag it out`}
                >
                  <span className="t">{f.name}</span>
                </button>
              </li>
            ))
          )}
        </ul>
        {notes.shelf ? <p className="isl-note" role="status">{notes.shelf}</p> : null}
      </div>

      <div ref={openBox} className="isl-sec isl-open" data-tauri-drag-region="false">
        <button
          ref={openKey}
          type="button"
          className="isl-key"
          aria-haspopup="menu"
          aria-expanded={panel === "open"}
          aria-controls={panel === "open" ? menuId : undefined}
          title="Open an app or a place"
          onClick={() => toggle("open")}
        >Open</button>
        {notes.open ? <p className="isl-note" role="status">{notes.open}</p> : null}
      </div>

      {panel === "clips" ? (
        <ClipPanel
          items={clipItems}
          copied={copied}
          unpinned={unpinned}
          error={panelError}
          onCopy={(c) => copy(c, (text) => setPanelError(text))}
          onPin={pin}
          onRemove={removeClip}
          onClear={clearClips}
          // folded, Clean and Grab text live here; a grab closes the panel
          // first so it is not in the snip
          tools={fold === 2 ? (
            <>
              <button type="button" className="isl-act" aria-busy={cleaning || undefined} title="Fix the line breaks and spacing in the newest copied text" onClick={clean}>
                {cleanSaid ?? "Clean"}
              </button>
              <button type="button" className="isl-act" data-on={grabbing || undefined} title="Snip part of the screen and copy the words in it" onClick={() => { close(false); grab(); }}>
                {grabSaid ?? "Grab text"}
              </button>
            </>
          ) : null}
          anchor={clipBox}
          trigger={allKey}
          onClose={close}
        />
      ) : null}
      {panel === "shelf" ? (
        <ShelfPanel
          files={shelfFiles}
          downloads={downloads}
          loaded={shelf.items !== null}
          error={panelError}
          bind={bindRow}
          onOpen={(f) => openFile(f, (text) => setPanelError(text))}
          onShow={showFile}
          onRemove={removeFile}
          anchor={shelfBox}
          trigger={shelfKey}
          onClose={close}
        />
      ) : null}
      {panel === "open" ? <LaunchMenu id={menuId} island={island} anchor={openBox} trigger={openKey} onClose={close} onPick={launch} /> : null}
      <p className="vh" aria-live="polite">{spoken}</p>
    </div>
  );
}

// Every word a key can show, stacked in one cell so the key keeps the width
// of the longest of them and nothing beside it moves. An answer longer than
// those sits over the same cell, smaller, on two lines.
function Swap({ now, keep }: { now: string; keep: string[] }) {
  const inline = keep.includes(now);
  return (
    <span className="isl-swap">
      {keep.map((t) => (
        <span key={t} data-on={t === now || undefined} aria-hidden={t === now ? undefined : true}>{t}</span>
      ))}
      {inline ? null : <span className="isl-swap-long">{now}</span>}
    </span>
  );
}

function ClipBox({ item, copied, onCopy }: { item: ClipItem; copied: boolean; onCopy: () => void }) {
  const label = clipLabel(item);
  return (
    <button
      type="button"
      className="isl-item"
      data-kind={item.kind}
      data-copied={copied || undefined}
      aria-label={copied ? "Copied" : `Copy ${clip40(label)}`}
      title={item.kind === "image" ? "Picture" : item.preview}
      onClick={onCopy}
    >
      {copied ? (
        <span className="t">Copied</span>
      ) : item.kind === "image" && item.thumb ? (
        <img src={item.thumb} alt="" draggable={false} />
      ) : (
        <span className="t">{label}</span>
      )}
      {item.pinned && !copied ? <span className="isl-pin"><Icon name="top" size={10} /></span> : null}
    </button>
  );
}

// ---- What opens below the deck ------------------------------------------------
// Drawn in document.body, so nothing in the deck clips it and its own presses
// never move the window. Its top edge lies on the deck's bottom line and its
// right edge lines up with the tool that opened it. Esc closes it and gives
// the focus back to that tool; a press anywhere else just closes it.

function Overlay({ anchor, trigger, onClose, label, role, className, children }: {
  anchor: RefObject<HTMLElement>;
  trigger: RefObject<HTMLElement>;
  onClose: (back: boolean) => void;
  label?: string;
  role?: "dialog";
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;

  useLayoutEffect(() => {
    const el = box.current;
    const measure = () => {
      const a = anchor.current;
      if (!a || !el) return;
      const r = a.getBoundingClientRect();
      const deck = a.closest(".cc-deck");
      const top = Math.max(0, Math.round(deck ? deck.getBoundingClientRect().bottom - 1 : r.bottom + 4));
      const w = el.offsetWidth;
      const edge = 8;
      const left = Math.round(Math.max(edge, Math.min(r.right - w, window.innerWidth - w - edge)));
      const maxHeight = Math.max(160, Math.round(window.innerHeight - top - 16));
      setPlace((p) => (p && p.top === top && p.left === left && p.maxHeight === maxHeight ? p : { top, left, maxHeight }));
    };
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (watch && el) watch.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || box.current?.contains(t) || trigger.current?.contains(t)) return;
      closeNow.current(false);
    };
    // first in line, so the board's own Esc (which puts an open box back) never sees it
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeNow.current(true);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [trigger]);

  // Letters typed in here stay here: outside a text field the board would
  // take them as the start of a new queue row.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const keep = (e: KeyboardEvent) => {
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
    };
    el.addEventListener("keydown", keep);
    return () => el.removeEventListener("keydown", keep);
  }, []);

  // the focus moves in once it is in place
  const focused = useRef(false);
  useEffect(() => {
    if (!place || focused.current) return;
    focused.current = true;
    const el = box.current;
    if (!el) return;
    const first = el.querySelector<HTMLElement>("[data-autofocus]") ?? el.querySelector<HTMLElement>("button:not(:disabled), input");
    (first ?? el).focus({ preventScroll: true });
  }, [place]);

  // Tab goes round the panel rather than off the end of the page
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !box.current) return;
    const all = Array.from(box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, [tabindex='0']"));
    if (!all.length) return;
    const first = all[0];
    const last = all[all.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      ref={box}
      className={className ? `isl-panel ${className}` : "isl-panel"}
      role={role}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={place ? { top: place.top, left: place.left, maxHeight: place.maxHeight } : { top: 0, left: 0, visibility: "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

function PanelHead({ title, count, onClose }: { title: string; count?: number; onClose: () => void }) {
  return (
    <header className="pane-head">
      <h2>{title}</h2>
      <div className="side">
        {typeof count === "number" ? <span className="fig">{count}</span> : null}
        <button type="button" className="isl-icon" aria-label={`Close ${title}`} title="Close (Esc)" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  );
}

// ---- All: the whole history ---------------------------------------------------------

function ClipPanel({ items, copied, unpinned, error, onCopy, onPin, onRemove, onClear, tools, anchor, trigger, onClose }: {
  items: ClipItem[] | null;
  copied: string | null;
  unpinned: number;
  error: string | null;
  onCopy: (item: ClipItem) => void;
  onPin: (item: ClipItem, pinned: boolean) => void;
  onRemove: (item: ClipItem) => void;
  onClear: () => void;
  tools?: ReactNode;
  anchor: RefObject<HTMLElement>;
  trigger: RefObject<HTMLElement>;
  onClose: (back: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [armed, setArmed] = useState(false);
  const now = useNow(30_000);
  const list = items ?? [];
  const q = query.trim().toLowerCase();
  const shown = q ? list.filter((c) => (c.kind === "image" ? "picture image".includes(q) : c.preview.toLowerCase().includes(q))) : list;

  // Clear asks once; left alone, it stops asking
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 6000);
    return () => clearTimeout(t);
  }, [armed]);
  useEffect(() => { if (!unpinned) setArmed(false); }, [unpinned]);

  return (
    <Overlay anchor={anchor} trigger={trigger} onClose={onClose} label="Copied" role="dialog" className="isl-panel--clips">
      <PanelHead title="Copied" count={list.length} onClose={() => onClose(true)} />
      <div className="isl-find">
        <input
          data-autofocus
          type="search"
          className="isl-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
          aria-label="Search what was copied"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {error ? <p className="isl-err" role="status">{error}</p> : null}
      <div className="isl-body">
        {items === null ? (
          <p className="isl-empty">Loading</p>
        ) : shown.length === 0 ? (
          <p className="isl-empty">{list.length ? "Nothing matches" : "Nothing copied yet"}</p>
        ) : (
          <ul className="isl-list" aria-label="Copied items, newest first">
            {shown.map((c) => (
              <ClipRow key={c.id} item={c} now={now} copied={copied === c.id} onCopy={() => onCopy(c)} onPin={() => onPin(c, !c.pinned)} onRemove={() => onRemove(c)} />
            ))}
          </ul>
        )}
      </div>
      <footer className="isl-foot">
        <p>{armed ? `Clears ${unpinned} ${unpinned === 1 ? "item" : "items"}. Pinned ones stay.` : ""}</p>
        <span className="isl-foot-keys">
        {tools}
        <button
          type="button"
          className="isl-act"
          data-armed={armed || undefined}
          disabled={!unpinned}
          aria-label={armed ? `Confirm clearing ${unpinned} ${unpinned === 1 ? "item" : "items"}` : "Clear everything not pinned"}
          onClick={() => {
            if (!armed) { setArmed(true); return; }
            setArmed(false);
            onClear();
          }}
        >{armed ? "Confirm" : "Clear"}</button>
        </span>
      </footer>
    </Overlay>
  );
}

function ClipRow({ item, now, copied, onCopy, onPin, onRemove }: {
  item: ClipItem;
  now: number;
  copied: boolean;
  onCopy: () => void;
  onPin: () => void;
  onRemove: () => void;
}) {
  const label = clipLabel(item);
  const short = clip40(label);
  return (
    <li className="isl-row" data-kind={item.kind}>
      <button type="button" className="isl-row-main" aria-label={`Copy ${short}`} title={item.kind === "image" ? "Picture" : item.preview} onClick={onCopy}>
        {item.kind === "image" && item.thumb ? <img className="isl-thumb" src={item.thumb} alt="" draggable={false} /> : null}
        <span className="t">{label}</span>
        <span className="meta" data-copied={copied || undefined}>{copied ? "Copied" : ago(item.at, now)}</span>
      </button>
      <button
        type="button"
        className="isl-icon"
        aria-pressed={item.pinned}
        aria-label={item.pinned ? `Unpin ${short}` : `Pin ${short}`}
        title={item.pinned ? "Unpin" : "Pin, so Clear keeps it"}
        onClick={onPin}
      >
        <Icon name="top" size={14} />
      </button>
      <button type="button" className="isl-icon isl-icon--danger" aria-label={`Remove ${short}`} title="Remove" onClick={onRemove}>
        <Icon name="close" size={12} />
      </button>
    </li>
  );
}

// ---- Shelf: the files, then the latest downloads ---------------------------------------

function ShelfPanel({ files, downloads, loaded, error, bind, onOpen, onShow, onRemove, anchor, trigger, onClose }: {
  files: ShelfItem[];
  downloads: ShelfItem[];
  loaded: boolean;
  error: string | null;
  bind: Bind;
  onOpen: (f: ShelfItem) => void;
  onShow: (f: ShelfItem) => void;
  onRemove: (f: ShelfItem) => void;
  anchor: RefObject<HTMLElement>;
  trigger: RefObject<HTMLElement>;
  onClose: (back: boolean) => void;
}) {
  const now = useNow(30_000);
  const row = (f: ShelfItem) => <FileRow key={f.id} file={f} now={now} bind={bind} onOpen={onOpen} onShow={onShow} onRemove={onRemove} />;
  return (
    <Overlay anchor={anchor} trigger={trigger} onClose={onClose} label="Shelf" role="dialog" className="isl-panel--shelf">
      <PanelHead title="Shelf" count={files.length} onClose={() => onClose(true)} />
      {error ? <p className="isl-err" role="status">{error}</p> : null}
      <div className="isl-body">
        {!loaded ? (
          <p className="isl-empty">Loading</p>
        ) : files.length === 0 ? (
          <p className="isl-empty">Nothing on the shelf. Drop files on it to keep them here.</p>
        ) : (
          <ul className="isl-list" aria-label="On the shelf, newest first">{files.map(row)}</ul>
        )}
        {downloads.length ? (
          <>
            <h3 className="isl-sub">Latest downloads</h3>
            <ul className="isl-list" aria-label="Latest downloads">{downloads.map(row)}</ul>
          </>
        ) : null}
      </div>
    </Overlay>
  );
}

function FileRow({ file, now, bind, onOpen, onShow, onRemove }: {
  file: ShelfItem;
  now: number;
  bind: Bind;
  onOpen: (f: ShelfItem) => void;
  onShow: (f: ShelfItem) => void;
  onRemove: (f: ShelfItem) => void;
}) {
  return (
    <li className="isl-row">
      <div className="isl-file" {...bind(file)} onDoubleClick={() => onOpen(file)} title={`${file.name}\nDrag it out, or double-click to open`}>
        {file.thumb ? <img className="isl-ico" src={file.thumb} alt="" draggable={false} /> : <span className="isl-ico" aria-hidden>{extOf(file.name)}</span>}
        <span className="isl-file-text">
          <span className="t">{file.name}</span>
          <span className="meta">
            <span>{fileSize(file.size)}</span>
            <span>{ago(file.at, now)}</span>
          </span>
        </span>
      </div>
      <button type="button" className="isl-act" aria-label={`Open ${file.name}`} onClick={() => onOpen(file)}>Open</button>
      <button type="button" className="isl-act" aria-label={`Show ${file.name} in its folder`} onClick={() => onShow(file)}>Show in folder</button>
      {file.source === "shelf" ? (
        <button type="button" className="isl-icon isl-icon--danger" aria-label={`Remove ${file.name}`} title="Move it to the Recycle Bin" onClick={() => onRemove(file)}>
          <Icon name="close" size={12} />
        </button>
      ) : (
        <span className="isl-icon-room" aria-hidden />
      )}
    </li>
  );
}

// ---- Open: the launch keys -----------------------------------------------------------
// Asked for again every time the menu opens. The last list shows meanwhile.

let lastLaunch: LaunchItem[] | null = null;

function LaunchMenu({ id, island, anchor, trigger, onClose, onPick }: {
  id: string;
  island: Island;
  anchor: RefObject<HTMLElement>;
  trigger: RefObject<HTMLElement>;
  onClose: (back: boolean) => void;
  onPick: (item: LaunchItem) => void;
}) {
  const [items, setItems] = useState<LaunchItem[] | null>(lastLaunch);
  const [error, setError] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    island.launchList().then(
      (list) => {
        const next = Array.isArray(list) ? list : [];
        lastLaunch = next;
        if (alive) { setItems(next); setError(null); }
      },
      (e) => { if (alive) setError(errorText(e)); },
    );
    return () => { alive = false; };
  }, [island]);

  // when the keys arrive after the menu opened, the first takes the focus, as a menu's should
  useEffect(() => {
    const host = menu.current?.closest(".isl-panel");
    if (!host || !items?.length) return;
    if (document.activeElement === host || document.activeElement === document.body) menu.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
  }, [items]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
    if (!all.length) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % all.length;
    else if (e.key === "ArrowUp") next = (at - 1 + all.length) % all.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = all.length - 1;
    else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    } else return;
    e.preventDefault();
    all[next]?.focus();
  };

  return (
    <Overlay anchor={anchor} trigger={trigger} onClose={onClose} className="isl-panel--menu">
      {error && !items?.length ? (
        <p className="isl-err isl-err--alone" role="status">{error}</p>
      ) : items === null ? null : items.length === 0 ? (
        <p className="isl-empty">Nothing to open yet. Apps listed in launch.json, in the .dashboard folder in your user folder, show up here.</p>
      ) : (
        <div ref={menu} id={id} className="isl-menu" role="menu" aria-label="Open" onKeyDown={onKeyDown}>
          {items.map((it) => (
            <button key={it.id} type="button" role="menuitem" tabIndex={-1} className="isl-menu-item" onClick={() => onPick(it)}>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </Overlay>
  );
}
