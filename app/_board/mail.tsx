"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckIcon, ConnectButton, DoneButton, ExpandButton, Icon, canvasInk } from "./kit";
import type { Email } from "./kit";

// One email line: click to read it on the board, make a task from it with the
// plus, archive it with the check.
function EmailRow({ email, current, onArchive, onOpen, onMakeTask }: {
  email: Email; current: boolean; onArchive: (id: string) => void; onOpen: (email: Email) => void; onMakeTask?: (email: Email) => void;
}) {
  return (
    <div className={current ? "reveal-row mail-row is-current" : "reveal-row mail-row"}>
      <div
        role="button" tabIndex={0}
        className="mail-open"
        aria-current={current || undefined}
        onClick={() => onOpen(email)}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(email); } }}
      >
        <div className="mail-top">
          <span className="from">{email.from}</span>
          <span className="fig" style={{ flexShrink: 0 }}>{email.date}</span>
        </div>
        <p className="subject">{email.subject}</p>
      </div>
      {onMakeTask && (
        <button
          type="button"
          className="row-action icon-btn"
          aria-label={`Make a task from "${email.subject}"`}
          title="Put this in the queue as a task"
          onClick={(e) => { e.stopPropagation(); onMakeTask(email); }}
        ><Icon name="plus" size={12} /></button>
      )}
      <DoneButton label={`Archive "${email.subject}"`} onClick={() => onArchive(email.id)} />
    </div>
  );
}

// The sender's HTML goes in its own frame with no scripts. Every colour in it
// is forced to the board's, read from the page's tokens, so a message written
// for a white page stays readable on this one.
function mailDoc(html: string) {
  const C = canvasInk();
  const scheme = document.documentElement.dataset.theme === "paper" ? "light" : "dark";
  // A dark logo with nothing behind it was drawn for a white page and is lost on
  // this one, so every picture gets a hairline around its own shape.
  const edge = `drop-shadow(0 0 .5px ${C.ink2})`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="${scheme}"><base target="_blank"><style>:root{color-scheme:${scheme};}html,body{background:transparent;color:${C.ink2};margin:0;padding:16px 24px;font-family:Segoe UI,system-ui,sans-serif;font-size:16px;line-height:1.55;word-break:break-word;}
body *{color:${C.ink2} !important;background-color:transparent !important;background-image:none !important;}
body a,body a *{color:${C.accent2} !important;}
img{max-width:100%;height:auto;filter:${edge} ${edge} ${edge};}table{max-width:100%!important;}blockquote{border-left:2px solid ${C.rule3};margin:0 0 0 4px;padding-left:12px;}pre{white-space:pre-wrap;}</style></head><body>${html}</body></html>`;
}

// A message's pictures travel beside it, and the frame, which has no way in to
// this site, cannot ask for them. So they are fetched here and written into the
// message: where its text places them, or at the end when it has no place for one.
type Picture = { id: string; cid: string; name: string };

async function pictureUrl(source: string, message: string, picture: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/${source}?content=${encodeURIComponent(message)}&picture=${encodeURIComponent(picture)}`);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((done) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = () => done(null);
      reader.readAsDataURL(blob);
    });
  } catch { return null; }
}

const plain = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

// `urls` is empty while the pictures are on their way: the text goes up without
// them, and without the browser's mark for a broken one.
function withPictures(html: string, text: string, pictures: Picture[], urls: (string | null)[]) {
  const nameOf = (cid: string) => { try { return decodeURIComponent(cid).toLowerCase(); } catch { return cid.toLowerCase(); } };
  const placed = new Set<Picture>();
  const body = html.replace(/<img\b[^>]*>/gi, tag => {
    const src = /\bsrc\s*=\s*(?:"\s*cid:([^"]*)"|'\s*cid:([^']*)'|cid:([^\s>]*))/i.exec(tag);
    if (!src) return tag;
    const name = nameOf((src[1] ?? src[2] ?? src[3]).replace(/&amp;/g, "&").trim());
    const at = pictures.findIndex(p => p.cid && nameOf(p.cid) === name);
    if (at >= 0) placed.add(pictures[at]);
    return at >= 0 && urls[at] ? tag.replace(src[0], () => `src="${urls[at]}"`) : "";
  });
  const rest = pictures.filter(p => !placed.has(p));
  const shown = rest.flatMap(p => { const url = urls[pictures.indexOf(p)]; return url ? [`<p><img src="${url}" alt="${plain(p.name)}"></p>`] : []; });
  const lost = urls.length ? [...placed, ...rest].filter(p => !urls[pictures.indexOf(p)]).length : 0;
  const note = lost ? `<p>${lost === 1 ? "One picture" : `${lost} pictures`} did not load. Open the message in Gmail to see ${lost === 1 ? "it" : "them"}.</p>` : "";
  if (!html.trim()) return shown.length || note ? `<div style="white-space:pre-wrap">${plain(text)}</div>${shown.join("")}${note}` : "";
  return body + shown.join("") + note;
}

// One message, read in place: its head, its body, and a reply box under it.
function MailRead({ source, email }: { source: "gmail" | "zoho"; email: Email }) {
  const [state, setState] = useState<{ loading: boolean; err: boolean; html?: string; text?: string; link?: string }>({ loading: true, err: false });
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [replyErr, setReplyErr] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    setState({ loading: true, err: false });
    fetch(`/api/${source}?content=${encodeURIComponent(email.id)}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(async d => {
        const pictures: Picture[] = Array.isArray(d.pictures) ? d.pictures : [];
        const show = (urls: (string | null)[]) => {
          if (!cancel) setState({ loading: false, err: false, html: withPictures(d.html || "", d.text || "", pictures, urls), text: d.text, link: d.link });
        };
        if (cancel || !pictures.length) return show([]);
        // They are in within a moment as a rule, and the message goes up whole.
        // When they take longer the text goes first and they follow.
        const all = Promise.all(pictures.map(p => pictureUrl(source, email.id, p.id)));
        const soon = await Promise.race([all, new Promise<null>(r => setTimeout(() => r(null), 1200))]);
        show(soon || []);
        if (!soon) show(await all);
      })
      .catch(() => { if (!cancel) setState({ loading: false, err: true }); });
    return () => { cancel = true; };
  }, [source, email.id]);

  const link = state.link || email.link;
  const hasHtml = !!state.html && state.html.trim().length > 0;
  const hasText = !!state.text && state.text.trim().length > 0;
  const doc = useMemo(() => (hasHtml ? mailDoc(state.html!) : ""), [hasHtml, state.html]);

  const sendReply = async () => {
    if (!replyText.trim() || sending) return;
    setSending(true); setReplyErr(null);
    try {
      const res = await fetch(`/api/${source}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", id: email.id, body: replyText }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) { setSent(true); setReplying(false); setReplyText(""); }
      else if (d.needsReconnect) setReplyErr("Gmail needs to be connected again before it can send. Connect it, then try the reply again.");
      else setReplyErr("The reply did not send. Try it again.");
    } catch { setReplyErr("The reply did not send. Try it again."); }
    setSending(false);
  };

  return (
    <section className="mail-read" aria-label={email.subject}>
      <header className="mail-read-head">
        <h3 className="subject">{email.subject}</h3>
        <p className="from">{email.from}{email.date ? `, ${email.date}` : ""}</p>
      </header>
      <div className="mail-read-body">
        {state.loading ? (
          <p className="mail-blank">Loading the message.</p>
        ) : hasHtml ? (
          <iframe title="Message" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} />
        ) : hasText ? (
          <pre>{state.text}</pre>
        ) : (
          <p className="mail-blank">{state.err ? "This message did not load." : "There is no preview for this message."} Open it in Gmail from the link below.</p>
        )}
      </div>
      <footer className="mail-read-foot">
        {replying && (
          <>
            <textarea
              className="field" autoFocus rows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              // nothing written: a press elsewhere puts the box away
              onBlur={(e) => { if (!replyText.trim() && !e.currentTarget.closest("footer")?.contains(e.relatedTarget as Node)) { setReplying(false); setReplyErr(null); } }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendReply(); }
                if (e.key === "Escape") { e.stopPropagation(); setReplying(false); setReplyText(""); setReplyErr(null); }
              }}
              placeholder="Enter sends. Shift and Enter starts a new line."
              aria-label={`Reply to ${email.from}`}
              style={{ resize: "vertical" }}
            />
            {replyErr && <span className="err" role="alert">{replyErr}</span>}
          </>
        )}
        <div className="row">
          <a className="btn btn--bare" href={link} target="_blank" rel="noopener noreferrer">Open in Gmail<Icon name="out" size={12} /></a>
          {replying ? (
            <span className="pair">
              <button type="button" className="btn" onClick={() => { setReplying(false); setReplyText(""); setReplyErr(null); }}>Cancel</button>
              <button type="button" className="btn btn--primary" onClick={sendReply} disabled={sending || !replyText.trim()} aria-busy={sending || undefined}>{sending ? "Sending" : "Send reply"}</button>
            </span>
          ) : sent ? (
            <span className="ok" role="status">Reply sent <CheckIcon size={11} /></span>
          ) : (
            <button type="button" className="btn" onClick={() => setReplying(true)}><Icon name="reply" size={13} />Reply</button>
          )}
        </div>
      </footer>
    </section>
  );
}

// What is known about the inbox: nothing yet, that it is open, that nobody is
// signed in, or that it did not answer.
export type MailState = "loading" | "in" | "out" | "down";

// Mail on the board: the inbox as a short list. Opened, the list keeps the
// left and the chosen message is read, and answered, on the right.
export function MailPane({ open, onToggle, state, emails, onArchive, onMakeTask }: {
  open: boolean; onToggle: () => void; state: MailState; emails: Email[];
  onArchive: (id: string) => void; onMakeTask: (email: Email) => void;
}) {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const current = emails.find(e => e.id === currentId) ?? emails[0] ?? null;

  const list = state === "loading" ? (
    <div className="pane-body" aria-busy="true">
      {Array.from({ length: 6 }, (_, i) => <div key={i} className="mail-row skeleton" aria-hidden />)}
    </div>
  ) : state === "down" ? (
    <div className="pane-body"><p className="pane-empty">Gmail did not answer. It is tried again every few minutes.</p></div>
  ) : state === "out" ? (
    <ConnectButton href="/api/gmail/login" label="Connect Gmail" what="Not connected. The work inbox shows here." />
  ) : emails.length === 0 ? (
    <div className="pane-body"><p className="pane-empty">Inbox clear.</p></div>
  ) : (
    <div className="pane-body">
      {emails.map(email => (
        <EmailRow
          key={email.id}
          email={email}
          current={open && current?.id === email.id}
          onArchive={onArchive}
          onOpen={(e) => { setCurrentId(e.id); if (!open) onToggle(); }}
          onMakeTask={onMakeTask}
        />
      ))}
    </div>
  );

  return (
    <section className={open ? "pane is-open" : "pane"} data-pane="mail" aria-label="Mail">
      <header className="pane-head">
        <h2>Mail</h2>
        <div className="side">
          {state === "in" ? <span className="fig">{emails.length}</span> : null}
          <ExpandButton name="mail" open={open} onToggle={onToggle} />
        </div>
      </header>
      {open ? (
        <div className="mail">
          <div className="mail-list">{list}</div>
          {current
            ? <MailRead key={current.id} source="gmail" email={current} />
            : <p className="mail-blank">{state === "in" ? "Nothing to read." : state === "out" ? "Connect Gmail to read mail here." : ""}</p>}
        </div>
      ) : list}
    </section>
  );
}
