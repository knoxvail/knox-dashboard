"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNow } from "./clock";
import { useFileDrag } from "./filedrag";
import { ExpandButton, Icon, writeBoardCache } from "./kit";
import type { BucketFile, BucketItem } from "./kit";

// The bucket: one list Knox and Blake share. Either of them puts in files,
// links and short notes, here or on Blake's page, and what either one adds
// shows for both, newest first, marked with who put it in. Nothing has a
// status. An item stays until one of them removes it, and a removed one goes
// to Notion's trash, so it can come back. The one signal is New: what Blake
// added since Knox last looked.

const API = "/api/blake";
const BLAKE_PAGE = "https://kmvtesting.vercel.app/blake/";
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
// Only Blake's items can be new on this board. Two keys on the device say what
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
type AddOptions = { whole?: boolean; done?: Map<File, Uploaded> };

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
  // the last read failed. This is what brings Blake's adds in by themselves.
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

  // a file or a link of one of Blake's items was opened: it is no longer new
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

  // One item from Knox: the files go up one at a time, then the add call names
  // them. whole: if a file does not go up, nothing is added (the window, where he
  // can try again); otherwise the rest go in. done keeps what already went up,
  // so a second try does not send it twice.
  const run = useCallback(async (note: string, files: File[], links: string[], { whole = false, done = new Map() }: AddOptions): Promise<AddResult> => {
    const total = files.length + links.length;
    if (!note && !total) return { ok: false, error: "Write a note, or add a file or a link." };
    if (total > MAX_ATTACHMENTS) return { ok: false, error: plainError("at most") };
    if (note.length > MAX_NOTE) return { ok: false, error: plainError("characters") };
    const name = total === 0 ? "the note" : total === 1 ? (files[0]?.name || shortLink(links[0])) : "";
    const sent: Uploaded[] = [], failed: string[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setProgress({ at: i + 1, total, name });
        const had = done.get(files[i]);
        if (had) { sent.push(had); continue; }
        try { const up = await upload(files[i], standin.current); done.set(files[i], up); sent.push(up); }
        catch { failed.push(files[i].name); }
      }
      if (failed.length && (whole || (!sent.length && !links.length && !note))) {
        return { ok: false, error: `Couldn’t upload ${listOf(failed)}, so nothing was added. ${whole ? "Try again, or take it off." : "Try again."}` };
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

  const add = useCallback((note: string, files: File[], links: string[], opts: AddOptions = {}) => {
    const job = line.current.then(() => run(note.trim(), files, links, opts));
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

  return useMemo(() => ({ items, state, progress, marked, newCount: fresh.size, add, drop, remove, markOpened }),
    [items, state, progress, marked, fresh, add, drop, remove, markOpened]);
}
export type Bucket = ReturnType<typeof useBucket>;

const adding = (p: BucketProgress) => (p.total > 1 ? `Adding ${p.at} of ${p.total}` : `Adding ${p.name}`);

// ---- The box ------------------------------------------------------------------
// A file or a link by its name, opening in a new tab. Opening one of Blake's
// takes its item's New away.
function FileLink({ file, className, onOpened }: { file: BucketFile; className: string; onOpened: () => void }) {
  const href = webUrl(file.url);
  if (!href) return <span className={className}>{file.name}</span>;
  return (
    <a
      className={className} href={href} target="_blank" rel="noopener noreferrer"
      title={file.kind === "link" ? href : file.name}
      onClick={onOpened} onAuxClick={(e) => { if (e.button === 1) onOpened(); }}
    >{file.name}</a>
  );
}

// One item: who put it in, then what it is (the note, the lone file or link by
// its name, or the note and its files as chips), how long ago, New, and the key
// that takes it out. The small box shows four chips of a long run and a key to
// open the box for the rest.
function Row({ item, open, now, fresh, onOpened, onRemove, onMore }: {
  item: BucketItem; open: boolean; now: number; fresh: boolean;
  onOpened: (id: string) => void; onRemove: (id: string) => void; onMore: () => void;
}) {
  const who = item.by === "K" ? "Knox" : "Blake";
  const note = item.note.trim();
  const lone = !note && item.files.length === 1 ? item.files[0] : null;
  const chips = lone ? [] : item.files;
  const shown = !open && chips.length > 5 ? chips.slice(0, 4) : chips;
  const more = chips.length - shown.length;
  const t = Date.parse(item.created);
  const age = ageOf(t, now);
  const opened = () => onOpened(item.id);
  return (
    <li className="reveal-row bk-item" data-by={item.by}>
      {open
        ? <span className="bk-tag">{who}</span>
        : <span className="bk-tag" role="img" aria-label={who} title={who}>{who[0]}</span>}
      <div className="bk-what">
        {note && <p className="bk-note" title={open ? undefined : note}>{note}</p>}
        {lone && <FileLink file={lone} className="bk-name" onOpened={opened} />}
        {shown.length > 0 && (
          <ul className="bk-chips">
            {shown.map(f => <li key={f.id}><FileLink file={f} className="bk-chip" onOpened={opened} /></li>)}
            {more > 0 && (
              <li><button type="button" className="bk-chip bk-rest" onClick={onMore} aria-label={`${more} more, open the bucket to see them`}>{more} more</button></li>
            )}
          </ul>
        )}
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
export const BucketPane = memo(function BucketPane({ open, onToggle, bucket, onOpenAdd }: {
  open: boolean; onToggle: () => void; bucket: Bucket; onOpenAdd: () => void;
}) {
  const now = useNow().getTime();
  const [over, setOver] = useState(false);
  const invited = useFileDrag() !== null;
  const { items, state, progress, marked, newCount, drop, remove, markOpened } = bucket;
  const footText = progress ? adding(progress) : over || invited ? "Share with Blake" : "Drop files or links";

  return (
    <section
      className={(open ? "pane is-open" : "pane") + (over ? " is-over" : "")}
      data-pane="blake"
      data-invite={invited || undefined}
      aria-label="Bucket"
      onDragOver={(e) => { if (!takes(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!over) setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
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
            <span className="bk-count" title="Added by Blake since you last looked"><span className="n">{newCount}</span> new</span>
          )}
          <ExpandButton name="the bucket" open={open} onToggle={onToggle} />
        </div>
      </header>

      {items.length ? (
        <ul className="pane-body bk-list">
          {items.map(it => (
            <Row key={it.id} item={it} open={open} now={now} fresh={marked.has(it.id)} onOpened={markOpened} onRemove={remove} onMore={onToggle} />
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
        <button type="button" className="btn" onClick={onOpenAdd} aria-haspopup="dialog">
          <Icon name="plus" size={12} /><span>Add</span>
        </button>
        <p className={"bk-drop" + (over ? " is-live" : "") + (progress ? " is-busy" : "")} role="status">{footText}</p>
        <a
          className={open ? "btn btn--bare" : "icon-btn"}
          href={BLAKE_PAGE} target="_blank" rel="noopener noreferrer"
          aria-label="Blake’s page, opens in a new tab"
          title={open ? undefined : "Blake’s page"}
        >
          {open ? <span>Blake’s page</span> : null}
          <Icon name="out" size={12} />
        </a>
      </footer>
    </section>
  );
});

// ---- The add window -------------------------------------------------------------
// something waiting to go in with the note: a picked file or a pasted link
type Pending = File | { link: string };

// Escape closes the window wherever the focus has got to, and only the window:
// it is heard after the board's own key handler has seen that one is open.
function useEscape(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

// A file or a link waiting to go in, with a way to take it off.
function Chip({ name, url, onRemove }: { name: string; url?: string; onRemove: () => void }) {
  return (
    <span className="bk-chip is-queued">
      {url
        ? <a className="bk-chip-name" href={url} target="_blank" rel="noopener noreferrer">{name}</a>
        : <span className="bk-chip-name">{name}</span>}
      <button type="button" className="icon-btn icon-btn--bare" onClick={onRemove} aria-label={`Take off ${name}`}><Icon name="close" size={12} /></button>
    </span>
  );
}

// Where files and links are added in a window: a button that opens the file
// picker (the whole screen takes a drop) and a field for a pasted link.
function AttachBox({ over, linkDraft, onFiles, onLinks, onLinkDraft, onLinkCommit }: {
  over: boolean; linkDraft: string;
  onFiles: (list: FileList) => void;
  onLinks: (links: string[]) => void;
  onLinkDraft: (value: string) => void;
  onLinkCommit: () => void;
}) {
  const pickRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <button type="button" className="bk-pick" onClick={() => pickRef.current?.click()}>
        {over ? "Drop to add" : "Drop files or links here, or choose files"}
      </button>
      <input ref={pickRef} type="file" multiple hidden onChange={e => { if (e.target.files) onFiles(e.target.files); e.target.value = ""; }} />
      <input
        className="field"
        value={linkDraft}
        onChange={e => onLinkDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); onLinkCommit(); } }}
        onBlur={onLinkCommit}
        onPaste={e => {
          // a pasted address goes straight to the list, no Enter needed
          const t = e.clipboardData.getData("text").trim();
          if (isWebLink(t)) { e.preventDefault(); onLinks([t]); onLinkDraft(""); }
        }}
        placeholder="Paste a link here"
        aria-label="Paste a link"
        inputMode="url" autoComplete="off" spellCheck={false}
      />
    </>
  );
}

// The Add key's window: one line of note, files and links, and the key that
// puts them in. Enter in the note puts them in too. A note alone is fine.
export function BucketAddWindow({ bucket, onClose, onNotice }: {
  bucket: Bucket; onClose: () => void; onNotice: (msg: string) => void;
}) {
  const [note, setNote] = useState("");
  const [queued, setQueued] = useState<Pending[]>([]);
  const [linkDraft, setLinkDraft] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(new Map<File, Uploaded>()); // what went up, kept for a second try
  const here = useRef(true);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLInputElement | null>(null);
  useEscape(onClose);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // the focus starts in the note, and goes back to what opened the window
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    noteRef.current?.focus();
    return () => { if (back && document.contains(back)) back.focus(); };
  }, []);

  // copy the FileList now: it is live, and the picker's value is cleared right
  // after this, which would empty it before the state updater ever runs
  const addFiles = (list: FileList | File[]) => { const picked: Pending[] = Array.from(list); setQueued(q => [...q, ...picked]); setError(null); };
  const addLinks = (links: string[]) => { if (!links.length) return; setQueued(q => [...q, ...links.map(link => ({ link }))]); setError(null); };
  const commitLink = () => { const l = linkDraft.trim(); if (!isWebLink(l)) return; addLinks([l]); setLinkDraft(""); };
  const draft = isWebLink(linkDraft.trim()) ? linkDraft.trim() : ""; // typed but not yet in the list
  const empty = !note.trim() && !queued.length && !draft;

  const submit = async () => {
    if (busy) return;
    if (empty) { noteRef.current?.focus(); return; }
    const files = queued.filter((p): p is File => p instanceof File);
    const links = queued.filter((p): p is { link: string } => !(p instanceof File)).map(p => p.link);
    setBusy(true); setError(null);
    const r = await bucket.add(note, files, draft ? [...links, draft] : links, { whole: true, done: done.current });
    if (r.ok) { onNotice("Added to the bucket"); if (here.current) onClose(); return; }
    if (!here.current) { onNotice(r.error); return; } // closed while it ran
    setBusy(false); setError(r.error);
  };

  // Tab stays in the window
  const keepFocus = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !boxRef.current) return;
    const keys = Array.from(boxRef.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled)")).filter(el => el.offsetParent !== null);
    if (!keys.length) return;
    const first = keys[0], last = keys[keys.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div
      className="scrim" role="presentation" onClick={onClose}
      onDragOver={e => { if (!takes(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!over) setOver(true); }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={e => {
        const hasFiles = e.dataTransfer.types.includes("Files");
        const dropped = hasFiles ? [] : linksFromDrop(e.dataTransfer);
        setOver(false);
        if (!hasFiles && !dropped.length) return;
        e.preventDefault();
        if (hasFiles) addFiles(e.dataTransfer.files); else addLinks(dropped);
      }}
    >
      <div
        ref={boxRef}
        role="dialog" aria-modal="true" aria-labelledby="bk-add-title"
        className={over ? "win win--narrow bk-win is-over" : "win win--narrow bk-win"}
        onClick={e => e.stopPropagation()}
        onKeyDown={keepFocus}
      >
        <header className="win-head">
          <h2 className="win-title" id="bk-add-title">Add to the bucket</h2>
          <button type="button" className="icon-btn icon-btn--bare" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </header>

        <div className="win-body">
          <div className="bk-part">
            <input
              ref={noteRef} className="field" value={note} maxLength={MAX_NOTE}
              onChange={e => { setNote(e.target.value); setError(null); }}
              onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
              placeholder="Add a note, or leave it blank" aria-label="Note" autoComplete="off"
            />
          </div>
          <div className="bk-part">
            {queued.length > 0 && (
              <ul className="bk-chips">
                {queued.map((p, i) => (
                  <li key={`${i}-${p instanceof File ? p.name : p.link}`}>
                    <Chip
                      name={p instanceof File ? p.name : shortLink(p.link)}
                      url={p instanceof File ? undefined : webUrl(p.link) ?? undefined}
                      onRemove={() => setQueued(q => q.filter((_, j) => j !== i))}
                    />
                  </li>
                ))}
              </ul>
            )}
            <AttachBox over={over} linkDraft={linkDraft} onFiles={addFiles} onLinks={addLinks} onLinkDraft={setLinkDraft} onLinkCommit={commitLink} />
          </div>
        </div>

        <footer className="win-foot">
          {error ? <p className="win-err" role="alert">{error}</p> : null}
          <button type="button" className="btn btn--primary" onClick={submit} disabled={busy || empty} aria-busy={busy || undefined}>
            {busy ? (bucket.progress ? adding(bucket.progress) : "Adding") : "Add to bucket"}
          </button>
        </footer>
      </div>
    </div>
  );
}
