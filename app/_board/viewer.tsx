"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, useClickOut } from "./kit";
import type { BucketFile, BucketItem } from "./kit";

// What was put in the bucket, looked at without leaving the board: a picture, a
// PDF, a clip or plain text shows itself; a note or a link reads whole; anything
// else opens in its own program. Escape or a press off it closes it, and the
// arrow keys go through what came in together.

const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? "";
const MAX_TEXT = 200_000; // characters of a text file put on the page
type Look = "image" | "link" | "pdf" | "video" | "audio" | "text" | "other";
const lookOf = (f: BucketFile): Look => {
  if (f.kind !== "file") return f.kind;
  const e = ext(f.name);
  if (e === "pdf") return "pdf";
  if (/^(mp4|webm|mov|m4v)$/.test(e)) return "video";
  if (/^(mp3|m4a|wav|ogg)$/.test(e)) return "audio";
  if (/^(txt|csv|md|log|json)$/.test(e)) return "text";
  return "other";
};

// A PDF or a text file is fetched and shown from here, never as a page of its
// own, so nothing in it can act as one.
function Fetched({ file, as }: { file: BucketFile; as: "pdf" | "text" }) {
  const [got, setGot] = useState<{ url?: string; text?: string; failed?: boolean }>({});
  useEffect(() => {
    let off = false, url = "";
    setGot({});
    (async () => {
      try {
        const r = await fetch(file.url);
        if (!r.ok) throw new Error();
        if (as === "text") { const text = await r.text(); if (!off) setGot({ text }); return; }
        const bytes = await r.arrayBuffer();
        if (off) return;
        url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setGot({ url });
      } catch { if (!off) setGot({ failed: true }); }
    })();
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [file.url, as]);
  if (got.failed) return <p className="look-say">That file did not load. Try it in the browser.</p>;
  if (got.url) return <iframe className="look-pdf" src={got.url} title={file.name} />;
  if (got.text !== undefined) return <pre className="look-text">{got.text.slice(0, MAX_TEXT)}{got.text.length > MAX_TEXT ? "\n\nThe rest is in the file." : ""}</pre>;
  return <p className="look-say" role="status">Loading {file.name}</p>;
}

export function Viewer({ item, at, age, href, handle, onAt, onRemove, onClose }: {
  item: BucketItem; at: number; age: string;
  /** a file's address, if it is one that may be opened */
  href: (f: BucketFile) => string | null;
  /** wraps what stands for a file, so it can be dragged out */
  handle: (f: BucketFile, className: string, children: ReactNode) => ReactNode;
  onAt: (at: number) => void; onRemove: () => void; onClose: () => void;
}) {
  const files = item.files, n = files.length, file = files[Math.min(at, n - 1)] as BucketFile | undefined;
  const note = item.note.trim(), url = file ? href(file) : null, look = file && url ? lookOf(file) : null;
  const go = useCallback((by: number) => { if (n > 1) onAt((at + by + n) % n); }, [at, n, onAt]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [go, onClose]);
  const out = useClickOut(onClose);
  const big = look === "image" || look === "pdf" || look === "video" || look === "text";

  return createPortal(
    <div className="scrim" {...out}>
      <div role="dialog" aria-modal="true" aria-label={file?.name ?? "Note"} className={`win look${big ? " look--big" : ""}`}>
        <div className="win-head">
          <h2 className="win-title look-name">{file ? file.name : "Note"}</h2>
          <span className="look-age">{age}</span>
          <button type="button" autoFocus className="icon-btn icon-btn--bare" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        {note && <p className="look-note">{note}</p>}
        {file && (
          <div className="look-stage" data-look={look ?? "other"}>
            {look === "image" && handle(file, "look-pic", <img src={url!} alt={file.name} draggable={false} />)}
            {(look === "pdf" || look === "text") && <Fetched key={file.id} file={file} as={look} />}
            {look === "video" && <video key={file.id} src={url!} controls />}
            {look === "audio" && <audio key={file.id} src={url!} controls />}
            {look === "link" && <p className="look-say look-link">{url}</p>}
            {(look === "other" || !look) && <p className="look-say">{url ? "This kind of file opens in its own program. Drag it out, or open it." : "This one has no address to open."}</p>}
          </div>
        )}
        <div className="win-foot">
          <div className="pair">
            {n > 1 && (
              <>
                <button type="button" className="icon-btn" aria-label="The one before" onClick={() => go(-1)}><Icon name="left" /></button>
                <span className="look-count">{at + 1} of {n}</span>
                <button type="button" className="icon-btn" aria-label="The next one" onClick={() => go(1)}><Icon name="right" /></button>
              </>
            )}
            {file && url && look !== "link" && handle(file, "btn look-drag", "Drag it out")}
          </div>
          <div className="pair">
            <button type="button" className="btn btn--bare" onClick={onRemove}>Remove</button>
            {url && <a className="btn" href={url} target="_blank" rel="noopener noreferrer">{look === "link" ? "Open the link" : "Open in the browser"}<Icon name="out" size={12} /></a>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
