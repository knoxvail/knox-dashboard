"use client";

import { useEffect, useState, useRef, memo } from "react";
import { CheckIcon, ExpandButton, Icon } from "./kit";
import type { BlakeItem, BlakeFile, Pending } from "./kit";

// A file for Blake goes straight from the browser to the Blob store (no size
// squeeze through a function), then Notion gets a permanent link to it:
// on the loose shelf (target "files"), on an ask page, or under the answer
// heading of an ask (section "response").
export async function sendFileForBlake(file: File, where: { target?: "files"; pageId?: string; section?: "response"; by?: "B" | "K" }): Promise<void> {
  const f = await shrinkImageFile(file);
  const { upload } = await import("@vercel/blob/client");
  const blob = await upload(`blake/${f.name}`, f, {
    access: "public",
    handleUploadUrl: "/api/blake/blob",
    multipart: f.size > 8 * 1024 * 1024,
    contentType: f.type || "application/octet-stream",
  });
  const r = await fetch("/api/blake/attach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: blob.url, name: f.name, contentType: f.type || "", ...where }),
  });
  if (!r.ok) throw new Error("attach");
}

// a web link for Blake: saved on the Notion page as a bookmark, shown to him
// as a tappable row (same destinations as files)
export async function sendLinkForBlake(link: string, where: { target?: "files"; pageId?: string; section?: "response"; by?: "B" | "K" }): Promise<void> {
  let name = link;
  try { const u = new URL(link); name = u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "") + (u.search || ""); } catch {}
  const r = await fetch("/api/blake/attach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ link, name: name.slice(0, 80), ...where }),
  });
  if (!r.ok) throw new Error("attach link");
}

// URLs carried by a drag: a dragged link or address bar gives text/uri-list,
// dragged text gives text/plain. Only http(s) counts.
export function linksFromDrop(dt: DataTransfer): string[] {
  const raw = dt.getData("text/uri-list") || dt.getData("text/plain") || "";
  return raw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#") && /^https?:\/\//i.test(s));
}
export const dragHasLink = (dt: DataTransfer) => dt.types.includes("text/uri-list");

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

// delete one attachment block (and its blob, if it lives in the store)
export async function removeBlakeAttachment(id: string): Promise<boolean> {
  const r = await fetch("/api/blake/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", id }) });
  return r.ok;
}

// A file, drawn to the icon set's rules: a 24 box, a 2px stroke, square ends.
// The shared set has no file yet, so this one lives here until it does.
function FileGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg className="bk-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" strokeLinejoin="miter" aria-hidden focusable="false">
      <path d="M6 3h8l5 5v13H6z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

// One line of Blake's list: the check, who asked, and the title, which opens
// the item. On the open box the columns say who asked, so the letter goes and
// the item's note shows under its title.
function BlakeRow({ item, wide, onCheck, onOpenItem }: {
  item: BlakeItem; wide: boolean;
  onCheck: (id: string, done: boolean) => void; onOpenItem: (item: BlakeItem) => void;
}) {
  const mine = item.side === "K";
  const who = mine ? "Knox asked" : "Blake asked";
  const answered = mine ? "Blake answered" : "Replied";
  return (
    <div className={item.done ? "bk-row is-done" : "bk-row"}>
      <span className="bk-cell">
        <button
          type="button"
          className="tick"
          onClick={() => onCheck(item.id, !item.done)}
          aria-label={item.done ? `Reopen "${item.title}"` : `Mark "${item.title}" done`}
          aria-pressed={item.done}
        >{item.done && <CheckIcon size={11} />}</button>
      </span>
      {!wide && (
        <span className="bk-cell bk-who" data-side={mine ? "K" : "B"} role="img" aria-label={who} title={who}>{mine ? "K" : "B"}</span>
      )}
      <div className="bk-main">
        <button
          type="button"
          className="bk-title"
          onClick={() => onOpenItem(item)}
          title={wide ? undefined : item.notes || undefined}
        ><span>{item.title}</span></button>
        {wide && item.notes && !item.done ? <p className="bk-note">{item.notes}</p> : null}
      </div>
      {item.response ? (
        <span className="bk-cell bk-replied" role="img" aria-label={answered} title={answered}><Icon name="reply" size={13} /></span>
      ) : null}
    </div>
  );
}

// Something of Blake's that wants a look: how many, and what they are.
function Notice({ n, what, hot, onPress }: { n: number; what: string; hot?: boolean; onPress: () => void }) {
  return (
    <button type="button" className="bk-key bk-notice" data-hot={hot || undefined} onClick={onPress}><b>{n}</b>{what}</button>
  );
}

// Blake on the board, one box in the shape of a pan and its handle: the keys
// and the notices run across the top, his list drops down the left. He adds and
// removes from his own app; here the items can be checked off, the finished
// ones cleared, and files or links dropped anywhere on the box go to his page.
// Opened, the box splits into what he asked for and what was asked of him.
export const BlakePane = memo(function BlakePane({ open, onToggle, items, loading, fileCount, sending, onCheck, onOpenItem, onOpenAsk, onClearDone, onDropFiles, onOpenShelf }: {
  open: boolean;
  onToggle: () => void;
  items: BlakeItem[]; loading: boolean; fileCount: number;
  sending: { done: number; total: number } | null;
  onCheck: (id: string, done: boolean) => void;
  onOpenItem: (item: BlakeItem) => void;
  onOpenAsk: () => void; onClearDone: () => void;
  onDropFiles: (files: File[], links: string[]) => void;
  onOpenShelf: () => void;
}) {
  const [fileDrag, setFileDrag] = useState(false);
  const todo = items.filter(i => !i.done);
  const finished = items.filter(i => i.done);
  const ordered = [...todo, ...finished];
  const his = ordered.filter(i => i.side !== "K");
  const mine = ordered.filter(i => i.side === "K");
  const waiting = todo.filter(i => i.side !== "K" && !i.response);
  const answered = todo.filter(i => i.side === "K" && i.response);
  // a notice opens the item itself when there is only one, or else his whole list
  const look = (list: BlakeItem[]) => { if (list.length === 1) onOpenItem(list[0]); else onToggle(); };
  const pick = useRef<HTMLInputElement | null>(null);

  const listClass = loading ? "pane-body bk-loading" : "pane-body";
  const rows = (list: BlakeItem[], empty: string) => loading ? (
    <>
      <div className="bk-skel" />
      <div className="bk-skel" />
      <div className="bk-skel" />
    </>
  ) : list.length === 0 ? (
    <p className="pane-empty">{empty}</p>
  ) : list.map(i => <BlakeRow key={i.id} item={i} wide={open} onCheck={onCheck} onOpenItem={onOpenItem} />);

  const dropText = sending ? `Sending ${sending.done + 1} of ${sending.total}`
    : fileDrag ? "Drop to send"
    : <>Drop files<span className="bk-more"> or links here</span></>;
  const dropClass = "bk-key bk-drop" + (fileDrag ? " is-live" : "") + (sending ? " is-busy" : "");

  return (
    <section
      className={(open ? "pane is-open" : "pane") + (fileDrag ? " is-over" : "")}
      data-pane="blake"
      aria-label="Blake"
      // real files and dragged links light the box up; task drags (plain
      // text ids) pass straight through
      onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!fileDrag) setFileDrag(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDrag(false); }}
      onDrop={(e) => {
        const files = e.dataTransfer.types.includes("Files") ? Array.from(e.dataTransfer.files) : [];
        const links = files.length ? [] : linksFromDrop(e.dataTransfer);
        if (!files.length && !links.length) { setFileDrag(false); return; }
        e.preventDefault(); setFileDrag(false);
        onDropFiles(files, links);
      }}
    >
      <header className="pane-head bk-handle">
        <div className="bk-corner"><h2>Blake</h2></div>
        <div className="bk-keys">
          {/* opens the compose window: a title, details, files and links */}
          <button type="button" className="bk-key bk-ask" onClick={onOpenAsk} aria-label="Ask Blake for something" title="Ask Blake for something">
            <Icon name="plus" size={12} /><span>Ask</span>
          </button>
          <div className="bk-news" role="group" aria-label="From Blake">
            {!open && waiting.length > 0 && <Notice hot n={waiting.length} what="waiting on you" onPress={() => look(waiting)} />}
            {!open && answered.length > 0 && <Notice n={answered.length} what="answered" onPress={() => look(answered)} />}
            {fileCount > 0 && <Notice n={fileCount} what="on his shelf" onPress={onOpenShelf} />}
            {!open && !loading && !waiting.length && !answered.length && !fileCount && <span className="bk-quiet">Nothing waiting</span>}
          </div>
          {/* the slot takes a drop, and a press picks the files instead */}
          <button
            type="button"
            className={dropClass}
            onClick={() => { if (!sending) pick.current?.click(); }}
            aria-label={sending || fileDrag ? undefined : "Drop files or links here for Blake, or press to choose files"}
            aria-live="polite"
          ><FileGlyph /><span>{dropText}</span></button>
          <input
            ref={pick} type="file" multiple hidden
            onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) onDropFiles(files, []); }}
          />
          {finished.length > 0 && (
            <button type="button" className="bk-key bk-clear" onClick={onClearDone} aria-label="Clear the finished items" title="Clear the finished items">Clear</button>
          )}
          <a
            className="icon-btn bk-page"
            href="https://kmvtesting.vercel.app/blake/" target="_blank" rel="noopener noreferrer"
            aria-label="Blake’s page, opens in a new tab" title="Blake’s page"
          ><Icon name="out" size={12} /></a>
          <ExpandButton name="Blake" open={open} onToggle={onToggle} />
        </div>
      </header>

      {open ? (
        <div className="bk-cols">
          <div className="bk-col" role="group" aria-labelledby="bk-head-b">
            <header className="bk-col-head">
              <h3 id="bk-head-b">Blake asked</h3>
              {loading ? null : <span className="fig">{his.filter(i => !i.done).length}</span>}
            </header>
            <div className={listClass}>{rows(his, "Blake has not asked for anything.")}</div>
          </div>
          <div className="bk-col" role="group" aria-labelledby="bk-head-k">
            <header className="bk-col-head">
              <h3 id="bk-head-k">I asked</h3>
              {loading ? null : <span className="fig">{mine.filter(i => !i.done).length}</span>}
            </header>
            <div className={listClass}>{rows(mine, "Nothing asked of him yet.")}</div>
          </div>
        </div>
      ) : (
        <div className={listClass + " bk-pan"}>{rows(ordered, "Nothing on Blake’s list yet.")}</div>
      )}
    </section>
  );
});

// A file or a link as a small box: its name (a link when it has an address)
// and a way to take it off. One still waiting to be sent has a dashed edge.
// A saved one takes two clicks to remove: the first arms it, the second
// deletes it.
function Chip({ name, url, queued, armed, onRemove }: {
  name: string; url?: string; queued?: boolean; armed?: boolean; onRemove: () => void;
}) {
  return (
    <span className={"bk-chip" + (queued ? " is-queued" : "") + (armed ? " is-armed" : "")}>
      {url
        ? <a className="bk-chip-name" href={url} target="_blank" rel="noopener noreferrer">{name}</a>
        : <span className="bk-chip-name">{name}</span>}
      <button
        type="button"
        className={armed ? "btn btn--bare bk-armed" : "icon-btn icon-btn--bare"}
        onClick={onRemove}
        aria-label={armed ? `Confirm removing ${name}` : `Remove ${name}`}
      >{armed ? "Confirm" : <Icon name="close" size={12} />}</button>
    </span>
  );
}

// Where files and links are added in a window: a button that opens the file
// picker (the whole window takes the drop) and a field for a pasted link.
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
        {over ? "Drop to attach" : "Drop files or links here, or choose files"}
      </button>
      <input ref={pickRef} type="file" multiple hidden onChange={e => { if (e.target.files) onFiles(e.target.files); e.target.value = ""; }} />
      <input
        className="field"
        value={linkDraft}
        onChange={e => onLinkDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); onLinkCommit(); } }}
        onBlur={onLinkCommit}
        onPaste={e => {
          // a pasted address goes straight to the queue, no Enter needed
          const t = e.clipboardData.getData("text").trim();
          if (/^https?:\/\/\S+$/i.test(t)) { e.preventDefault(); onLinks([t]); onLinkDraft(""); }
        }}
        placeholder="Paste a link here"
        aria-label="Paste a link"
      />
    </>
  );
}

// The window behind one line of Blake's list. B side (he asked): what he
// sent, a written answer, files to send back, and the two ways to close it.
// K side (asked of him): what went with the ask, his answer with its files,
// and a check-off.
export function BlakeReplyModal({ item, onClose, onReply, onAttachAsk, onToggle, onNotice }: {
  item: BlakeItem; onClose: () => void;
  onReply: (id: string, text: string, files: File[], links: string[], justCheck: boolean) => Promise<void>;
  onAttachAsk: (id: string, files: File[], links: string[]) => Promise<void>;
  onToggle: (id: string, done: boolean) => Promise<void>;
  onNotice: (msg: string) => void;
}) {
  const kSide = item.side === "K";
  const [text, setText] = useState(item.response || "");
  const [queued, setQueued] = useState<Pending[]>([]);
  const [linkDraft, setLinkDraft] = useState("");
  const [theirs, setTheirs] = useState<BlakeFile[] | null>(null);
  const [sentBefore, setSentBefore] = useState<BlakeFile[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  // the first click on a saved attachment's remove arms it for a moment; the
  // second click deletes it
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  const deleteExisting = async (f: BlakeFile) => {
    if (armed !== f.id) { setArmed(f.id); return; }
    setArmed(null);
    setTheirs(l => (l || []).filter(x => x.id !== f.id));
    setSentBefore(l => l.filter(x => x.id !== f.id));
    if (await removeBlakeAttachment(f.id)) onNotice(`Removed ${f.name}`);
    else onNotice(`${f.name} was not removed. Open the item again to retry.`);
  };
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    // the reply box takes the focus; a window without one gives it to the
    // close button, so Escape works from the first key
    (taRef.current ?? closeRef.current)?.focus();
    let live = true;
    fetch(`/api/blake/files?page=${encodeURIComponent(item.id)}`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : { files: [], responseFiles: [] })
      .then(d => { if (live) { setTheirs(d.files || []); setSentBefore(d.responseFiles || []); } })
      .catch(() => { if (live) setTheirs([]); });
    return () => { live = false; };
  }, [item.id]);

  // copy the FileList now: it is live, and the input's value is cleared right
  // after this, which would empty it before the state updater ever runs
  const addFiles = (list: FileList | File[]) => { const picked: Pending[] = Array.from(list); setQueued(q => [...q, ...picked]); };
  const addLinks = (links: string[]) => { if (links.length) setQueued(q => [...q, ...links.map(link => ({ link }))]); };
  // the link field: anything that reads as an http(s) address, Enter queues it
  const addLinkDraft = () => {
    const l = linkDraft.trim();
    if (!/^https?:\/\//i.test(l)) return;
    addLinks([l]); setLinkDraft("");
  };
  const queuedFiles = queued.filter((p): p is File => p instanceof File);
  const queuedLinks = queued.filter((p): p is { link: string } => !(p instanceof File)).map(p => p.link);
  const submit = async (justCheck: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (kSide) {
        if (queued.length) { await onAttachAsk(item.id, queuedFiles, queuedLinks); setQueued([]); }
        if (justCheck) await onToggle(item.id, true);
      } else {
        await onReply(item.id, justCheck ? (item.response || "") : text.trim(), justCheck ? [] : queuedFiles, justCheck ? [] : queuedLinks, justCheck);
      }
    } finally { setBusy(false); }
  };
  const saved = (f: BlakeFile) => <Chip key={f.id} name={f.name} url={f.url} armed={armed === f.id} onRemove={() => deleteExisting(f)} />;
  const hasFiles = theirs !== null && theirs.length > 0;

  return (
    <div className="scrim" role="presentation" onClick={onClose}>
      <div
        role="dialog" aria-label="Reply to Blake"
        className={over ? "win win--narrow bk-win is-over" : "win win--narrow bk-win"}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        onDragOver={e => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); if (!over) setOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={e => {
          const droppedFiles = e.dataTransfer.types.includes("Files");
          const links = droppedFiles ? [] : linksFromDrop(e.dataTransfer);
          if (!droppedFiles && !links.length) { setOver(false); return; }
          e.preventDefault(); setOver(false);
          if (droppedFiles) addFiles(e.dataTransfer.files); else addLinks(links);
        }}
      >
        <header className="win-head bk-head">
          <div className="bk-head-text">
            <p className="bk-kicker">{kSide ? "I asked" : "Blake asked"}</p>
            <h2 className="win-title">{item.title}</h2>
          </div>
          <button ref={closeRef} type="button" className="icon-btn icon-btn--bare" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </header>

        <div className="win-body">
          {(item.notes || hasFiles) && (
            <div className="bk-part">
              {item.notes && <p className="bk-notes">{item.notes}</p>}
              {hasFiles && (
                <>
                  <p className="bk-label">{kSide ? "Files with the ask" : "His files"}</p>
                  <div className="bk-chips">{theirs.map(saved)}</div>
                </>
              )}
            </div>
          )}

          {kSide ? (
            // his answer, if it has come back: the text and the files he sent
            <div className="bk-part">
              <p className="bk-label">Blake’s answer</p>
              {item.response || sentBefore.length > 0 ? (
                <div className="bk-answer">
                  {item.response && <p className="bk-notes">{item.response}</p>}
                  {sentBefore.length > 0 && <div className="bk-chips">{sentBefore.map(saved)}</div>}
                </div>
              ) : (
                <p className="win-note">{item.done ? "Checked off with no written answer." : "Nothing back from him yet."}</p>
              )}
            </div>
          ) : (
            <div className="bk-part">
              <label className="bk-label" htmlFor="blake-reply-text">Written reply</label>
              <textarea
                id="blake-reply-text" ref={taRef} className="field" rows={4}
                value={text} onChange={e => setText(e.target.value)}
                placeholder="What he needs to know"
              />
            </div>
          )}

          <div className="bk-part">
            <p className="bk-label">{kSide ? "Add files or links to the ask" : "Files or links to send back"}</p>
            {!kSide && sentBefore.length > 0 && <div className="bk-chips">{sentBefore.map(saved)}</div>}
            {queued.length > 0 && (
              <div className="bk-chips">
                {queued.map((p, i) => (
                  <Chip
                    key={i} queued
                    name={p instanceof File ? p.name : p.link.replace(/^https?:\/\//, "")}
                    url={p instanceof File ? undefined : p.link}
                    onRemove={() => setQueued(q => q.filter((_, j) => j !== i))}
                  />
                ))}
              </div>
            )}
            <AttachBox over={over} linkDraft={linkDraft} onFiles={addFiles} onLinks={addLinks} onLinkDraft={setLinkDraft} onLinkCommit={addLinkDraft} />
          </div>
        </div>

        <footer className="win-foot">
          {theirs === null && <p className="win-note" role="status">Loading files</p>}
          <div className="pair">
            {kSide ? (
              <>
                {!item.done && (
                  <button type="button" className="btn" onClick={() => submit(true)} disabled={busy}>Check off</button>
                )}
                <button
                  type="button"
                  className={queued.length ? "btn btn--primary" : "btn"}
                  onClick={() => (queued.length ? submit(false) : onClose())}
                  disabled={busy} aria-busy={busy || undefined}
                >{busy ? "Sending" : queued.length ? `Attach ${queued.length}` : "Close"}</button>
              </>
            ) : (
              <>
                <button type="button" className="btn" onClick={() => submit(true)} disabled={busy}>
                  {item.done ? "Keep it checked off" : "Check off only"}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => submit(false)}
                  disabled={busy || (!text.trim() && queued.length === 0)} aria-busy={busy || undefined}
                >{busy ? "Sending" : "Send and check off"}</button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

// Everything on Blake's loose shelf, with a way to take a wrong upload back.
export function BlakeShelfModal({ onClose, onNotice, onRemoved }: { onClose: () => void; onNotice: (msg: string) => void; onRemoved: () => void }) {
  const [files, setFiles] = useState<BlakeFile[] | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/blake/files", { cache: "no-store" })
      .then(r => r.ok ? r.json() : { files: [] })
      .then(d => { if (live) setFiles(d.files || []); })
      .catch(() => { if (live) setFiles([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  const remove = async (f: BlakeFile) => {
    if (armed !== f.id) { setArmed(f.id); return; }
    setArmed(null);
    setFiles(l => (l || []).filter(x => x.id !== f.id));
    if (await removeBlakeAttachment(f.id)) { onRemoved(); onNotice(`Removed ${f.name} from Blake’s shelf`); }
    else onNotice(`${f.name} was not removed. Open the shelf again to retry.`);
  };
  const when = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  return (
    <div className="scrim" role="presentation" onClick={onClose}>
      <div
        role="dialog" aria-label="Blake’s shelf"
        className="win win--narrow bk-win"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
      >
        <header className="win-head">
          <h2 className="win-title">Blake’s shelf</h2>
          {files && files.length > 0 ? <span className="bk-count">{files.length}</span> : null}
          <button autoFocus type="button" className="icon-btn icon-btn--bare" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </header>
        <div className="win-body">
          {files === null ? (
            <div className="bk-part"><p className="win-note" role="status">Loading the shelf</p></div>
          ) : files.length === 0 ? (
            <div className="bk-part"><p className="bk-empty">Nothing on his shelf. Drop files or links on the Blake box to put some there.</p></div>
          ) : (
            <div className="win-list bk-list">
              {files.map(f => {
                const isArmed = armed === f.id;
                return (
                  <div key={f.id} className="win-row bk-file">
                    {f.kind === "image" ? (
                      <img className="bk-thumb" src={f.url} alt="" />
                    ) : (
                      <span className="bk-thumb" aria-hidden>{f.kind === "link" ? <Icon name="out" size={14} /> : <FileGlyph size={14} />}</span>
                    )}
                    <a className="bk-file-name" href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a>
                    <span className="fig">{when(f.created)}</span>
                    <button
                      type="button"
                      className={isArmed ? "btn bk-armed" : "btn btn--danger"}
                      onClick={() => remove(f)}
                      aria-label={isArmed ? `Confirm removing ${f.name}` : `Remove ${f.name}`}
                    >{isArmed ? "Confirm" : "Remove"}</button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <footer className="win-foot">
          <p className="win-note">Removing a file or a link takes it off his page and out of storage.</p>
        </footer>
      </div>
    </div>
  );
}

// Compose window for asking Blake for something: a title, optional details,
// and any files or links to go with it, all before it leaves.
export function BlakeAskModal({ onClose, onSend }: {
  onClose: () => void;
  onSend: (title: string, notes: string, files: File[], links: string[]) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [queued, setQueued] = useState<Pending[]>([]);
  const [linkDraft, setLinkDraft] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { titleRef.current?.focus(); }, []);

  const addFiles = (list: FileList | File[]) => { const picked: Pending[] = Array.from(list); setQueued(q => [...q, ...picked]); };
  const addLinks = (links: string[]) => { if (links.length) setQueued(q => [...q, ...links.map(link => ({ link }))]); };
  const addLinkDraft = () => {
    const l = linkDraft.trim();
    if (!/^https?:\/\//i.test(l)) return;
    addLinks([l]); setLinkDraft("");
  };
  const canSend = !!title.trim() && !busy;
  const send = async () => {
    if (!canSend) return;
    setBusy(true);
    try {
      const files = queued.filter((p): p is File => p instanceof File);
      const links = queued.filter((p): p is { link: string } => !(p instanceof File)).map(p => p.link);
      await onSend(title.trim(), notes.trim(), files, links);
    } finally { setBusy(false); }
  };

  return (
    <div className="scrim" role="presentation" onClick={onClose}>
      <div
        role="dialog" aria-label="Ask Blake"
        className={over ? "win win--narrow bk-win is-over" : "win win--narrow bk-win"}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        onDragOver={e => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); if (!over) setOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={e => {
          const droppedFiles = e.dataTransfer.types.includes("Files");
          const links = droppedFiles ? [] : linksFromDrop(e.dataTransfer);
          if (!droppedFiles && !links.length) { setOver(false); return; }
          e.preventDefault(); setOver(false);
          if (droppedFiles) addFiles(e.dataTransfer.files); else addLinks(links);
        }}
      >
        <header className="win-head">
          <h2 className="win-title">Ask Blake</h2>
          <button type="button" className="icon-btn icon-btn--bare" onClick={onClose} aria-label="Close"><Icon name="close" size={14} /></button>
        </header>

        <div className="win-body">
          <div className="bk-part">
            <label className="bk-label" htmlFor="blake-ask-title">What do you need from him?</label>
            <input
              id="blake-ask-title" ref={titleRef} className="field bk-field-title"
              value={title} onChange={e => setTitle(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); send(); } }}
              placeholder="Send me the signed lease"
            />
            <label className="bk-label" htmlFor="blake-ask-notes">Details (optional)</label>
            <textarea
              id="blake-ask-notes" className="field" rows={3}
              value={notes} onChange={e => setNotes(e.target.value)}
              placeholder="Which one, where it is, by when"
            />
          </div>

          <div className="bk-part">
            <p className="bk-label">Files or links to go with it</p>
            {queued.length > 0 && (
              <div className="bk-chips">
                {queued.map((p, i) => (
                  <Chip
                    key={i} queued
                    name={p instanceof File ? p.name : p.link.replace(/^https?:\/\//, "")}
                    onRemove={() => setQueued(q => q.filter((_, j) => j !== i))}
                  />
                ))}
              </div>
            )}
            <AttachBox over={over} linkDraft={linkDraft} onFiles={addFiles} onLinks={addLinks} onLinkDraft={setLinkDraft} onLinkCommit={addLinkDraft} />
          </div>
        </div>

        <footer className="win-foot">
          <div className="pair">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn--primary" onClick={send} disabled={!canSend} aria-busy={busy || undefined}>
              {busy ? "Sending" : queued.length ? `Send with ${queued.length} attached` : "Send to Blake"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
