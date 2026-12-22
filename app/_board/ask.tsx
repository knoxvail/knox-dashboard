"use client";

import { useEffect, useState, useRef, memo } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./kit";
import type { Task, Project, ActionItem, Goal, BlakeItem } from "./kit";

// A compact live snapshot of the board that rides along with every ask-box
// question, so answers know what's actually on the plate right now. Same
// Notion state the morning Cowork run works from, read at ask time.
export function buildBoardDigest(args: {
  actions: ActionItem[]; shortTerm: Project[]; longTerm: Project[];
  clients: Task[]; goals: Goal[]; brief: string; blake?: BlakeItem[];
}): string {
  const t = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const lines: string[] = [];
  if (args.actions.length) {
    lines.push("TODAY:");
    args.actions.slice(0, 6).forEach((a, i) => lines.push(`${i + 1}. ${t(a.title)}${a.done ? " (done)" : ""}`));
  }
  const high = args.shortTerm.filter(p => p.priority);
  const rest = args.shortTerm.filter(p => !p.priority);
  if (high.length) lines.push("HIGH PRIORITY: " + high.slice(0, 8).map(p => t(p.title, 60)).join("; "));
  if (rest.length) lines.push("SHORT TERM: " + rest.slice(0, 12).map(p => t(p.title, 60)).join("; "));
  if (args.longTerm.length) {
    lines.push("PROJECTS:");
    args.longTerm.slice(0, 10).forEach(p => {
      const done = p.items.filter(i => i.checked).length;
      lines.push(`- ${t(p.title, 70)}${p.under && p.under !== "none" ? `, under ${t(p.under, 60)}` : ""}${p.items.length ? ` (${done}/${p.items.length} checked)` : ""}`);
    });
  }
  if (args.clients.length) lines.push("CLIENTS: " + args.clients.slice(0, 10).map(c => t(c.title, 50)).join("; "));
  if (args.goals.length) {
    lines.push("BIG GOALS:");
    args.goals.forEach(g => lines.push(`- ${t(g.title, 60)}${g.finish ? `, done when: ${t(g.finish, 140)}` : ""}${g.notes ? ` (${t(g.notes, 110)})` : ""}`));
  }
  if (args.brief) lines.push("HOW IT FITS TOGETHER: " + t(args.brief, 400));
  const blakeAsks = (args.blake || []).filter(b => !b.done && b.side !== "K");
  const knoxAsks = (args.blake || []).filter(b => !b.done && b.side === "K");
  if (blakeAsks.length) lines.push("BLAKE (his dad) ASKED KNOX FOR: " + blakeAsks.slice(0, 10).map(b => t(b.title, 60)).join("; "));
  if (knoxAsks.length) lines.push("KNOX IS WAITING ON BLAKE FOR: " + knoxAsks.slice(0, 10).map(b => t(b.title, 60)).join("; "));
  return lines.join("\n").slice(0, 5500);
}

export type AskMessage = { role: "user" | "claude"; text: string };

// The ask box: a button in the last cell of the board's foot that opens a
// panel over the board, wired to /api/ask. The key comes from the server env
// when deployed; failing that one is pasted here once and stays in
// localStorage. The panel is drawn at the end of the document, so the foot
// cannot clip it and it is always placed against the window.
export const AskClaude = memo(function AskClaude({ digestRef }: { digestRef: React.MutableRefObject<string> }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<AskMessage[]>(() => {
    try { return JSON.parse(sessionStorage.getItem("knox-ask-chat") || "[]"); } catch { return []; }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [needKey, setNeedKey] = useState<null | "no_key" | "bad_key">(null);
  const [keyDraft, setKeyDraft] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try { sessionStorage.setItem("knox-ask-chat", JSON.stringify(msgs.slice(-40))); } catch {}
    const sc = scrollRef.current;
    if (sc) sc.scrollTop = sc.scrollHeight;
  }, [msgs]);

  useEffect(() => {
    if (open) taRef.current?.focus();
  }, [open]);

  // click anywhere off the panel closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const tgt = e.target as Node;
      if (panelRef.current?.contains(tgt) || btnRef.current?.contains(tgt)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const send = async () => {
    const q = input.trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    setNeedKey(null);
    const base = [...msgs, { role: "user" as const, text: q }];
    setMsgs([...base, { role: "claude", text: "" }]);
    const appendLast = (chunk: string) => setMsgs(prev => {
      const next = prev.slice();
      const last = next[next.length - 1];
      if (last?.role === "claude") next[next.length - 1] = { ...last, text: last.text + chunk };
      return next;
    });
    try {
      let storedKey = "";
      try { storedKey = localStorage.getItem("knox-ask-key") || ""; } catch {}
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(storedKey ? { "x-ask-key": storedKey } : {}) },
        body: JSON.stringify({
          messages: base.slice(-20).map(m => ({ role: m.role === "claude" ? "assistant" : "user", content: m.text })),
          digest: digestRef.current,
        }),
      });
      if (!res.ok) {
        let err = "";
        try { err = (await res.json())?.error || ""; } catch {}
        if (err === "no_key" || err === "bad_key") {
          setNeedKey(err);
          setMsgs(base); // drop the empty slot; the question stays for retry after the key lands
        } else {
          appendLast(res.status === 429 ? "Too many questions at once. Wait a few seconds, then ask again." : "The question did not go through. Ask it again.");
        }
      } else if (res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (let r = await reader.read(); !r.done; r = await reader.read()) appendLast(dec.decode(r.value, { stream: true }));
      }
    } catch {
      appendLast("The question did not go through. Ask it again.");
    } finally {
      setBusy(false);
      taRef.current?.focus();
    }
  };

  const saveKey = () => {
    const k = keyDraft.trim();
    if (!k) return;
    try { localStorage.setItem("knox-ask-key", k); } catch {}
    setKeyDraft("");
    setNeedKey(null);
    taRef.current?.focus();
  };
  const badKey = needKey === "bad_key";

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="btn ask-trigger"
        aria-label={open ? "Close the ask box" : "Ask Claude"}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      ><Icon name="spark" size={14} />Ask Claude</button>

      {open && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Ask Claude"
          className="ask-panel"
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        >
          <header className="win-head">
            <h2 className="win-title">Ask Claude</h2>
            <button
              type="button"
              className="btn btn--bare"
              onClick={() => { setNeedKey(k => (k ? null : "no_key")); }}
              aria-label="Set the API key"
            >API key</button>
            {msgs.length > 0 && (
              <button type="button" className="btn btn--bare" onClick={() => setMsgs([])} aria-label="Clear the conversation">Clear</button>
            )}
            <button type="button" className="icon-btn icon-btn--bare" onClick={() => setOpen(false)} aria-label="Close"><Icon name="close" size={14} /></button>
          </header>

          {/* a transcript: each question marked at its left, its answer under it */}
          <div ref={scrollRef} className="ask-log">
            {msgs.length === 0 && (
              <p className="ask-empty">Ask anything. It can see everything on the board.</p>
            )}
            {msgs.map((m, i) => m.role === "user" ? (
              <div key={i} className="ask-q">
                <span className="ask-q-mark"><Icon name="right" size={12} /></span>
                <p>{m.text}</p>
              </div>
            ) : (
              <p key={i} className="ask-a">
                {m.text || (busy && i === msgs.length - 1 ? <span className="ask-wait">Thinking</span> : "")}
              </p>
            ))}
          </div>

          {needKey && (
            <div className="ask-key">
              <p className={badKey ? "win-err" : "win-note"}>
                {badKey ? "That key was rejected. Paste a working one." : "Paste an Anthropic API key. It is kept in this browser only."}
              </p>
              <div className="ask-row">
                <input
                  type="password"
                  className="field field--mono"
                  value={keyDraft}
                  onChange={e => setKeyDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") saveKey(); }}
                  placeholder="Starts with sk-ant-"
                  aria-label="Anthropic API key"
                />
                <button type="button" className="btn" onClick={saveKey}>Save key</button>
              </div>
            </div>
          )}

          <div className="ask-compose">
            <textarea
              ref={taRef}
              className="field"
              value={input}
              rows={Math.min(4, Math.max(1, input.split("\n").length))}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
                if (e.key === "Escape") setOpen(false);
              }}
              placeholder="Ask anything"
              aria-label="Your question"
            />
            <button
              type="button"
              className="icon-btn ask-send"
              onClick={send}
              disabled={busy || !input.trim()}
              aria-label="Send"
            ><Icon name="send" size={14} /></button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
});
