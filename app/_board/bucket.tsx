"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNow } from "./clock";
import { shelfFileBack, shelfFileOut, useFileDrag, useLift } from "./filedrag";
import { errorText, useIsland } from "./island";
import { ExpandButton, Icon, writeBoardCache } from "./kit";
import type { BucketFile, BucketItem } from "./kit";
import { Viewer } from "./viewer";

// The bucket: where files land. Whatever is put in on the send page, or dropped
// on the box here, shows newest first in small rows: pictures as thumbnails, the
// rest by name. A press looks at it (viewer.tsx), and each file drags out as a
// real one. Nothing says who put it in, and nothing
// has a status: an item stays until it is removed, and a removed one goes to
// Notion's trash, so it can come back. The one signal is New: what came in
// from the send page since Knox last looked.

const API = "/api/blake";
const SEND_PAGE = "https://kmvtesting.vercel.app/blake/";
const MAX_NOTE = 2000; // the API's caps on one item
const MAX_ATTACHMENTS = 20;

// ---- Drops --------------------------------------------------------------------
// URLs carried by a drag: a dragged link or address bar gives text/uri-list,
// dragged text gives text/plain. Only http(s) counts.
export function linksFromDrop(dt: DataTransfer): string[] {
  const raw = dt.getData("text/uri-list") || dt.getData("text/plain") || "";
  return raw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#") && /^https?:\/\//i.test(s));
}
export const dragHasLink = (dt: DataTransfer) => dt.types.includes("text/uri-list");
// what the bucket takes: real files and dragged links. A queue row carries a
// plain-text id, so one dragged past goes straight through.
const takes = (dt: DataTransfer) => dt.types.includes("Files") || dragHasLink(dt);
const isWebLink = (s: string) => /^https?:\/\/\S+$/i.test(s);
// only a web address is ever put in an href
const webUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);
const shortLink = (l: string) => {
  try { const u = new URL(l); return u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : ""); } catch { return l; }
};

// photos run big; shrinking them keeps the store and transfer allowance sane
export async function shrinkImageFile(file: File): Promise<File> {
  if (!/^image\//.test(file.type) || file.size <= 1.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise(res => c.toBlob(res, "image/jpeg", 0.85));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return file; }
}

// ---- Talking to the bucket ------------------------------------------------------
type Uploaded = { url: string; name: string; contentType: string };

// One file, before the add call. Live, it goes from the browser straight to the
// Blob store, so nothing squeezes it through a function. The local test copy
// (the list said standin) keeps it in its stand-in store, which answers alike.
async function upload(file: File, standin: boolean): Promise<Uploaded> {
  const f = await shrinkImageFile(file);
  const type = f.type || "application/octet-stream";
  if (standin) {
    const r = await fetch(`${API}/standin?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "Content-Type": type }, body: f });
    if (!r.ok) throw new Error("upload");
    const d = await r.json();
    return { url: String(d.url), name: String(d.name || f.name), contentType: String(d.contentType || f.type) };
  }
  const { upload: toBlob } = await import("@vercel/blob/client");
  const blob = await toBlob(`blake/${f.name}`, f, { access: "public", handleUploadUrl: `${API}/blob`, multipart: f.size > 8 * 1024 * 1024, contentType: type });
  return { url: blob.url, name: f.name, contentType: f.type };
}

async function send(body: Record<string, unknown>): Promise<{ ok: boolean; item: BucketItem | null; error: string }> {
  try {
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok, item: asItem(d?.item), error: typeof d?.error === "string" ? d.error : "" };
  } catch { return { ok: false, item: null, error: "" }; }
}

// an item as the API hands it back, checked
function asItem(x: unknown): BucketItem | null {
  const o = x as Partial<BucketItem> | null;
  if (!o || typeof o.id !== "string") return null;
  const files: BucketFile[] = (Array.isArray(o.files) ? o.files : [])
    .filter(f => f && typeof f.url === "string")
    .map(f => ({ id: String(f.id), name: String(f.name || "file"), url: f.url, kind: f.kind === "image" || f.kind === "link" ? f.kind : "file" }));
  return { id: o.id, by: o.by === "K" ? "K" : "B", note: typeof o.note === "string" ? o.note : "", files, created: String(o.created || "") };
}

const byNewest = (list: BucketItem[]) => list.slice().sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0));

// ---- Words --------------------------------------------------------------------
const firstLine = (s: string) => s.split("\n").map(l => l.trim()).find(Boolean) || "";
const labelOf = (it: BucketItem) => firstLine(it.note) || it.files[0]?.name || "a note";
const clip = (s: string, n = 24) => (s.length > n ? s.slice(0, n).trimEnd() + "…" : s);
const listOf = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// how long ago, short ("now", "5m", "3h", "2d", "6w", "2y"), and in words
const UNITS: [number, string, string][] = [[525600, "y", "year"], [10080, "w", "week"], [1440, "d", "day"], [60, "h", "hour"], [1, "m", "minute"]];
function ageOf(t: number, now: number): { short: string; words: string } {
  if (!Number.isFinite(t)) return { short: "", words: "" };
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  const [size, s, w] = UNITS.find(([size]) => mins >= size) || [0, "", ""];
  if (!size) return { short: "now", words: "just now" };
  const n = Math.floor(mins / size);
  return { short: `${n}${s}`, words: `${n} ${w}${n === 1 ? "" : "s"} ago` };
}
const exactly = (t: number) => (Number.isFinite(t) ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : undefined);

// what the API says when it turns an add down, in plain words
function plainError(error: string): string {
  if (/characters/.test(error)) return `That note is too long. Keep it under ${MAX_NOTE.toLocaleString("en-US")} characters.`;
  if (/at most/.test(error)) return `That is more than ${MAX_ATTACHMENTS} files and links. Add them in two goes.`;
  if (/links must/.test(error)) return "A link has to start with http:// or https://.";
  return "The bucket did not answer, so nothing was added. Try again.";
}

// ---- New ----------------------------------------------------------------------
// Only what came from the send page can be new on this board. Two keys on the device say what
// has been seen: when the box was last opened (bucket_seen_at) and the items
// opened since (bucket_opened, the last 200). Notion keeps a row's time to the
// minute, so the minute the box was opened still counts, and whatever was on
// screen in that minute goes on the opened list.
const SEEN_AT = "bucket_seen_at";
const OPENED = "bucket_opened";
const KEEP = 200;
type Seen = { at: number | null; opened: string[] };

function readSeen(): Seen {
  try {
    const at = Date.parse(localStorage.getItem(SEEN_AT) || "");
    const opened: unknown = JSON.parse(localStorage.getItem(OPENED) || "[]");
    return { at: Number.isFinite(at) ? at : null, opened: Array.isArray(opened) ? opened.filter((x): x is string => typeof x === "string").slice(-KEEP) : [] };
  } catch { return { at: null, opened: [] }; }
}
function writeSeen(s: Seen) {
  try {
    if (s.at !== null) localStorage.setItem(SEEN_AT, new Date(s.at).toISOString());
    localStorage.setItem(OPENED, JSON.stringify(s.opened.slice(-KEEP)));
  } catch {}
}
const minuteOf = (t: number) => t - (t % 60000);
const isNew = (it: BucketItem, s: Seen) =>
  it.by === "B" && s.at !== null && Date.parse(it.created) >= minuteOf(s.at) && !s.opened.includes(it.id);
// looking now: everything on screen counts as seen
function lookedAt(s: Seen, items: BucketItem[]): Seen {
  const now = Date.now();
  const thisMinute = items.filter(i => i.by === "B" && Date.parse(i.created) >= minuteOf(now)).map(i => i.id);
  return { at: now, opened: [...s.opened.filter(id => !thisMinute.includes(id)), ...thisMinute].slice(-KEEP) };
}

// ---- The bucket's state ---------------------------------------------------------
// Notion's list runs a few seconds behind a write, so for a short while what was
// just put in or taken out here is laid over what a read brings back.
const HOLD_MS = 30000;
type Recent = Map<string, { item: BucketItem | null; until: number }>; // null: taken out
const hold = (recent: Recent, id: string, item: BucketItem | null) => recent.set(id, { item, until: Date.now() + HOLD_MS });

export type BucketProgress = { at: number; total: number; name: string };
export type AddResult = { ok: true; failed: string[] } | { ok: false; error: string };

export function useBucket({ open, cached, toast, pushUndo }: {
  open: boolean; // the box is filling the board
  cached?: BucketItem[];
  toast: (msg: string, undo?: () => void) => void;
  pushUndo: (label: string, run: () => Promise<void>) => () => void;
}) {
  const [items, setItems] = useState<BucketItem[]>(() => cached ?? []);
  const [state, setState] = useState<"loading" | "in" | "down">("loading");
  const [progress, setProgress] = useState<BucketProgress | null>(null);
  const [seen, setSeen] = useState<Seen>(readSeen);
  // new when the box was opened: they keep the mark while it stays open
  const [held, setHeld] = useState<Set<string>>(() => new Set());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const seenRef = useRef(seen);
  const standin = useRef(false);
  const down = useRef(false); // the last read failed
  const recent = useRef<Recent>(new Map());
  const turn = useRef(0);
  const line = useRef<Promise<unknown>>(Promise.resolve()); // one add at a time

  const look = useCallback((next: Seen) => { seenRef.current = next; setSeen(next); writeSeen(next); }, []);

  const settle = useCallback((server: BucketItem[]) => {
    const now = Date.now(), kept = recent.current;
    kept.forEach((v, k) => { if (v.until <= now) kept.delete(k); });
    const out = server.filter(i => kept.get(i.id)?.item !== null);
    const have = new Set(out.map(i => i.id));
    kept.forEach((v, k) => { if (v.item && !have.has(k)) out.push(v.item); });
    return byNewest(out);
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const r = await fetch(API, { cache: "no-store" });
      const d = await r.json();
      if (mine !== turn.current) return; // a newer read is on its way
      if (!r.ok || !Array.isArray(d?.items)) throw new Error("bucket");
      standin.current = d.standin === true;
      const next = settle((d.items as unknown[]).map(asItem).filter((i): i is BucketItem => !!i));
      setItems(next);
      setState("in");
      down.current = false;
      writeBoardCache({ bucket: next });
      // the first look on this device: nothing starts out new
      if (seenRef.current.at === null) look(lookedAt(seenRef.current, next));
    } catch {
      if (mine !== turn.current) return;
      down.current = true;
      setState(s => (s === "loading" ? "down" : s)); // what is on screen stays
    }
  }, [settle, look]);

  // Read on mount, then ask every 15 seconds, while the page shows, for the cheap
  // fingerprint of the bucket, and read it again only when that moved, or when
  // the last read failed. This is what makes a file land by itself.
  useEffect(() => {
    let stopped = false, last: string | null = null;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`${API}/version`, { cache: "no-store" });
        if (!r.ok) return;
        const { v } = await r.json();
        if (down.current || (last !== null && v !== last)) refresh();
        last = v;
      } catch {}
    };
    refresh();
    check();
    const id = setInterval(check, 15000);
    const onShow = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { stopped = true; clearInterval(id); document.removeEventListener("visibilitychange", onShow); };
  }, [refresh]);

  // another tab of the board looked, or opened something
  useEffect(() => {
    const onStore = (e: StorageEvent) => { if (e.key === SEEN_AT || e.key === OPENED) { const s = readSeen(); seenRef.current = s; setSeen(s); } };
    window.addEventListener("storage", onStore);
    return () => window.removeEventListener("storage", onStore);
  }, []);

  // Opening the box is looking, so from then on only what comes in after is new.
  // What was new a moment ago keeps its mark while the box stays open.
  useEffect(() => {
    if (!open) { setHeld(h => (h.size ? new Set() : h)); return; }
    const s = seenRef.current;
    setHeld(new Set(itemsRef.current.filter(i => isNew(i, s)).map(i => i.id)));
    look(lookedAt(s, itemsRef.current));
  }, [open, look]);

  // a file or a link that came in was opened or dragged out: it is no longer new
  const markOpened = useCallback((id: string) => {
    if (itemsRef.current.find(i => i.id === id)?.by !== "B") return;
    setHeld(h => { if (!h.has(id)) return h; const next = new Set(h); next.delete(id); return next; });
    const s = seenRef.current;
    if (!s.opened.includes(id)) look({ at: s.at, opened: [...s.opened, id].slice(-KEEP) });
  }, [look]);

  // out of the list at once, then out of the bucket; back in if that fails
  const takeOut = useCallback(async (item: BucketItem) => {
    hold(recent.current, item.id, null);
    setItems(cur => cur.filter(i => i.id !== item.id));
    const r = await send({ action: "remove", id: item.id });
    if (!r.ok) { recent.current.delete(item.id); setItems(cur => byNewest([...cur.filter(i => i.id !== item.id), item])); }
    return r.ok;
  }, []);
  const putBack = useCallback(async (item: BucketItem) => {
    hold(recent.current, item.id, item);
    setItems(cur => byNewest([...cur.filter(i => i.id !== item.id), item]));
    const r = await send({ action: "restore", id: item.id });
    if (!r.ok) { recent.current.delete(item.id); setItems(cur => cur.filter(i => i.id !== item.id)); }
    return r.ok;
  }, []);

  // One item from this board: the files go up one at a time, then the add call names
  // them. If one does not go up, the rest still
  // go in.
  const run = useCallback(async (note: string, files: File[], links: string[]): Promise<AddResult> => {
    const total = files.length + links.length;
    if (!note && !total) return { ok: false, error: "Write a note, or add a file or a link." };
    if (total > MAX_ATTACHMENTS) return { ok: false, error: plainError("at most") };
    if (note.length > MAX_NOTE) return { ok: false, error: plainError("characters") };
    const name = total === 0 ? "the note" : total === 1 ? (files[0]?.name || shortLink(links[0])) : "";
    const sent: Uploaded[] = [], failed: string[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setProgress({ at: i + 1, total, name });
        try { sent.push(await upload(files[i], standin.current)); }
        catch { failed.push(files[i].name); }
      }
      if (failed.length && !sent.length && !links.length && !note) {
        return { ok: false, error: `Couldn’t upload ${listOf(failed)}, so nothing was added. Try again.` };
      }
      setProgress({ at: total, total, name });
      const r = await send({ action: "add", by: "K", note, files: sent, links });
      const item = r.ok ? r.item : null;
      if (!item) return { ok: false, error: plainError(r.error) };
      hold(recent.current, item.id, item);
      setItems(cur => byNewest([item, ...cur.filter(i => i.id !== item.id)]));
      pushUndo(`add “${clip(labelOf(item))}” to the bucket`, async () => { if (!(await takeOut(item))) throw new Error("bucket"); });
      return { ok: true, failed };
    } finally { setProgress(null); }
  }, [pushUndo, takeOut]);

  const add = useCallback((note: string, files: File[], links: string[]) => {
    const job = line.current.then(() => run(note.trim(), files, links));
    line.current = job.catch(() => {});
    return job;
  }, [run]);

  // files or links dropped on the box: in as they are, no note
  const drop = useCallback(async (files: File[], links: string[]) => {
    const r = await add("", files, links);
    if (!r.ok) toast(r.error);
    else if (r.failed.length) toast(`Couldn’t upload ${listOf(r.failed)}. The rest went into the bucket.`);
    else toast("Added to the bucket");
  }, [add, toast]);

  // the remove key: gone at once; when the bucket has let it go, an undo
  const remove = useCallback(async (id: string) => {
    const item = itemsRef.current.find(i => i.id === id);
    if (!item) return;
    if (!(await takeOut(item))) { toast("Couldn’t remove that. It is still in the bucket"); return; }
    const back = async () => { if (!(await putBack(item))) throw new Error("bucket"); };
    const forget = pushUndo(`remove “${clip(labelOf(item))}” from the bucket`, back);
    toast("Removed from the bucket", () => { forget(); back().catch(() => toast("Couldn’t bring that back. Try again")); });
  }, [takeOut, putBack, pushUndo, toast]);

  const fresh = useMemo(() => new Set(items.filter(i => isNew(i, seen)).map(i => i.id)), [items, seen]);
  const marked = useMemo(() => { const m = new Set(fresh); held.forEach(id => m.add(id)); return m; }, [fresh, held]);

  return useMemo(() => ({ items, state, progress, marked, newCount: fresh.size, toast, drop, remove, markOpened }),
    [items, state, progress, marked, fresh, toast, drop, remove, markOpened]);
}
export type Bucket = ReturnType<typeof useBucket>;

const adding = (p: BucketProgress) => (p.total > 1 ? `Adding ${p.at} of ${p.total}` : `Adding ${p.name}`);

// ---- Dragging out ---------------------------------------------------------------
// In the desktop app a file is handed to the app first, then leaves as a real
// file. A picture is fetched when the pointer comes over it, anything else when
// it is pressed, so it is ready by the time the drag starts. The app keeps what
// it is handed for an hour. In a browser the drag carries the file's address,
// and Chrome and Edge save it where it is let go.
const HANDED_MS = 50 * 60 * 1000;

function useFilesOut(toast: (msg: string) => void) {
  const island = useIsland();
  const native = !!island?.bucketPut;
  const handed = useRef(new Map<string, { at: number; there: Promise<void> }>());
  const hand = useCallback((f: BucketFile): Promise<void> => {
    const had = handed.current.get(f.id);
    if (had && Date.now() - had.at < HANDED_MS) return had.there;
    const there = (async () => {
      const r = await fetch(f.url).catch(() => null);
      if (!r?.ok) throw new Error("Couldn’t get that file. Check the connection and try again.");
      await island!.bucketPut!(f.id, f.name, new Uint8Array(await r.arrayBuffer()));
    })();
    handed.current.set(f.id, { at: Date.now(), there });
    there.catch(() => handed.current.delete(f.id)); // the next try asks again
    return there;
  }, [island]);
  const lift = useLift<BucketFile>(native, async (f) => {
    let up = false;
    const onUp = () => { up = true; };
    window.addEventListener("pointerup", onUp, true);
    try {
      await hand(f);
      if (up) { toast("That file is ready now. Drag it again"); return; }
      shelfFileOut("bucket");
      await island!.bucketDrag!(f.id);
    } catch (e) {
      shelfFileBack();
      if (!up) handed.current.delete(f.id);
      toast(errorText(e));
    } finally { window.removeEventListener("pointerup", onUp, true); }
  }, (f) => { hand(f).catch(() => {}); });
  return { native, hand, lift };
}
type FilesOut = ReturnType<typeof useFilesOut>;

// ---- The box ------------------------------------------------------------------
// One file: a picture as itself, anything else by its name. It drags out as a
// file, and a press looks at it here; with Ctrl or the middle button it opens in
// a tab. In the viewer the same handle drags, and a press on it does nothing.
function FileOut({ file, out, onOpened, onLook, className, children }: {
  file: BucketFile; out: FilesOut; onOpened: () => void; onLook?: () => void; className?: string; children?: ReactNode;
}) {
  const href = webUrl(file.url), pic = file.kind === "image", link = file.kind === "link";
  className ??= pic ? "bk-pic" : "bk-name";
  if (!href) return onLook ? <button type="button" className={className} onClick={onLook}>{file.name}</button> : <span className={className}>{children}</span>;
  const { native, lift } = out;
  return (
    <a
      className={className} href={href} target="_blank" rel="noopener noreferrer"
      title={link ? href : onLook ? `${file.name}\nClick to look at it, or drag it out as a file` : "Drag it out as a file"}
      aria-label={pic && !children ? file.name : undefined}
      data-file={link ? undefined : ""}
      draggable={link || !native}
      onDragStart={link || native ? undefined : (e) => {
        e.dataTransfer.setData("DownloadURL", `application/octet-stream:${file.name.replace(/[\\/:*?"<>|]/g, "_")}:${href}`);
        e.dataTransfer.effectAllowed = "copy";
        onOpened();
      }}
      onPointerEnter={native && pic ? () => { out.hand(file).catch(() => {}); } : undefined}
      {...(native && !link ? lift.of(file) : undefined)}
      onClick={(e) => {
        if (native && !link && lift.went.current) { e.preventDefault(); return; }
        onOpened();
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        onLook?.();
      }}
      onAuxClick={(e) => { if (e.button === 1) onOpened(); }}
    >{children ?? (pic ? <img src={href} alt="" draggable={false} loading="lazy" /> : <span>{file.name}</span>)}</a>
  );
}

// One item: its note if it has one, its pictures side by side, its other files
// and links by name, how long ago, New, and the key that takes it out. A press
// anywhere on it looks at it. The small box shows the first of a long run and a
// key to look at the rest.
function Row({ item, open, now, fresh, out, onOpened, onRemove, onLook }: {
  item: BucketItem; open: boolean; now: number; fresh: boolean; out: FilesOut;
  onOpened: (id: string) => void; onRemove: (id: string) => void; onLook: (id: string, at: number) => void;
}) {
  const note = item.note.trim();
  const pics = item.files.filter(f => f.kind === "image"), rest = item.files.filter(f => f.kind !== "image");
  const somePics = open ? pics : pics.slice(0, 6), someRest = open ? rest : rest.slice(0, 3);
  const more = item.files.length - somePics.length - someRest.length;
  const t = Date.parse(item.created);
  const age = ageOf(t, now);
  const opened = () => onOpened(item.id);
  const look = (f?: BucketFile) => { opened(); onLook(item.id, f ? item.files.indexOf(f) : 0); };
  const file = (f: BucketFile) => <li key={f.id}><FileOut file={f} out={out} onOpened={opened} onLook={() => look(f)} /></li>;
  return (
    <li className="reveal-row bk-item" onClick={(e) => { if (!(e.target as Element).closest("a, button")) look(); }}>
      <div className="bk-what">
        {note && <button type="button" className="bk-note" onClick={() => look()}><span>{note}</span></button>}
        {somePics.length > 0 && (
          <ul className="bk-pics">{somePics.map(file)}</ul>
        )}
        {someRest.length > 0 && (
          <ul className="bk-names">{someRest.map(file)}</ul>
        )}
        {more > 0 && <button type="button" className="bk-rest" onClick={() => look()} aria-label={`${more} more, look at them all`}>{more} more</button>}
      </div>
      <p className="bk-meta">
        <time dateTime={item.created} title={exactly(t)}><span aria-hidden="true">{age.short}</span><span className="vh">{age.words}</span></time>
        {fresh && <span className="bk-new">New</span>}
      </p>
      <button
        type="button" className="row-action icon-btn icon-btn--danger bk-x"
        onClick={() => onRemove(item.id)}
        aria-label={`Remove “${clip(labelOf(item), 60)}” from the bucket`} title="Remove from the bucket"
      ><Icon name="close" size={12} /></button>
    </li>
  );
}

// The bucket on the board, in the right column between the calendar and the
// mail, as tall as what is in it. Files or links dropped anywhere on it go in at
// once, and it marks itself out as soon as a file is dragged over the window.
// Opened, it fills the board and shows every note whole.
export const BucketPane = memo(function BucketPane({ open, onToggle, bucket }: {
  open: boolean; onToggle: () => void; bucket: Bucket;
}) {
  const now = useNow().getTime();
  const [over, setOver] = useState(false);
  const drag = useFileDrag();
  const invited = drag === "outside" || drag === "shelf";
  const own = useRef(false); // what is being dragged is already in here
  const pick = useRef<HTMLInputElement>(null);
  const { items, state, progress, marked, newCount, toast, drop, remove, markOpened } = bucket;
  const out = useFilesOut(toast);
  const [looking, setLooking] = useState<{ id: string; at: number } | null>(null);
  const look = useCallback((id: string, at: number) => setLooking({ id, at }), []);
  const shut = useCallback(() => setLooking(null), []);
  const seen = looking && items.find(i => i.id === looking.id);
  const footText = progress ? adding(progress) : over || invited ? "Drop it in the bucket" : "Drop files or links";

  return (
    <section
      className={(open ? "pane is-open" : "pane") + (over ? " is-over" : "")}
      data-pane="blake"
      data-invite={invited || undefined}
      aria-label="Bucket"
      onDragStart={() => { own.current = true; }}
      onDragEnd={() => { own.current = false; }}
      onDragOver={(e) => { if (drag === "bucket" || own.current || !takes(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!over) setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        if (drag === "bucket" || own.current) { e.preventDefault(); return; }
        const files = e.dataTransfer.types.includes("Files") ? Array.from(e.dataTransfer.files) : [];
        const links = files.length ? [] : linksFromDrop(e.dataTransfer);
        setOver(false);
        if (!files.length && !links.length) return;
        e.preventDefault();
        drop(files, links);
      }}
    >
      <header className="pane-head">
        <h2>Bucket</h2>
        <div className="side">
          {newCount > 0 && (
            <span className="bk-count" title="Came in since you last looked"><span className="n">{newCount}</span> new</span>
          )}
          <ExpandButton name="the bucket" open={open} onToggle={onToggle} />
        </div>
      </header>

      {items.length ? (
        <ul className="pane-body bk-list">
          {items.map(it => (
            <Row key={it.id} item={it} open={open} now={now} fresh={marked.has(it.id)} out={out} onOpened={markOpened} onRemove={remove} onLook={look} />
          ))}
        </ul>
      ) : (
        <div className="pane-body" aria-busy={state === "loading" || undefined}>
          {state === "loading" ? (
            <>
              <div className="bk-item skeleton" aria-hidden />
              <div className="bk-item skeleton" aria-hidden />
              <div className="bk-item skeleton" aria-hidden />
            </>
          ) : (
            <p className="pane-empty">{state === "down" ? "The bucket did not answer. It is tried again in a moment." : "Nothing in the bucket yet."}</p>
          )}
        </div>
      )}

      <footer className="pane-foot bk-foot">
        <button type="button" className="btn" onClick={() => pick.current?.click()} title="Choose files to put in">
          <Icon name="plus" size={12} /><span>Add</span>
        </button>
        <input ref={pick} type="file" multiple hidden aria-label="Files for the bucket" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) drop(files, []); }} />
        <p className={"bk-drop" + (over ? " is-live" : "") + (progress ? " is-busy" : "")} role="status">{footText}</p>
        <a
          className={open ? "btn btn--bare" : "icon-btn"}
          href={SEND_PAGE} target="_blank" rel="noopener noreferrer"
          aria-label="The send page, opens in a new tab"
          title="The page people send files from"
        >
          {open ? <span>Send page</span> : null}
          <Icon name="out" size={12} />
        </a>
      </footer>

      {seen && (
        <Viewer
          item={seen} at={looking.at} age={ageOf(Date.parse(seen.created), now).words}
          href={(f) => webUrl(f.url)}
          handle={(f, className, children) => <FileOut file={f} out={out} onOpened={() => markOpened(seen.id)} className={className}>{children}</FileOut>}
          onAt={(at) => setLooking({ id: seen.id, at })}
          onRemove={() => { shut(); remove(seen.id); }}
          onClose={shut}
        />
      )}
    </section>
  );
});
