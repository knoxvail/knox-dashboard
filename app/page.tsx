"use client";

import { useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef, forwardRef, useImperativeHandle, memo } from "react";
import { createPortal } from "react-dom";

// useLayoutEffect on the client, useEffect on the server (avoids the SSR warning
// while still measuring/positioning before paint in the browser).
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

type Task = { id: string; title: string; order?: number | null; notes?: string; rating?: number | null };
type ChecklistItem = { id: string; text: string; checked: boolean }; // id = Notion BLOCK id
type Project = { id: string; title: string; items: ChecklistItem[]; priority?: boolean; order?: number | null; notes?: string; links?: string }; // id = Notion PAGE id
type SavedLink = { label: string; url: string };
// An action item written by the Cowork routine: a headline, a one-line why, and
// a full plan (its Notion page body) rendered in the same notes format.
type ActionItem = { id: string; title: string; notes?: string; plan?: string; links?: string; scratch?: string; order?: number | null; done?: boolean; status?: string };
// A big goal (Notion row, Type = "Goal"): Percent 0–100 plus a one-line "how
// it's going" in Notes. Maintained by the morning routine, nudgeable by hand.
type Goal = { id: string; title: string; notes?: string; percent: number; order?: number | null };
// one of Blake's requests (Dashboard = "Blake" in the tasks DB), added from his
// app; `response` is Knox's written reply, kept in the row's Response property
type BlakeItem = { id: string; title: string; notes?: string; done: boolean; response?: string; side?: "B" | "K"; created?: string };
type BlakeFile = { id: string; name: string; url: string; kind: "image" | "file" | "link"; created?: string };
// something queued to go to Blake before it is sent: a picked file or a pasted link
type Pending = File | { link: string };
type Verse = { ref: string; text: string };
type Email = { id: string; from: string; subject: string; date: string; link: string };
type Event = { id: string; title: string; displayDate: string; displayTime: string; type: string; editDate?: string; editTime?: string };
type NowPlaying = {
  connected: boolean; expired?: boolean; playing?: boolean;
  track?: string; artist?: string; album?: string;
  albumArt?: string; progress?: number; duration?: number;
};
type Playlist = { id: string; name: string; uri: string; image?: string };

// Glowy waves background — thin, subtle mouse-reactive lines kept up in the
// clock/time band so they don't read as being over the panel text.
function GlowyWaves() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mouse = useRef({ x: 0, y: 0 });
  const target = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, time = 0, raf = 0, baseY = 0;

    // thin waves kept up in the clock/time band (small amplitudes so they never
    // reach down over the panel text below)
    const waves = [
      { offset: 0, amplitude: 46, frequency: 0.003, color: "rgb(228,228,228)", opacity: 0.17 },
      { offset: Math.PI / 2, amplitude: 60, frequency: 0.0026, color: "rgb(200,200,200)", opacity: 0.14 },
      { offset: Math.PI, amplitude: 38, frequency: 0.0034, color: "rgb(180,180,180)", opacity: 0.12 },
      { offset: Math.PI * 1.5, amplitude: 52, frequency: 0.0022, color: "rgb(165,165,165)", opacity: 0.10 },
      { offset: Math.PI * 2, amplitude: 34, frequency: 0.004, color: "rgb(214,214,214)", opacity: 0.085 },
    ];

    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const influenceRadius = prefersReduced ? 180 : 300;
    const mouseInfluence = prefersReduced ? 8 : 34;
    const smoothing = prefersReduced ? 0.04 : 0.1;

    const resize = () => {
      const de = document.documentElement;
      w = de.clientWidth || window.innerWidth;
      h = de.clientHeight || window.innerHeight;
      if (w < 2) w = 1280; // guard against bad viewport-width reads
      if (h < 2) h = 800;
      canvas.width = w * dpr; canvas.height = h * dpr;
      canvas.style.width = w + "px"; canvas.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      baseY = Math.min(h * 0.15, 150); // up near the time, clear of the panels
      mouse.current = { x: w / 2, y: baseY };
      target.current = { x: w / 2, y: baseY };
    };
    resize();
    window.addEventListener("resize", resize);

    const onMove = (e: MouseEvent) => { target.current = { x: e.clientX, y: e.clientY }; };
    const onLeave = () => { target.current = { x: w / 2, y: baseY }; };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mouseleave", onLeave);

    const drawWave = (wave: typeof waves[number]) => {
      ctx.save();
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) {
        const dx = x - mouse.current.x;
        const dy = baseY - mouse.current.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const influence = Math.max(0, 1 - dist / influenceRadius);
        const mouseEffect = influence * mouseInfluence * Math.sin(time * 0.001 + x * 0.01 + wave.offset);
        const y = baseY
          + Math.sin(x * wave.frequency + time * 0.002 + wave.offset) * wave.amplitude
          + Math.sin(x * wave.frequency * 0.4 + time * 0.003) * (wave.amplitude * 0.45)
          + mouseEffect;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = wave.color;
      ctx.globalAlpha = wave.opacity;
      ctx.shadowBlur = 16;
      ctx.shadowColor = wave.color;
      ctx.stroke();
      ctx.restore();
    };

    const animate = () => {
      time += 1;
      mouse.current.x += (target.current.x - mouse.current.x) * smoothing;
      mouse.current.y += (target.current.y - mouse.current.y) * smoothing;
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      waves.forEach(drawWave);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ position: "fixed", inset: 0, zIndex: 0, pointerEvents: "none" }}
    />
  );
}

// One email line — click to read it in the dashboard; archive with the ✓.
function EmailRow({ email, onArchive, onOpen, onMakeTask }: { email: Email; onArchive: (id: string) => void; onOpen: (email: Email) => void; onMakeTask?: (email: Email) => void }) {
  return (
    <div className="reveal-row" style={{ borderBottom: "1px solid #1e1e1e", padding: "9px 0", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8, transition: "border-color 0.2s" }}
      onMouseEnter={e => (e.currentTarget.style.borderBottomColor = "#555")}
      onMouseLeave={e => (e.currentTarget.style.borderBottomColor = "#1e1e1e")}
    >
      <div role="button" tabIndex={0}
        onClick={() => onOpen(email)}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(email); } }}
        style={{ minWidth: 0, flex: 1, cursor: "pointer" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 2 }}>
          <span style={{ fontSize: 12, color: "#d8d8d8", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "70%" }}>{email.from}</span>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#808080", flexShrink: 0 }}>{email.date}</span>
        </div>
        <p style={{ margin: 0, fontSize: 12, color: "#808080", lineHeight: 1.4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{email.subject}</p>
      </div>
      {onMakeTask && (
        <button
          className="row-action"
          aria-label={`Make a task from "${email.subject}"`}
          title="Make a Short Term task from this email"
          onClick={(e) => { e.stopPropagation(); onMakeTask(email); }}
          style={{
            background: "#1e1e1e", border: "1px solid #505050", borderRadius: 3, cursor: "pointer",
            color: "#aaa", lineHeight: 1, padding: "4px 7px", flexShrink: 0, fontSize: 13,
            display: "flex", alignItems: "center", justifyContent: "center",
            transition: "color 0.15s, border-color 0.15s",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.color = "#fff"; e.currentTarget.style.borderColor = "#aaa"; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = "#aaa"; e.currentTarget.style.borderColor = "#505050"; }}
        ><span aria-hidden style={{ lineHeight: 1 }}>+</span></button>
      )}
      <DoneButton onClick={() => onArchive(email.id)} />
    </div>
  );
}

// Reads a single email inside the dashboard (sandboxed iframe for HTML, no
// scripts) with a link out to the original message.
function EmailReader({ source, email, onClose }: { source: "gmail" | "zoho"; email: Email; onClose: () => void }) {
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
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { if (!cancel) setState({ loading: false, err: false, html: d.html, text: d.text, link: d.link }); })
      .catch(() => { if (!cancel) setState({ loading: false, err: true }); });
    return () => { cancel = true; };
  }, [source, email.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const link = state.link || email.link;
  const hasHtml = !!state.html && state.html.trim().length > 0;
  const hasText = !!state.text && state.text.trim().length > 0;

  const sendReply = async () => {
    if (!replyText.trim()) return;
    setSending(true); setReplyErr(null);
    try {
      const res = await fetch(`/api/${source}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", id: email.id, body: replyText }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) { setSent(true); setReplying(false); setReplyText(""); }
      else if (d.needsReconnect) setReplyErr("Reconnect Gmail (Triad) to grant send permission, then try again.");
      else setReplyErr("Couldn’t send the reply.");
    } catch { setReplyErr("Couldn’t send the reply."); }
    setSending(false);
  };

  // wrap the email HTML in a dark base document so it matches the theme
  const darkDoc = (html: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><base target="_blank"><style>:root{color-scheme:dark;}html,body{background:#0e1014;color:#e6e6e6;margin:0;padding:14px 16px;font-family:-apple-system,'DM Sans',Segoe UI,sans-serif;font-size:14px;line-height:1.55;word-break:break-word;}
/* Force every bit of the sender's text to a readable light color and strip their
   own (usually white) backgrounds, so black-on-white email content can't turn
   invisible on the dark reader. Overrides inline styles + bgcolor/color attrs. */
body *{color:#e6e6e6 !important;background-color:transparent !important;background-image:none !important;}
body a,body a *{color:#9fc0ff !important;}
img{max-width:100%;height:auto;}table{max-width:100%!important;}blockquote{border-left:2px solid #3a3a3a;margin:0 0 0 4px;padding-left:12px;}pre{white-space:pre-wrap;}</style></head><body>${html}</body></html>`;

  const btnSolid: React.CSSProperties = { background: "#1e1e1e", border: "1px solid #505050", color: "#ddd", fontSize: 11, padding: "5px 14px", borderRadius: 3, cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase" };
  const btnGhost: React.CSSProperties = { background: "none", border: "1px solid #333", color: "#9a9a9a", fontSize: 11, padding: "5px 12px", borderRadius: 3, cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase" };

  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: 9000, display: "grid", placeItems: "center", fontFamily: "'DM Sans', sans-serif", animation: "fadeIn 0.18s ease-out" }}>
      <div role="dialog" aria-modal="true" aria-label={email.subject}
        style={{ width: "min(680px, 94vw)", height: "min(80vh, 820px)", background: "rgba(12,14,18,0.96)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", border: "1px solid #3a3a3a", borderRadius: 6, display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,0.7)", overflow: "hidden", animation: "modalIn 0.2s ease-out" }}>
        <div style={{ padding: "16px 18px 12px", borderBottom: "1px solid #242424", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 15, color: "#e8e8e8", fontWeight: 500, lineHeight: 1.35, wordBreak: "break-word" }}>{email.subject}</p>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "#9a9a9a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{email.from}{email.date ? ` · ${email.date}` : ""}</p>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 18, lineHeight: 1, padding: 0, flexShrink: 0 }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {state.loading ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#808080", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: "0.12em" }}>LOADING…</div>
          ) : hasHtml ? (
            <iframe title="Email content" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={darkDoc(state.html!)} style={{ flex: 1, width: "100%", border: "none", background: "#0e1014" }} />
          ) : hasText ? (
            <pre style={{ flex: 1, margin: 0, padding: "16px 18px", overflow: "auto", color: "#cfcfcf", fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "'DM Sans', sans-serif" }}>{state.text}</pre>
          ) : (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
              <p style={{ color: "#808080", fontSize: 13, textAlign: "center" }}>{state.err ? "Couldn’t load this message. " : "No preview available. "}Open the original below.</p>
            </div>
          )}
        </div>
        <div style={{ padding: "10px 18px", borderTop: "1px solid #242424", display: "flex", flexDirection: "column", gap: 8 }}>
          {replying && (
            <>
              <textarea autoFocus value={replyText} onChange={(e) => setReplyText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendReply(); } }}
                placeholder={`Reply to ${email.from}… (Enter to send, Shift+Enter for a new line)`} rows={4}
                style={{ width: "100%", boxSizing: "border-box", background: "#1a1a1a", border: "1px solid #333", color: "#ddd", fontSize: 13, padding: "8px 10px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 4, resize: "vertical", lineHeight: 1.5 }} />
              {replyErr && <span style={{ color: "#c06464", fontSize: 11, lineHeight: 1.4 }}>{replyErr}</span>}
            </>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <a href={link} target="_blank" rel="noopener noreferrer" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: "0.12em", color: "#9a9a9a", textTransform: "uppercase", textDecoration: "none" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#e8e8e8")} onMouseLeave={(e) => (e.currentTarget.style.color = "#9a9a9a")}>Open original ↗</a>
            {replying ? (
              <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                <button onClick={() => { setReplying(false); setReplyText(""); setReplyErr(null); }} style={btnGhost}>Cancel</button>
                <button onClick={sendReply} disabled={sending || !replyText.trim()} style={{ ...btnSolid, opacity: (sending || !replyText.trim()) ? 0.5 : 1, cursor: (sending || !replyText.trim()) ? "default" : "pointer" }}>{sending ? "Sending…" : "Send"}</button>
              </div>
            ) : sent ? (
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: "0.12em", color: "#7bd88f", textTransform: "uppercase", flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 5 }}>Sent <CheckIcon size={9} /></span>
            ) : (
              <button onClick={() => setReplying(true)} style={btnSolid}>Reply</button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

function useClock() {
  const [time, setTime] = useState({ h: "", m: "", s: "", ampm: "", date: "", day: "" });
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setTime({
        // 12-hour clock, no leading zero on the hour
        h: String(now.getHours() % 12 || 12),
        m: String(now.getMinutes()).padStart(2, "0"),
        s: String(now.getSeconds()).padStart(2, "0"),
        ampm: now.getHours() < 12 ? "AM" : "PM",
        date: now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
        day: now.toLocaleDateString("en-US", { weekday: "long" }).toUpperCase(),
      });
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return time;
}

function Tag({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span style={{
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: 10,
      letterSpacing: "0.15em",
      textTransform: "uppercase" as const,
      color: accent ? "#e8e8e8" : "#808080",
    }}>{children}</span>
  );
}

function Panel({ children, style, ...rest }: { children: React.ReactNode; style?: React.CSSProperties } & Omit<React.HTMLAttributes<HTMLDivElement>, "style" | "children">) {
  return (
    <div {...rest} style={{
      // translucent so the lake's glow shows through, with a blur that turns it
      // into a soft fog behind the content rather than a sharp distraction
      background: "rgba(12,14,18,0.5)",
      backdropFilter: "blur(7px)",
      WebkitBackdropFilter: "blur(7px)",
      border: "1px solid #2a2a2a",
      position: "relative",
      padding: "18px 20px",
      overflow: "hidden",
      ...style,
    }}>
      <div style={{ position: "absolute", top: -1, left: 16, width: 32, height: 1, background: "#999" }} />
      <div style={{ position: "absolute", top: -1, left: -1, width: 10, height: 10, borderTop: "1px solid #999", borderLeft: "1px solid #999" }} />
      {children}
    </div>
  );
}

function PanelHeader({ label, right }: { label: string; right?: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
      {/* real heading for the screen-reader outline, styled to match the accent Tag */}
      <h2 style={{
        margin: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 10, fontWeight: 400,
        letterSpacing: "0.15em", textTransform: "uppercase" as const, color: "#e8e8e8",
      }}>{label}</h2>
      {right}
    </div>
  );
}

function ConnectButton({ href, label }: { href: string; label: string }) {
  return (
    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <a href={href} style={{
        display: "inline-block", padding: "8px 16px",
        border: "1px solid #444", color: "#ddd",
        fontFamily: "'JetBrains Mono', monospace", fontSize: 10,
        letterSpacing: "0.15em", textDecoration: "none", textTransform: "uppercase" as const,
        transition: "border-color 0.2s, background 0.2s",
      }}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = "#999"; (e.currentTarget as HTMLElement).style.background = "rgba(255,255,255,0.05)"; }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = "#444"; (e.currentTarget as HTMLElement).style.background = "transparent"; }}
      >{label}</a>
    </div>
  );
}

// A hairline check drawn as SVG rather than typed as a character. The ✓ glyph
// (U+2713) isn't in DM Sans, so Windows falls back to Segoe UI Emoji and it
// renders fat and colored, which reads as an emoji next to the hairline borders.
// Drawing it keeps the stroke thin at any size, and currentColor means it still
// inherits each button's existing hover color transition for free.
function CheckIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false" style={{ display: "block" }}>
      <path d="M4 12.5 9.5 18 20 6.5" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Hairline calendar, same SVG treatment as CheckIcon so the two sit together.
function CalIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false" style={{ display: "block" }}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" stroke="currentColor" strokeWidth={2.2} />
      <path d="M3.5 10.5h17M8 2.5v4M16 2.5v4" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" />
    </svg>
  );
}

function DoneButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      className="row-action"
      aria-label="Done"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        background: "#1e1e1e",
        border: "1px solid #505050",
        cursor: "pointer",
        color: "#aaa",
        padding: "4px 8px",
        flexShrink: 0,
        borderRadius: 3,
        transition: "color 0.2s, border-color 0.2s, background 0.2s, opacity 0.15s",
        lineHeight: 1,
        pointerEvents: "auto",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onMouseEnter={e => { (e.currentTarget.style.color = "#fff"); (e.currentTarget.style.borderColor = "#aaa"); (e.currentTarget.style.background = "#2a2a2a"); }}
      onMouseLeave={e => { (e.currentTarget.style.color = "#aaa"); (e.currentTarget.style.borderColor = "#505050"); (e.currentTarget.style.background = "#1e1e1e"); }}
    ><CheckIcon /></button>
  );
}

// 1–5 priority stars. Click a star to set it; click the current top star again to
// clear. stopPropagation everywhere so it never triggers the row's open/drag.
function StarRating({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hover, setHover] = useState(0);
  return (
    <div
      role="radiogroup" aria-label={`Priority ${value} of 5`}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
      onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onMouseLeave={() => setHover(0)}
      style={{ display: "flex", gap: 1, flexShrink: 0, alignItems: "center" }}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const on = (hover || value) >= n;
        return (
          <button
            key={n} type="button" aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-checked={value === n} role="radio"
            onMouseEnter={() => setHover(n)}
            onClick={(e) => { e.stopPropagation(); onChange(value === n ? 0 : n); }}
            style={{
              background: "none", border: "none", padding: "0 0.5px", cursor: "pointer", lineHeight: 1,
              fontSize: 11, color: on ? "#e8e8e8" : "#3a3a3a", transition: "color 0.12s",
            }}
          >★</button>
        );
      })}
    </div>
  );
}

function TaskItem({
  task,
  itemCount = 0,
  isEditing,
  onEdit,
  onComplete,
  onStartEdit,
  onCancelEdit,
  onOpen,
  onHover,
  onLeave,
  listKey,
  onReorder,
  hasNote = false,
  onRate,
  onToCalendar,
}: {
  task: Task;
  itemCount?: number; // how many checklist items this task/project holds (drives the hover preview)
  hasNote?: boolean; // show a small dot when this row (a client) has a saved note
  isEditing: boolean;
  onEdit: (id: string, newTitle: string) => Promise<void>;
  onComplete: (id: string) => void;
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onOpen?: (id: string) => void; // when set, clicking the row opens the modal instead of inline-editing
  onHover?: (id: string, rect: DOMRect) => void; // preview this row's checklist on hover (only when it has content)
  onLeave?: () => void;
  listKey?: string; // which list this row belongs to (for same-list drag-reorder)
  onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => boolean;
  onRate?: (id: string, rating: number) => void; // when set (clients), show 1–5 priority stars
  onToCalendar?: (id: string) => void; // when set, show a calendar button that schedules this task
}) {
  const [inputValue, setInputValue] = useState(task.title);
  const [overSide, setOverSide] = useState<null | "top" | "bottom">(null); // reorder drop indicator
  const inputRef = useRef<HTMLInputElement>(null);
  const reorderType = `x-list/${listKey}`; // custom drag type, readable during dragover to detect same-list drags

  useEffect(() => {
    if (isEditing) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isEditing]);

  useEffect(() => {
    if (!isEditing) {
      setInputValue(task.title);
    }
  }, [task.title, isEditing]);

  const handleSubmit = async () => {
    const trimmed = inputValue.trim();
    if (trimmed && trimmed !== task.title) {
      await onEdit(task.id, trimmed);
    }
    onCancelEdit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      handleSubmit();
    } else if (e.key === "Escape") {
      setInputValue(task.title);
      onCancelEdit();
    }
  };

  return (
    <div
      className="reveal-row"
      draggable={!isEditing}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        if (listKey) e.dataTransfer.setData(reorderType, ""); // marks the source list so peers can detect same-list reorder
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.style.opacity = "0.4";
        onLeave?.(); // don't leave a stale preview pinned while dragging
      }}
      onDragEnd={(e) => { e.currentTarget.style.opacity = "1"; setOverSide(null); }}
      // same-list drag hovering → show an insertion line; always preventDefault so
      // cross-list drops still land here and bubble to the move/priority zone
      onDragOver={onReorder ? (e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes(reorderType)) {
          const b = e.currentTarget.getBoundingClientRect();
          setOverSide(e.clientY - b.top < b.height / 2 ? "top" : "bottom");
        }
      } : undefined}
      onDragLeave={onReorder ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverSide(null); } : undefined}
      onDrop={onReorder ? (e) => {
        const draggedId = e.dataTransfer.getData("text/plain");
        const before = overSide ? overSide === "top" : true;
        setOverSide(null);
        if (e.dataTransfer.types.includes(reorderType)) {
          const handled = onReorder(draggedId, task.id, before);
          if (handled) { e.preventDefault(); e.stopPropagation(); } // else let it bubble to the move/priority drop zone
        }
      } : undefined}
      style={{
        borderLeft: "1px solid #2a2a2a",
        paddingLeft: 10,
        transition: "border-color 0.2s, padding-left 0.2s",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 8,
        marginBottom: 10,
        cursor: isEditing ? "auto" : "grab",
        boxShadow: overSide === "top" ? "inset 0 2px 0 #8a8a8a" : overSide === "bottom" ? "inset 0 -2px 0 #8a8a8a" : "none",
      }}
      onMouseEnter={e => {
        if (!isEditing) {
          (e.currentTarget as HTMLElement).style.borderLeftColor = "#777";
          (e.currentTarget as HTMLElement).style.paddingLeft = "12px";
          // preview the checklist only when there's actually content to show
          if (onHover && itemCount > 0) onHover(task.id, (e.currentTarget as HTMLElement).getBoundingClientRect());
        }
      }}
      onMouseLeave={e => {
        if (!isEditing) {
          (e.currentTarget as HTMLElement).style.borderLeftColor = "#2a2a2a";
          (e.currentTarget as HTMLElement).style.paddingLeft = "10px";
        }
        onLeave?.();
      }}
    >
      {isEditing ? (
        <textarea
          ref={inputRef as any}
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && e.ctrlKey) {
              handleSubmit();
            } else if (e.key === "Escape") {
              setInputValue(task.title);
              onCancelEdit();
            }
          }}
          placeholder="Task name..."
          style={{
            flex: 1,
            background: "#1a1a1a",
            border: "1px solid #333",
            color: "#ccc",
            fontSize: 12,
            padding: "5px 8px",
            fontFamily: "'DM Sans', sans-serif",
            outline: "none",
            borderRadius: 2,
            minWidth: 0,
            resize: "none",
            overflow: "hidden",
            lineHeight: "1.5",
          }}
        />
      ) : (
        <p
          onClick={() => (onOpen ? onOpen(task.id) : onStartEdit(task.id))}
          role={onOpen ? "button" : undefined}
          tabIndex={onOpen ? 0 : undefined}
          onKeyDown={onOpen ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(task.id); } } : undefined}
          style={{
            margin: 0,
            fontSize: 13,
            color: "#b0b0b0",
            lineHeight: 1.5,
            minWidth: 0,
            cursor: "pointer",
            flex: 1,
            transition: "color 0.2s, background-color 0.2s",
            padding: "2px 4px",
            borderRadius: 2,
          }}
          onMouseEnter={e => {
            (e.currentTarget as HTMLElement).style.color = "#e8e8e8";
            (e.currentTarget as HTMLElement).style.backgroundColor = "rgba(255, 255, 255, 0.05)";
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLElement).style.color = "#b0b0b0";
            (e.currentTarget as HTMLElement).style.backgroundColor = "transparent";
          }}
        >
          {hasNote && <span aria-label="has a note" title="Has a note" style={{ color: "#7fb0d8", marginRight: 6, fontSize: 9, verticalAlign: "middle" }}>●</span>}
          {task.title}
        </p>
      )}
      {onRate && !isEditing && <StarRating value={task.rating ?? 0} onChange={(v) => onRate(task.id, v)} />}
      {onToCalendar && !isEditing && (
        <button
          className="row-action"
          aria-label={`Send "${task.title}" to the calendar`}
          title="Put this on the calendar (reads any date in the title; otherwise today)"
          onClick={(e) => { e.stopPropagation(); onToCalendar(task.id); }}
          style={{
            background: "#1e1e1e", border: "1px solid #505050", borderRadius: 3, cursor: "pointer",
            color: "#aaa", lineHeight: 1, padding: "4px 7px", flexShrink: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            transition: "color 0.15s, border-color 0.15s",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.color = "#fff"; e.currentTarget.style.borderColor = "#aaa"; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = "#aaa"; e.currentTarget.style.borderColor = "#505050"; }}
        ><CalIcon size={10} /></button>
      )}
      <DoneButton onClick={() => onComplete(task.id)} />
    </div>
  );
}

function TaskList({ tasks, onComplete, onEdit, onOpen, onHover, onLeave, listKey, onReorder, onRate, onToCalendar }: { tasks: Task[]; onComplete: (id: string) => void; onEdit: (id: string, newTitle: string) => Promise<void>; onOpen?: (id: string) => void; onHover?: (id: string, rect: DOMRect) => void; onLeave?: () => void; listKey?: string; onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => boolean; onRate?: (id: string, rating: number) => void; onToCalendar?: (id: string) => void }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  if (tasks.length === 0) return (
    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <p style={{ color: "#808080", fontSize: 12, textAlign: "center" }}>None</p>
    </div>
  );
  return (
    <>
      {tasks.map((t) => (
        <TaskItem
          key={t.id}
          task={t}
          itemCount={(t as Project).items?.length ?? 0}
          hasNote={!!t.notes?.trim()}
          isEditing={editingId === t.id}
          onEdit={onEdit}
          onComplete={onComplete}
          onStartEdit={(id) => setEditingId(id)}
          onCancelEdit={() => setEditingId(null)}
          onOpen={onOpen}
          onHover={onHover}
          onLeave={onLeave}
          listKey={listKey}
          onReorder={onReorder}
          onRate={onRate}
          onToCalendar={onToCalendar}
        />
      ))}
    </>
  );
}

type AddHandle = { open: () => void; openWith?: (seed: string) => void };
const AddTaskInput = forwardRef<AddHandle, { onAdd: (title: string) => Promise<unknown>; placeholder?: string }>(
  function AddTaskInput({ onAdd, placeholder = "New task..." }, ref) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // let the surrounding panel open the input by clicking empty space, and let
  // the type-anywhere shortcut open it already carrying the first keystroke
  useImperativeHandle(ref, () => ({
    open: () => setOpen(true),
    openWith: (seed: string) => { setValue(v => v + seed); setOpen(true); },
  }), []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  // auto-collapse when you interact anywhere outside the input and nothing was
  // typed (doesn't rely on focus/blur, so it always fires)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node) && !value.trim()) {
        setOpen(false); setValue("");
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, value]);

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setLoading(true);
    await onAdd(trimmed);
    setValue("");
    setOpen(false);
    setLoading(false);
  };

  if (!open) return (
    <button onClick={() => setOpen(true)} aria-label="Add new" title="Add new" style={{
      background: "none", border: "1px solid #2a2a2a", cursor: "pointer",
      marginTop: 10, width: 26, height: 26, borderRadius: 4, flexShrink: 0,
      display: "flex", alignItems: "center", justifyContent: "center", color: "#808080",
      transition: "color 0.2s, border-color 0.2s, background 0.2s",
    }}
      onMouseEnter={e => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
      onMouseLeave={e => { e.currentTarget.style.color = "#808080"; e.currentTarget.style.borderColor = "#2a2a2a"; e.currentTarget.style.background = "none"; }}
    >
      <span aria-hidden style={{ fontSize: 16, lineHeight: 1 }}>+</span>
    </button>
  );

  return (
    <div ref={wrapRef} style={{ marginTop: 10, display: "flex", gap: 6 }}>
      <input
        ref={inputRef}
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") submit(); if (e.key === "Escape") { setOpen(false); setValue(""); } }}
        // auto-collapse when you click away and nothing was typed
        onBlur={() => { if (!value.trim()) { setOpen(false); setValue(""); } }}
        placeholder={placeholder}
        style={{
          flex: 1, background: "#1a1a1a", border: "1px solid #333",
          color: "#ccc", fontSize: 12, padding: "5px 8px",
          fontFamily: "'DM Sans', sans-serif", outline: "none",
          borderRadius: 2,
        }}
      />
      <button onClick={submit} disabled={loading} style={{
        background: "#1e1e1e", border: "1px solid #505050",
        color: "#aaa", fontSize: 11, padding: "4px 10px",
        cursor: "pointer", borderRadius: 2, flexShrink: 0,
        fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.1em",
      }}>
        {loading ? "..." : "ADD"}
      </button>
      <button onClick={() => { setOpen(false); setValue(""); }} aria-label="Cancel" style={{
        background: "none", border: "none", color: "#808080",
        fontSize: 14, cursor: "pointer", padding: "0 4px",
      }}>✕</button>
    </div>
  );
});

// Add a scheduled event (title + date, optional time + type) from the dashboard.
const AddEventInput = forwardRef<AddHandle, { onAdd: (title: string, date: string, time: string, type: string) => Promise<void> }>(
  function AddEventInput({ onAdd }, ref) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [type, setType] = useState("");
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), []);
  useEffect(() => { if (open) setTimeout(() => titleRef.current?.focus(), 50); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node) && !title.trim() && !date && !time) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, title, date, time]);

  const canSubmit = !!title.trim() && !!date;
  const submit = async () => {
    if (!canSubmit) return;
    setLoading(true);
    await onAdd(title.trim(), date, time, type); // time may be "" → all-day event
    setTitle(""); setDate(""); setTime(""); setType(""); setOpen(false); setLoading(false);
  };
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") submit(); if (e.key === "Escape") setOpen(false); };
  // Enter in the title advances to the date field and pops its picker open
  const onTitleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      dateRef.current?.focus();
      try { (dateRef.current as any)?.showPicker?.(); } catch {}
    }
  };

  if (!open) return (
    <button onClick={() => setOpen(true)} aria-label="Add event" title="Add event" style={{
      background: "none", border: "1px solid #2a2a2a", cursor: "pointer",
      marginTop: 10, width: 26, height: 26, borderRadius: 4, flexShrink: 0,
      display: "flex", alignItems: "center", justifyContent: "center", color: "#808080",
      transition: "color 0.2s, border-color 0.2s, background 0.2s",
    }}
      onMouseEnter={e => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
      onMouseLeave={e => { e.currentTarget.style.color = "#808080"; e.currentTarget.style.borderColor = "#2a2a2a"; e.currentTarget.style.background = "none"; }}
    ><span aria-hidden style={{ fontSize: 16, lineHeight: 1 }}>+</span></button>
  );

  const field: React.CSSProperties = {
    background: "#1a1a1a", border: "1px solid #333", color: "#ccc",
    fontSize: 12, padding: "5px 8px", fontFamily: "'DM Sans', sans-serif",
    outline: "none", borderRadius: 2, colorScheme: "dark",
  };
  return (
    <div ref={wrapRef} style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <input ref={titleRef} value={title} onChange={e => setTitle(e.target.value)} onKeyDown={onTitleKey}
        placeholder="Event…" aria-label="Event name" style={{ ...field, flex: "1 1 100px", minWidth: 0 }} />
      <input ref={dateRef} type="date" value={date} onChange={e => setDate(e.target.value)} onKeyDown={onKey}
        aria-label="Date" style={field} />
      <input type="time" value={time} onChange={e => setTime(e.target.value)} onKeyDown={onKey}
        aria-label="Time (optional)" title="Time (optional)" style={field} />
      <select value={type} onChange={e => setType(e.target.value)} onKeyDown={onKey} aria-label="Type" style={{ ...field, cursor: "pointer" }}>
        <option value="">Type…</option>
        <option value="Appointment">Appointment</option>
        <option value="Meeting">Meeting</option>
        <option value="Deadline">Deadline</option>
        <option value="Personal">Personal</option>
      </select>
      <button onClick={submit} disabled={loading || !canSubmit} style={{
        background: "#1e1e1e", border: "1px solid #505050", color: "#aaa",
        fontSize: 11, padding: "4px 10px", cursor: canSubmit ? "pointer" : "default", borderRadius: 2, flexShrink: 0,
        fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.1em", opacity: (loading || !canSubmit) ? 0.5 : 1,
      }}>{loading ? "..." : "ADD"}</button>
      <button onClick={() => setOpen(false)} aria-label="Cancel" style={{
        background: "none", border: "none", color: "#808080", fontSize: 14, cursor: "pointer", padding: "0 4px",
      }}>✕</button>
    </div>
  );
});

// Faint pastel that warms one tier per checklist item — green (nothing to do)
// through warm tones to purple (lots to do). Everything else stays monochrome.
const TASK_HUES = [140, 118, 96, 74, 54, 38, 22, 8, 352, 336, 320, 302, 285];
const taskHue = (count: number) => TASK_HUES[Math.min(Math.max(count, 0), TASK_HUES.length - 1)];

// ---- Saved reference links ("label|url" per line) -------------------------
// Only http(s) is ever turned into a real link, so a stored value can't smuggle
// in a javascript: URL.
const safeUrl = (raw: string) => {
  const u = raw.trim();
  if (!u) return "";
  const withProto = /^https?:\/\//i.test(u) ? u : `https://${u}`;
  try { const p = new URL(withProto); return p.protocol === "http:" || p.protocol === "https:" ? p.href : ""; }
  catch { return ""; }
};
const hostLabel = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const parseLinks = (src: string): SavedLink[] =>
  (src || "").split("\n").map(line => line.trim()).filter(Boolean).map(line => {
    const i = line.indexOf("|");
    const label = i >= 0 ? line.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? line.slice(i + 1) : line);
    return { label: label || hostLabel(url), url };
  }).filter(l => !!l.url);
const serializeLinks = (links: SavedLink[]) => links.map(l => `${l.label}|${l.url}`).join("\n");
// Today-card chips accept semicolons as separators too. Kept separate from
// parseLinks on purpose: project links are newline-separated and a stored URL
// may legally contain ";", so widening the shared parser could corrupt them.
const parseActionLinks = (src: string): SavedLink[] =>
  (src || "").split(/[\n;]/).map(part => part.trim()).filter(Boolean).map(part => {
    const i = part.indexOf("|");
    const label = i >= 0 ? part.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? part.slice(i + 1) : part);
    return { label: label || hostLabel(url), url };
  }).filter(l => !!l.url);

// How "heavy" a project is — drives its tint and its position in the warmth sort.
// Counting items alone under-weights a project with two dense, detailed items, so
// factor in how much is actually written: the item text AND the notes.
const projectWeight = (p: Project) => {
  const itemChars = p.items.reduce((n, it) => n + (it.text || "").length, 0);
  const noteChars = (p.notes || "").length;
  return p.items.length + Math.floor((itemChars + noteChars) / 150);
};

// stable sort by manual Order; unordered items (null) keep their fetch order (last)
const byOrder = (a: { order?: number | null }, b: { order?: number | null }) => (a.order ?? Infinity) - (b.order ?? Infinity);

// clients sort by priority rating (5 → 0, highest first), then by manual Order
const byClient = (a: Task, b: Task) => (b.rating ?? 0) - (a.rating ?? 0) || byOrder(a, b);

// A Long Term "project" bucket: a draggable box that opens a modal on click and
// previews its checklist on hover. Drag (move to Short Term) and click (open) are
// disambiguated by a per-card drag flag.
function BucketCard({ project, onOpen, onHover, onLeave, onMerge }: {
  project: Project;
  onOpen: (id: string) => void;
  onHover: (id: string, rect: DOMRect) => void;
  onLeave: () => void;
  onMerge: (targetId: string, sourceId: string) => void; // drop another item onto this box
}) {
  const dragging = useRef(false);
  const [dropTarget, setDropTarget] = useState(false); // another item is hovering over this box
  const count = project.items.length;
  // faint pastel keyed to the workload — weighted by how much is actually
  // written in the project, not just how many lines it has
  const hue = taskHue(projectWeight(project));
  const baseBg = `hsla(${hue}, 55%, 55%, 0.08)`;
  const hoverBg = `hsla(${hue}, 55%, 55%, 0.15)`;
  const badgeColor = `hsl(${hue}, 45%, 72%)`;

  return (
    <div
      draggable
      tabIndex={0}
      role="button"
      aria-label={`${project.title}, ${count} task${count === 1 ? "" : "s"}. Open project`}
      onDragStart={(e) => {
        dragging.current = true;
        e.dataTransfer.setData("text/plain", project.id);
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.style.opacity = "0.4";
        onLeave();
      }}
      onDragEnd={(e) => { setTimeout(() => { dragging.current = false; }, 0); setDropTarget(false); e.currentTarget.style.opacity = "1"; }}
      // accept another item dropped onto this box (merge it in)
      onDragOver={(e) => { if (dragging.current) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; if (!dropTarget) setDropTarget(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(false); }}
      onDrop={(e) => {
        e.preventDefault(); e.stopPropagation();
        setDropTarget(false);
        const sourceId = e.dataTransfer.getData("text/plain");
        if (sourceId) onMerge(project.id, sourceId);
      }}
      onClick={() => { if (dragging.current) return; onOpen(project.id); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(project.id); } }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = "#777";
        e.currentTarget.style.background = hoverBg;
        e.currentTarget.style.transform = "translateY(-1px)";
      }}
      onMouseLeave={(e) => {
        onLeave();
        e.currentTarget.style.borderColor = dropTarget ? "#9a9a9a" : "#2a2a2a";
        e.currentTarget.style.background = dropTarget ? "rgba(255,255,255,0.08)" : baseBg;
        e.currentTarget.style.transform = "translateY(0)";
      }}
      style={{
        position: "relative",
        background: dropTarget ? "rgba(255,255,255,0.08)" : baseBg,
        border: dropTarget ? "1px solid #9a9a9a" : "1px solid #2a2a2a",
        borderRadius: 5,
        padding: "13px 16px 11px",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        transition: "border-color 0.2s, background 0.2s, transform 0.2s",
      }}
    >
      {/* merge affordance: an absolute banner over the top edge, so the project's
          title + tasks stay visible AND the card height never changes (no reflow
          of the masonry) while another item is dragged over it */}
      {dropTarget && (
        <div style={{
          position: "absolute", top: 0, left: 0, right: 0, pointerEvents: "none",
          fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.14em",
          color: "#f0f0f0", background: "rgba(255,255,255,0.14)", borderRadius: "5px 5px 0 0",
          padding: "4px 6px", textAlign: "center",
        }}>MERGE INTO ▾</div>
      )}
      {/* project title — shown as a heading (auto-capitalized) */}
      <span style={{
        fontSize: 15, color: "#f0f0f0", fontFamily: "'DM Sans', sans-serif", fontWeight: 400,
        lineHeight: 1.35, overflowWrap: "break-word", textTransform: "capitalize",
      }}>{project.title}</span>
      {/* every task in the project, listed under the title */}
      {count > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          {project.items.map((it) => (
            <div key={it.id} style={{ display: "flex", gap: 6, alignItems: "baseline", minWidth: 0 }}>
              <span aria-hidden style={{ color: it.checked ? "#555" : badgeColor, fontSize: 11, lineHeight: 1.4, flexShrink: 0, display: "inline-flex", alignItems: "center" }}>{it.checked ? <CheckIcon size={8} /> : "›"}</span>
              <span style={{
                fontSize: 12, lineHeight: 1.4, overflowWrap: "break-word", minWidth: 0,
                color: it.checked ? "#6f6f6f" : "#9a9a9a",
                textDecoration: it.checked ? "line-through" : "none",
              }}>{it.text || "Untitled"}</span>
            </div>
          ))}
        </div>
      ) : (
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", color: "#808080" }}>NO TASKS</span>
      )}
    </div>
  );
}

// True masonry with "upward gravity": every bubble drops into the currently
// SHORTEST column, so the topmost open slot always fills first and no gaps are
// left behind. Heights are measured at the real column width (so wrapping is
// exact), packed before paint, and re-packed on resize. CSS columns can't do
// this — they balance/flow and leave holes — so we measure + absolutely place.
function ProjectGrid({ projects, onOpen, onHover, onLeave, onMerge, onAddNew }: {
  projects: Project[];
  onOpen: (id: string) => void;
  onHover: (id: string, rect: DOMRect) => void;
  onLeave: () => void;
  onMerge: (targetId: string, sourceId: string) => void;
  onAddNew?: () => void; // click empty space (gaps / below the cards) to start a new project
}) {
  const COL_W = 210, GAP = 10, TOP_PAD = 3; // wider columns so long text wraps comfortably (not word-by-word); TOP_PAD leaves room for the hover lift
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [pos, setPos] = useState<{ left: number; top: number; w: number }[]>([]);
  const [wrapH, setWrapH] = useState(0);
  const [ready, setReady] = useState(false); // gate transitions so cards don't slide in on first paint

  // pack order = color temperature: warmest bubbles first (fill the top slots),
  // coolest last. Warmth = cos(hue) on the same count→hue scale the tints use, so
  // red/orange (busiest) lead and green (empty) trails; ties keep their order.
  const ordered = useMemo(() => {
    const warmth = (p: Project) => Math.cos((taskHue(projectWeight(p)) * Math.PI) / 180);
    return projects
      .map((p, i) => ({ p, i }))
      .sort((a, b) => warmth(b.p) - warmth(a.p) || a.i - b.i)
      .map(({ p }) => p);
  }, [projects]);

  // Measure every card at the real column width, then drop each into the
  // currently-shortest column. Reads clientWidth live, so it's correct whenever
  // it runs.
  const relayout = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const cw = el.clientWidth;
    if (cw <= 0) return;
    const n = Math.max(1, Math.floor((cw + GAP) / (COL_W + GAP)));
    const colW = (cw - (n - 1) * GAP) / n;
    // force every card to the real column width so offsetHeight reflects the
    // actual wrapped height regardless of which column it currently sits in
    cardRefs.current.forEach((node) => { node.style.width = `${colW}px`; });
    const heights = new Array(n).fill(TOP_PAD);
    const next = ordered.map((p) => {
      // shortest column wins (ties go left → fills top-left first)
      let t = 0;
      for (let c = 1; c < n; c++) if (heights[c] < heights[t] - 0.5) t = c;
      const left = t * (colW + GAP);
      const top = heights[t];
      const h = cardRefs.current.get(p.id)?.offsetHeight ?? 90;
      heights[t] += h + GAP;
      return { left, top, w: colW };
    });
    setPos(next);
    setWrapH(Math.max(TOP_PAD, ...heights) - GAP);
  }, [ordered]);

  // Re-pack on mount, when the set/order of projects changes, and — crucially —
  // when the container OR ANY CARD changes size. The per-card observer is what
  // catches a title (or item) growing AND shrinking back down; a container-only
  // observer misses a card getting shorter because the container height is what
  // we're driving. rAF-debounced so our own height writes don't loop.
  useIsoLayoutEffect(() => {
    relayout();
    const el = wrapRef.current;
    if (!el) return;
    let raf = 0;
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(relayout); };
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    cardRefs.current.forEach((node) => ro.observe(node));
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [relayout]);

  // enable the reflow animation only after the first (already-correct) paint
  useEffect(() => { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id); }, []);

  if (projects.length === 0) return (
    <div
      onClick={() => onAddNew?.()}
      style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 60, cursor: "pointer" }}
    >
      <p style={{ color: "#808080", fontSize: 12, textAlign: "center" }}>No projects yet — click anywhere to add one</p>
    </div>
  );

  // relative + measured height so the absolutely-placed cards have a container
  // sized to exactly what it holds. Clicks in the GAPS between bubbles land on
  // this div (the cards are absolutely positioned, so gaps aren't covered) and
  // clicks BELOW the last card fall through to the scroll container, which runs
  // the same add-new handler. Both paths reach "click black space → new project".
  return (
    <div
      ref={wrapRef}
      onClick={(e) => { if (e.target === e.currentTarget) onAddNew?.(); }}
      style={{ position: "relative", height: wrapH || undefined, cursor: "pointer" }}
    >
      {ordered.map((p, i) => (
        <div
          key={p.id}
          ref={(node) => { if (node) cardRefs.current.set(p.id, node); else cardRefs.current.delete(p.id); }}
          style={{
            position: "absolute",
            left: pos[i]?.left ?? 0,
            top: pos[i]?.top ?? TOP_PAD,
            width: pos[i]?.w ?? COL_W,
            transition: ready ? "left 0.22s ease, top 0.22s ease" : "none",
          }}
        >
          <BucketCard project={p} onOpen={onOpen} onHover={onHover} onLeave={onLeave} onMerge={onMerge} />
        </div>
      ))}
    </div>
  );
}

// Fixed-position preview anchored to a hovered card. Rendered at the Dashboard
// root (not inside the panel) so the panel's overflow:hidden can't clip it, and
// pointerEvents:none so it never blocks the click/drag underneath.
function HoverPopover({ project, rect }: { project: Project; rect: DOMRect }) {
  const W = 200;
  const items = project.items;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const estH = Math.min(40 + Math.min(items.length, 6) * 20 + (items.length > 6 ? 16 : 0), 220);
  // open to the RIGHT of the hovered row (aligned to its top), so it never covers
  // the sibling rows above/below in the list; flip to the left only if it would
  // overflow the right edge of the viewport
  const GAP = 8;
  const rightOverflow = rect.right + GAP + W > vw - 8;
  const left = rightOverflow ? Math.max(rect.left - GAP - W, 8) : rect.right + GAP;
  const top = Math.min(Math.max(rect.top, 8), Math.max(vh - estH - 8, 8));
  const pos: React.CSSProperties = { top, maxHeight: Math.max(vh - top - 8, 60) };

  return (
    <div style={{
      position: "fixed", left, width: W, ...pos, overflow: "hidden",
      background: "rgba(14,16,20,0.96)",
      backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
      border: "1px solid #3a3a3a", borderRadius: 4,
      boxShadow: "0 8px 28px rgba(0,0,0,0.6)",
      padding: "10px 12px", zIndex: 9500, pointerEvents: "none",
    }}>
      <div style={{
        fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em",
        color: "#808080", textTransform: "uppercase", marginBottom: items.length ? 8 : 0,
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
      }}>{project.title}</div>
      {items.length === 0 ? (
        <div style={{ fontSize: 12, color: "#808080" }}>Empty</div>
      ) : (
        <>
          {items.slice(0, 6).map((it) => (
            <div key={it.id} style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 5 }}>
              <span style={{ fontSize: 10, color: it.checked ? "#cfcfcf" : "#555", flexShrink: 0 }}>{it.checked ? "▪" : "▫"}</span>
              <span style={{
                fontSize: 12, color: it.checked ? "#555" : "#9a9a9a",
                textDecoration: it.checked ? "line-through" : "none",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }}>{it.text || "Untitled"}</span>
            </div>
          ))}
          {items.length > 6 && (
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#808080", marginTop: 2 }}>+{items.length - 6} MORE</div>
          )}
        </>
      )}
    </div>
  );
}

// ---- Project notes: a live, Google-Docs-style writing surface --------------
// Exactly two commands: "# " makes a heading, "* " makes a circular bullet that
// auto-continues on Enter. No other syntax, no read/preview mode — what you see
// while typing IS the document. Stored as plain lines ("# x" / "* x" / "x").
type NBlock = { cls: "nb-p" | "nb-h" | "nb-li"; text: string };

function parseNotes(src: string): NBlock[] {
  const lines = (src || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = lines.map((line): NBlock => {
    if (/^#\s/.test(line)) return { cls: "nb-h", text: line.replace(/^#\s+/, "") };
    if (/^\*\s/.test(line)) return { cls: "nb-li", text: line.replace(/^\*\s+/, "") };
    return { cls: "nb-p", text: line };
  });
  return blocks.length ? blocks : [{ cls: "nb-p", text: "" }];
}
function serializeNotes(root: HTMLElement): string {
  return Array.from(root.children).map((el) => {
    const t = el.textContent || "";
    if (el.classList.contains("nb-h")) return "# " + t;
    if (el.classList.contains("nb-li")) return "* " + t;
    return t;
  }).join("\n");
}
// an empty block still needs a <br> to hold its line height / stay selectable
function setBlockText(block: HTMLElement, text: string) {
  if (text === "") block.innerHTML = "<br>";
  else block.textContent = text;
}
function makeBlock(cls: NBlock["cls"], text: string) {
  const d = document.createElement("div");
  d.className = cls;
  setBlockText(d, text);
  return d;
}
function blockAtCaret(root: HTMLElement): HTMLElement | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let node: Node | null = sel.getRangeAt(0).startContainer;
  while (node && node.parentNode && node.parentNode !== root) node = node.parentNode;
  return node && node.parentNode === root ? (node as HTMLElement) : null;
}
function putCaret(block: HTMLElement, offset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const first = block.firstChild;
  if (!first || first.nodeName === "BR") range.setStart(block, 0);
  else range.setStart(first, Math.max(0, Math.min(offset, first.textContent?.length ?? 0)));
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}
const countWords = (s: string) => (s.trim().match(/\S+/g) || []).length;

function NotesEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const savedRef = useRef(value);
  const latestRef = useRef(value);
  const timerRef = useRef<number | undefined>(undefined);
  // latest onSave through a ref: parents pass inline arrows and the dashboard
  // re-renders every second (the clock), so an effect keyed on [onSave] would
  // tear down and re-run its cleanup once a second — which made the "save on
  // close" cleanup fire mid-typing, once per second, flooding Notion and the
  // undo stack. Registered once, reading through the ref, that's gone.
  const onSaveRef = useRef(onSave);
  useEffect(() => { onSaveRef.current = onSave; });
  const [flash, setFlash] = useState(false);
  const [copied, setCopied] = useState(false);
  const [words, setWords] = useState(countWords(value));

  // Build the document. Skipped while the editor has focus so a background
  // refetch can never yank the text out from under the cursor.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (document.activeElement === root) return;
    root.innerHTML = "";
    for (const b of parseNotes(value)) root.appendChild(makeBlock(b.cls, b.text));
    root.dataset.empty = value.trim() === "" ? "1" : "0";
    savedRef.current = value;
    latestRef.current = value;
    setWords(countWords(value));
  }, [value]);

  // focus the notes on open so you can just start typing
  useEffect(() => {
    const t = setTimeout(() => {
      const root = ref.current;
      if (!root) return;
      root.focus();
      const last = root.lastElementChild as HTMLElement | null;
      if (last) putCaret(last, (last.textContent || "").length);
    }, 90);
    return () => clearTimeout(t);
  }, []);

  const commit = useCallback(() => {
    if (latestRef.current !== savedRef.current) {
      savedRef.current = latestRef.current;
      onSaveRef.current(latestRef.current);
      setFlash(true);
      setTimeout(() => setFlash(false), 1400);
    }
  }, []);

  // Copy the notes to the clipboard, keeping the "# " / "* " marks so headings
  // and bullets survive the paste.
  const copyNotes = async () => {
    const root = ref.current;
    const text = root ? serializeNotes(root) : latestRef.current;
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const sync = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    const s = serializeNotes(root);
    latestRef.current = s;
    root.dataset.empty = s.trim() === "" ? "1" : "0";
    setWords(countWords(s));
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(commit, 700);
  }, [commit]);
  // save anything unsaved when the window closes — registered ONCE (see
  // onSaveRef above); a dep on onSave made this cleanup run every second
  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    if (latestRef.current !== savedRef.current) {
      savedRef.current = latestRef.current;
      onSaveRef.current(latestRef.current);
    }
  }, []);

  const normalize = (root: HTMLElement) => {
    if (root.children.length === 0) { root.appendChild(makeBlock("nb-p", "")); return; }
    Array.from(root.childNodes).forEach((n) => {
      if (n.nodeType === 3) { // stray text node (paste / select-all delete)
        const d = makeBlock("nb-p", n.textContent || "");
        root.replaceChild(d, n);
      }
    });
  };

  const onInput = () => {
    const root = ref.current;
    if (!root) return;
    normalize(root);
    const block = blockAtCaret(root);
    if (block) {
      const text = block.textContent || "";
      const sel = window.getSelection();
      const caret = sel && sel.rangeCount ? sel.getRangeAt(0).startOffset : text.length;
      // "# " → heading, "* " → bullet (consumed, like Google Docs)
      if (!block.classList.contains("nb-h") && /^#\s/.test(text)) {
        block.className = "nb-h";
        setBlockText(block, text.replace(/^#\s/, ""));
        putCaret(block, Math.max(0, caret - 2));
      } else if (!block.classList.contains("nb-li") && /^\*\s/.test(text)) {
        block.className = "nb-li";
        setBlockText(block, text.replace(/^\*\s/, ""));
        putCaret(block, Math.max(0, caret - 2));
      }
    }
    sync();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const root = ref.current;
    if (!root) return;
    if (e.key === "Escape") { e.stopPropagation(); (e.target as HTMLElement).blur(); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      normalize(root);
      const block = blockAtCaret(root);
      if (!block) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const text = block.textContent || "";
      const r = sel.getRangeAt(0);
      const caret = r.startContainer.nodeType === 3 ? r.startOffset : (r.startOffset === 0 ? 0 : text.length);
      // Enter on an empty bullet exits the list (Google Docs behaviour)
      if (block.classList.contains("nb-li") && text.trim() === "") {
        block.className = "nb-p";
        setBlockText(block, "");
        putCaret(block, 0);
        sync();
        return;
      }
      setBlockText(block, text.slice(0, caret));
      // bullets continue; a heading drops back to body text on the next line
      const next = makeBlock(block.classList.contains("nb-li") ? "nb-li" : "nb-p", text.slice(caret));
      block.after(next);
      putCaret(next, 0);
      sync();
      return;
    }
    if (e.key === "Backspace") {
      const sel = window.getSelection();
      const block = blockAtCaret(root);
      if (block && sel && sel.isCollapsed && sel.getRangeAt(0).startOffset === 0 &&
          (block.classList.contains("nb-li") || block.classList.contains("nb-h"))) {
        e.preventDefault(); // first backspace just removes the block style
        block.className = "nb-p";
        sync();
      }
    }
  };

  // paste as plain text so the document can't get polluted with foreign markup
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
    sync();
  };

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div
        style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}
        onClick={(e) => {
          // clicking the empty space below the text keeps writing at the end
          if (e.target !== e.currentTarget) return;
          const root = ref.current;
          const last = root?.lastElementChild as HTMLElement | null;
          if (root && last) { root.focus(); putCaret(last, (last.textContent || "").length); }
        }}
      >
        <div style={{ width: "100%", padding: "26px 26px 80px" }}>
          <div
            ref={ref}
            className="notes-edit"
            contentEditable
            suppressContentEditableWarning
            spellCheck
            role="textbox"
            aria-multiline="true"
            aria-label="Project notes"
            onInput={onInput}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onBlur={commit}
            style={{
              fontFamily: '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif',
              fontSize: 18, lineHeight: 1.8, color: "#d4d1cb",
              outline: "none", minHeight: "64vh", caretColor: "#e8c15a",
            }}
          />
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 22px", borderTop: "1px solid #1a1a1a", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", color: "#5a5a5a", textTransform: "uppercase", flexShrink: 0 }}>
        <span>{words} {words === 1 ? "word" : "words"}</span>
        <span style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ color: flash ? "#7bd88f" : "#5a5a5a", transition: "color 0.2s", display: "inline-flex", alignItems: "center", gap: 5 }}>{flash ? <>Saved <CheckIcon size={9} /></> : "# heading · * bullet"}</span>
          <button onClick={copyNotes} aria-label="Copy notes to clipboard" style={{
            background: "none", border: "1px solid #3a3a3a", cursor: "pointer",
            fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase",
            padding: "3px 9px", borderRadius: 3, transition: "color 0.15s, border-color 0.15s",
            color: copied ? "#7bd88f" : "#9a9a9a", borderColor: copied ? "#3f6f4a" : "#3a3a3a",
            display: "inline-flex", alignItems: "center", gap: 5,
          }}
            onMouseEnter={(e) => { if (!copied) { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; } }}
            onMouseLeave={(e) => { if (!copied) { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#3a3a3a"; } }}
          >{copied ? <>Copied <CheckIcon size={9} /></> : "Copy Text"}</button>
        </span>
      </div>
    </div>
  );
}

// One of today's action items: headline + the one-line why, click for the plan.
// One Today slot (the board holds up to six, three across). Finishing an item
// does NOT remove it: it crosses out in place and stays clickable so the plan
// is still readable, and the check toggles back off. compact = two-row board.
// Deliberately spare: number, title, footer. The why-note and the link chips
// live inside the plan window.
// how many sixths of a Today row one card takes, so any count (one to six)
// tiles the panel with no hole: 1→6, 2→3, 3→2, 4→3 (two by two),
// 5→2 for the top three and 3 for the bottom pair, 6→2.
const todaySpan = (n: number, i: number) =>
  n <= 3 ? 6 / n : n === 4 ? 3 : n === 5 ? (i < 3 ? 2 : 3) : 2;

function ActionCard({ action, index, onOpen, onToggleDone, onReorder, compact = false, span }: {
  action: ActionItem; index: number; onOpen: () => void; onToggleDone: (done: boolean) => void;
  onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => void; compact?: boolean; span?: number;
}) {
  const [hover, setHover] = useState(false);
  const [overSide, setOverSide] = useState<null | "left" | "right">(null); // reorder drop indicator
  const dragging = useRef(false); // disambiguates drag from click, same as the task rows
  const done = !!action.done;
  return (
    <div
      role="button" tabIndex={0}
      draggable={!action.id.startsWith("temp-")}
      onDragStart={(e) => {
        dragging.current = true;
        e.dataTransfer.setData("text/plain", action.id);
        e.dataTransfer.setData("x-today", ""); // marks a same-board drag for reordering
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.style.opacity = "0.4";
      }}
      onDragEnd={(e) => { setTimeout(() => { dragging.current = false; }, 0); setOverSide(null); e.currentTarget.style.opacity = "1"; }}
      // another Today card dragged across this one: show which side it lands on
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("x-today") || dragging.current) return;
        e.preventDefault(); e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect();
        setOverSide(e.clientX - b.left < b.width / 2 ? "left" : "right");
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverSide(null); }}
      onDrop={(e) => {
        const side = overSide;
        setOverSide(null);
        if (!e.dataTransfer.types.includes("x-today")) return;
        e.preventDefault(); e.stopPropagation();
        const draggedId = e.dataTransfer.getData("text/plain");
        if (draggedId && draggedId !== action.id) onReorder?.(draggedId, action.id, side !== "right");
      }}
      onClick={() => { if (dragging.current) return; onOpen(); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      className="reveal-row"
      style={{
        gridColumn: span ? `span ${span}` : undefined,
        display: "flex", flexDirection: "column", gap: compact ? 3 : 6, minWidth: 0, cursor: "pointer",
        // bounded by the grid row; the title is the part that gives when it's tight
        minHeight: 0, overflow: "hidden",
        background: done
          ? (hover ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.012)")
          : (hover ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.022)"),
        border: `1px solid ${hover ? (done ? "#4a4a4a" : "#6a6a6a") : (done ? "#242424" : "#2a2a2a")}`,
        borderRadius: 5, padding: compact ? "6px 10px 5px" : "9px 12px 8px",
        opacity: done ? 0.72 : 1,
        // No hover lift here. The card is sized to fill its grid row exactly, so
        // any translateY pushes its top edge past the scroll container's clip box
        // and shaves the top border off. Background + border + title color carry
        // the hover state instead.
        boxShadow: overSide ? (overSide === "left" ? "inset 2px 0 0 #8a8a8a" : "inset -2px 0 0 #8a8a8a") : "none",
        transition: "background 0.15s, border-color 0.15s, opacity 0.15s",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.16em", color: done ? "#7bd88f" : "#7a7a7a", transition: "color 0.15s" }}>
          {done ? "DONE" : String(index + 1).padStart(2, "0")}
        </span>
        <button
          // once finished the check stays visible (not hover-gated) so it's
          // obvious what happened and the item can be reopened with one click
          className={done ? undefined : "row-action"}
          aria-label={done ? "Reopen this item" : "Mark done"}
          aria-pressed={done}
          onClick={(e) => { e.stopPropagation(); onToggleDone(!done); }}
          style={{
            background: done ? "#20301f" : "#1e1e1e",
            border: `1px solid ${done ? "#3f6f4a" : "#505050"}`,
            borderRadius: 3, cursor: "pointer",
            color: done ? "#7bd88f" : "#aaa", lineHeight: 1, padding: "3px 7px", flexShrink: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            transition: "color 0.15s, border-color 0.15s, background 0.15s",
          }}
          onMouseEnter={(e) => { if (!done) { e.currentTarget.style.color = "#fff"; e.currentTarget.style.borderColor = "#aaa"; } }}
          onMouseLeave={(e) => { if (!done) { e.currentTarget.style.color = "#aaa"; e.currentTarget.style.borderColor = "#505050"; } }}
        ><CheckIcon /></button>
      </div>
      <span style={{
        fontSize: compact ? 11 : 12.5, lineHeight: 1.3, overflowWrap: "break-word", transition: "color 0.15s",
        color: done ? "#6f6f6f" : (hover ? "#ffffff" : "#e8e8e8"),
        textDecoration: done ? "line-through" : "none",
        textDecorationColor: done ? "#5a5a5a" : undefined,
        // titles wrap so the whole thing reads — compact cards grow to their
        // content, so the clamp there is only a guard against absurd lengths
        flexShrink: 0,
        display: "-webkit-box", WebkitLineClamp: compact ? 8 : 3, WebkitBoxOrient: "vertical", overflow: "hidden",
      }}>{action.title}</span>
      {/* compact rows give the footer's space to the wrapped title — the card
          is clickable everywhere, so the affordance line is a luxury there */}
      {!compact && (
        <span style={{ marginTop: "auto", paddingTop: 4, flexShrink: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 8.5, letterSpacing: "0.14em", color: hover ? "#cfcfcf" : "#6a6a6a", transition: "color 0.15s" }}>
          {action.plan?.trim() ? "OPEN PLAN →" : "NO PLAN YET"}
        </span>
      )}
    </div>
  );
}

// The full plan for an action item, rendered read-only from its Notion page
// body — plus a live notes canvas writing to the item's Notes property.
function ActionPlanModal({ action, onClose, onComplete, onSaveScratch }: {
  action: ActionItem; onClose: () => void; onComplete: () => void;
  onSaveScratch: (id: string, scratch: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const blocks = parseNotes(action.plan || "");
  const hasPlan = !!action.plan?.trim();

  // Copy this one item: its headline, the why-line, and the whole plan body.
  // Bullets normalise to "- " so it pastes as clean markdown; headings already
  // carry their "# " from the stored format.
  const copyPlan = async () => {
    const parts = [action.title];
    if (action.notes?.trim()) parts.push("", action.notes.trim());
    if (hasPlan) {
      parts.push("");
      for (const line of (action.plan || "").replace(/\r\n/g, "\n").split("\n")) {
        parts.push(/^\*\s/.test(line) ? line.replace(/^\*\s+/, "- ") : line);
      }
    }
    const text = parts.join("\n");
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      // fallback for non-secure contexts / older browsers
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.62)", backdropFilter: "blur(5px)", WebkitBackdropFilter: "blur(5px)", zIndex: 9000, display: "grid", placeItems: "center", padding: 16, animation: "fadeIn 0.18s ease-out" }}>
      <div role="dialog" aria-modal="true" aria-label={`Plan: ${action.title}`}
        style={{ width: "min(2100px, 95vw)", height: "93vh", background: "rgba(11,13,17,0.94)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)", border: "1px solid #333", borderRadius: 8, display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 30px 80px rgba(0,0,0,0.75)", animation: "modalIn 0.2s ease-out" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "16px 20px 14px", borderBottom: "1px solid #202020", flexShrink: 0 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.16em", color: "#7a7a7a", textTransform: "uppercase", marginBottom: 5 }}>Today · Action</div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 500, color: "#f2f2f2", lineHeight: 1.3, overflowWrap: "break-word" }}>{action.title}</h2>
            {action.notes?.trim() && <p style={{ margin: "6px 0 0", fontSize: 13, color: "#9a9a9a", lineHeight: 1.5 }}>{action.notes}</p>}
            {/* the item's links live here, inside the window, not on the card */}
            {parseActionLinks(action.links || "").length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 9 }}>
                {parseActionLinks(action.links || "").map((l, i) => (
                  <a
                    key={`${l.url}-${i}`}
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={l.url}
                    style={{
                      fontFamily: "'JetBrains Mono', monospace", fontSize: 9.5, letterSpacing: "0.08em",
                      color: "#9a9a9a", textDecoration: "none",
                      background: "rgba(255,255,255,0.03)", border: "1px solid #3a3a3a", borderRadius: 3,
                      padding: "3px 9px", maxWidth: "100%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                      transition: "color 0.15s, border-color 0.15s",
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#3a3a3a"; }}
                  >{l.label} ↗</a>
                ))}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 20, lineHeight: 1, padding: "0 2px", flexShrink: 0 }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
        </div>
        <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
          {/* the plan, left */}
          <div style={{ flex: 1, minWidth: 0, overflowY: "auto", scrollbarWidth: "none" }}>
          <div style={{ maxWidth: 860, margin: "0 auto", padding: "26px 34px 44px" }}>
            {hasPlan ? (
              <div className="notes-edit" style={{ fontFamily: '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif', fontSize: 16, lineHeight: 1.75, color: "#d4d1cb" }}>
                {blocks.map((b, i) => <div key={i} className={b.cls}>{b.text || " "}</div>)}
              </div>
            ) : (
              <p style={{ color: "#808080", fontSize: 13, lineHeight: 1.7 }}>
                No plan written for this one yet. The Cowork routine writes the full plan into this item&rsquo;s Notion page body: where to start, the steps, and what a finished version looks like.
              </p>
            )}

          </div>
          </div>
          {/* your notes, right — own column, own property (Scratch), starts
              empty; the routine's why-line in Notes is never overwritten */}
          <aside style={{ width: "min(420px, 32vw)", flexShrink: 0, borderLeft: "1px solid #202020", overflowY: "auto", scrollbarWidth: "none", padding: "18px 22px 26px" }}>
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 8.5, letterSpacing: "0.16em", color: "#808080", textTransform: "uppercase", marginBottom: 4 }}>Notes</div>
            <NotesEditor value={action.scratch || ""} onSave={(v) => onSaveScratch(action.id, v)} />
          </aside>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 20px 14px", borderTop: "1px solid #1a1a1a", flexShrink: 0 }}>
          <button onClick={copyPlan} aria-label="Copy this item and its plan to clipboard" style={{
            background: "none", cursor: "pointer",
            border: `1px solid ${copied ? "#3f6f4a" : "#4a4a4a"}`,
            color: copied ? "#7bd88f" : "#9a9a9a",
            fontSize: 11, padding: "5px 14px", borderRadius: 3,
            fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase",
            display: "inline-flex", alignItems: "center", gap: 6,
            transition: "color 0.15s, border-color 0.15s",
          }}
            onMouseEnter={(e) => { if (!copied) { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; } }}
            onMouseLeave={(e) => { if (!copied) { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#4a4a4a"; } }}
          >{copied ? <>Copied <CheckIcon size={10} /></> : "Copy"}</button>
          <button onClick={() => { onComplete(); onClose(); }} style={{
            background: action.done ? "#20301f" : "#1e1e1e",
            border: `1px solid ${action.done ? "#3f6f4a" : "#505050"}`,
            color: action.done ? "#7bd88f" : "#ddd",
            fontSize: 11, padding: "5px 14px", borderRadius: 3, cursor: "pointer",
            fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase",
          }}>{action.done ? "Reopen" : "Mark Done"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// A small "memory" shelf for a project: paste a URL and it's saved as a
// clickable link you can come back to. Accepts "Label | url" or a bare url
// (which is labelled by its hostname).
function LinksCard({ links, onChange }: { links: SavedLink[]; onChange: (next: SavedLink[]) => void }) {
  const [draft, setDraft] = useState("");
  const [bad, setBad] = useState(false);
  const add = () => {
    const raw = draft.trim();
    if (!raw) return;
    const i = raw.indexOf("|");
    const label = i >= 0 ? raw.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? raw.slice(i + 1) : raw);
    if (!url) { setBad(true); setTimeout(() => setBad(false), 1200); return; } // keep the text so it can be fixed
    onChange([...links, { label: label || hostLabel(url), url }]);
    setDraft("");
  };
  return (
    <section style={{
      background: "rgba(255,255,255,0.022)", border: "1px solid #1c1c1c", borderRadius: 8,
      padding: "12px 3px 8px", display: "flex", flexDirection: "column", minHeight: 0, flexShrink: 0, maxHeight: "42%",
    }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px 9px" }}>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.16em", color: "#6a6a6a", textTransform: "uppercase" }}>Links</span>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#5a5a5a" }}>{links.length}</span>
      </div>
      <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", minHeight: 0, padding: "0 14px" }}>
        {links.length === 0 ? (
          <p style={{ margin: "2px 0 8px", color: "#5f5f5f", fontSize: 11, lineHeight: 1.5 }}>Paste a link below to keep it here.</p>
        ) : links.map((l, i) => (
          <div key={`${l.url}-${i}`} className="reveal-row" style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 0", borderBottom: "1px solid #1a1a1a" }}>
            <a href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}
              style={{ flex: 1, minWidth: 0, fontSize: 12, color: "#8ea9cc", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", transition: "color 0.15s" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#b9d0ef")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "#8ea9cc")}
            >{l.label}</a>
            <button className="row-action" aria-label={`Remove ${l.label}`} onClick={() => onChange(links.filter((_, n) => n !== i))}
              style={{ background: "none", border: "none", cursor: "pointer", color: "#707070", fontSize: 11, lineHeight: 1, padding: "0 2px", flexShrink: 0, transition: "color 0.15s" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#c06464")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "#707070")}
            >✕</button>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 5, padding: "9px 14px 2px" }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={bad ? "Not a valid link…" : "Paste a link…"} aria-label="Add a link"
          style={{ flex: 1, minWidth: 0, background: "rgba(255,255,255,0.03)", border: `1px solid ${bad ? "#6f3f3f" : "#262626"}`, color: "#bbb", fontSize: 11, padding: "5px 7px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 3, transition: "border-color 0.15s" }} />
        <button onClick={add} style={{ background: "rgba(255,255,255,0.04)", border: "1px solid #3a3a3a", color: "#9a9a9a", fontSize: 10, padding: "4px 9px", cursor: "pointer", borderRadius: 3, flexShrink: 0, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.1em" }}>ADD</button>
      </div>
    </section>
  );
}

// Click-to-open editor for a project's checklist. Portalled to document.body so
// the panel's overflow/backdrop-filter stacking context can't clip it.
// Thin monochrome progress bar — the theme tint recolors it for free.
function ProgressBar({ pct, height = 4 }: { pct: number | null; height?: number }) {
  return (
    <div aria-hidden style={{ height, background: "#242424", borderRadius: height, overflow: "hidden", width: "100%" }}>
      <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: "#9a9a9a", borderRadius: height, transition: "width 0.3s ease" }} />
    </div>
  );
}

// The banner strip between Projects and Today: one slim row — label, the
// hatch-filled bar with a notch per goal and the pulsing leading edge, the
// number. Nothing else; the written Brief lives at the top of the map.
// Hovering a notch names its goal. Clicking anywhere opens the map.
const GoalsBanner = memo(function GoalsBanner({ goals, onOpen, panelStyle, seamInsetRight }: { goals: Goal[]; onOpen: () => void; panelStyle?: React.CSSProperties; seamInsetRight?: string }) {
  const avg = goals.length ? Math.round(goals.reduce((n, g) => n + g.percent, 0) / goals.length) : 0;
  if (goals.length === 0) return null;
  return (
    <button
      onClick={onOpen}
      aria-label={`Big goals: ${avg} percent overall. Open the map`}
      title="The big goals — click for the map"
      style={{
        display: "block", width: "100%", cursor: "pointer", textAlign: "left", flexShrink: 0, position: "relative",
        background: "rgba(12,14,18,0.5)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)",
        border: "1px solid #2a2a2a", borderRadius: 6, padding: "9px 16px",
        transition: "border-color 0.2s",
        ...panelStyle,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "#4a4a4a")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "#2a2a2a")}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.16em", color: "#808080", flexShrink: 0 }}>BIG GOALS</span>
        <div style={{ flex: 1, height: 15, position: "relative", border: "1px solid #2a2a2a", borderRadius: 8, background: "rgba(255,255,255,0.02)" }}>
          <div style={{ position: "absolute", inset: 1, borderRadius: 7, overflow: "hidden" }}>
            <div style={{
              height: "100%", width: `${avg}%`, transition: "width 0.6s ease",
              background: "repeating-linear-gradient(-45deg, rgba(232,232,232,0.22) 0 6px, rgba(232,232,232,0.07) 6px 12px)",
              animation: "barDrift 1.6s linear infinite",
            }} />
          </div>
          {goals.map(g => (
            <span key={g.id} title={`${g.title} — ${g.percent}%`} style={{ position: "absolute", left: `${g.percent}%`, top: 3, bottom: 3, width: 1, background: "#5f5f5f" }} />
          ))}
          <span aria-hidden style={{
            position: "absolute", left: `${avg}%`, top: "50%", transform: "translate(-50%, -50%)",
            width: 7, height: 7, borderRadius: "50%", background: "#f0f0f0",
            boxShadow: "0 0 12px rgba(240,240,240,0.9)", animation: "edgePulse 2.2s ease-in-out infinite",
          }} />
        </div>
        <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontSize: 22, fontWeight: 400, color: "#e8e8e8", lineHeight: 1, flexShrink: 0, minWidth: 48, textAlign: "right" }}>{avg}%</span>
      </div>
      {/* partial underside: the bubble's bottom edge runs up to where the map
          merges in, so the bar reads closed while the joint stays seamless */}
      {seamInsetRight && (
        <span aria-hidden style={{ position: "absolute", left: 0, right: seamInsetRight, bottom: 0, height: 1, background: "#2a2a2a", pointerEvents: "none" }} />
      )}
    </button>
  );
});

// The Oklahoma shape (module-level so the memoized components keep stable
// props): the banner is the panhandle — its own thin grid row spanning the map
// column and Today — and the map is the block hanging flush beneath its left
// end, bridging the grid row gap with a negative top margin.
const BANNER_PANHANDLE_STYLE: React.CSSProperties = { gridColumn: "2 / span 2", gridRow: 2, borderRadius: "6px 6px 0 6px", borderBottom: "none" };
const MAP_BLOCK_STYLE: React.CSSProperties = { gridColumn: 3, gridRow: 3, width: "100%", height: "calc(100% + 12px)", marginTop: -12, aspectRatio: "auto", borderRadius: "0 0 6px 6px", borderTop: "none" };

// The always-on miniature of the map: same graph, same physics, drawn small
// and auto-fitted in a board panel. No interactions of its own — the whole
// panel is a button that expands into the full map.
const MiniMap = memo(function MiniMap({ goals, projects, actions, onExpand, panelStyle }: {
  goals: Goal[]; projects: Project[]; actions: ActionItem[]; onExpand: () => void; panelStyle?: React.CSSProperties;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphRef = useRef(buildGraph(goals, projects, actions));
  const heatRef = useRef(1);

  useEffect(() => {
    const prev = new Map(graphRef.current.nodes.map(n => [n.id, n]));
    const next = buildGraph(goals, projects, actions);
    next.nodes.forEach(n => { const o = prev.get(n.id); if (o) { n.x = o.x; n.y = o.y; n.vx = o.vx; n.vy = o.vy; } });
    graphRef.current = next;
    heatRef.current = Math.max(heatRef.current, 0.6);
  }, [goals, projects, actions]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = w * dpr; canvas.height = h * dpr;
      heatRef.current = Math.max(heatRef.current, 0.3);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const tick = () => {
      const H = heatRef.current;
      if (H < 0.02) return;
      const { nodes, edges } = graphRef.current;
      const root = nodes[0];
      if (root) { root.x = 0; root.y = 0; root.vx = 0; root.vy = 0; }
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { d2 = 1; dx = 1; dy = 0; }
        const d = Math.sqrt(d2);
        let f = Math.min(2600 / d2, 6);
        const minD = a.r + b.r + 22;
        if (d < minD) f += (minD - d) * 0.12;
        f *= H;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
      }
      edges.forEach(e => {
        const a = nodes[e.a], b = nodes[e.b];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.max(Math.hypot(dx, dy), 0.01);
        const f = (d - e.rest) * 0.02 * H;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
      });
      nodes.forEach(n => {
        if (n.kind === "root") return;
        n.vx *= 0.82; n.vy *= 0.82;
        const sp = Math.hypot(n.vx, n.vy);
        if (sp > 5) { n.vx = (n.vx / sp) * 5; n.vy = (n.vy / sp) * 5; }
        n.x += n.vx; n.y += n.vy;
      });
      heatRef.current = Math.max(H * 0.992, 0.015);
    };

    // the slow orbit: a display-only rotation about the root. Physics
    // coordinates never rotate, and labels are drawn upright at the rotated
    // positions, so the graph reads normally while gently turning.
    let orbit = 0;
    const draw = () => {
      const { nodes, edges } = graphRef.current;
      orbit += 0.00035; // one full turn in roughly five minutes
      const co = Math.cos(orbit), so = Math.sin(orbit);
      const rx = (n: MapNode) => co * n.x - so * n.y;
      const ry = (n: MapNode) => so * n.x + co * n.y;
      // auto-fit the ROTATED graph so nothing swings out of frame mid-orbit
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      nodes.forEach(n => {
        const x = rx(n), y = ry(n);
        minX = Math.min(minX, x - n.r); maxX = Math.max(maxX, x + n.r);
        minY = Math.min(minY, y - n.r); maxY = Math.max(maxY, y + n.r);
      });
      const bw = Math.max(maxX - minX, 60), bh = Math.max(maxY - minY, 60);
      const scale = Math.min((w * 0.86) / bw, (h * 0.8) / bh, 1);
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (w / 2 - cx * scale), dpr * (h / 2 - cy * scale + h * 0.03));
      edges.forEach(e => {
        const a = nodes[e.a], b = nodes[e.b];
        ctx.strokeStyle = "rgba(200,200,200,0.09)";
        ctx.lineWidth = 0.7 / scale;
        ctx.beginPath(); ctx.moveTo(rx(a), ry(a)); ctx.lineTo(rx(b), ry(b)); ctx.stroke();
      });
      nodes.forEach(n => {
        const x = rx(n), y = ry(n);
        if (n.kind === "goal") {
          ctx.strokeStyle = "#3a3a3a"; ctx.lineWidth = 2 / Math.sqrt(scale);
          ctx.beginPath(); ctx.arc(x, y, n.r + 3, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = "#e8e8e8";
          ctx.beginPath(); ctx.arc(x, y, n.r + 3, -Math.PI / 2, -Math.PI / 2 + ((n.pct ?? 0) / 100) * Math.PI * 2); ctx.stroke();
          ctx.fillStyle = "#b8b8b8";
          ctx.beginPath(); ctx.arc(x, y, n.r, 0, Math.PI * 2); ctx.fill();
          // tiny label under each goal so the mini map reads at a glance
          ctx.font = `${8 / Math.sqrt(scale)}px 'Courier Prime', monospace`;
          ctx.textAlign = "center"; ctx.fillStyle = "#8a8a8a";
          const lbl = n.label.length > 18 ? n.label.slice(0, 18) + "…" : n.label;
          ctx.fillText(lbl, x, y + n.r + 11 / Math.sqrt(scale));
        } else {
          const fills: Record<MapNode["kind"], string> = { root: "#f0f0f0", goal: "#cfcfcf", project: "#9a9a9a", action: n.done ? "#4a4a4a" : "#c8c8c8", item: n.done ? "#3a3a3a" : "#6f6f6f" };
          ctx.fillStyle = fills[n.kind];
          ctx.beginPath(); ctx.arc(x, y, n.r, 0, Math.PI * 2); ctx.fill();
        }
      });
    };

    const loop = () => { tick(); draw(); raf = requestAnimationFrame(loop); };
    tick(); draw();
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  const avg = goals.length ? Math.round(goals.reduce((n, g) => n + g.percent, 0) / goals.length) : 0;
  return (
    <button
      onClick={onExpand}
      aria-label="Open the map"
      title="The map — click to expand"
      style={{
        aspectRatio: "1 / 1", height: "100%", flexShrink: 0,
        minHeight: 0, minWidth: 0,
        position: "relative", overflow: "hidden", cursor: "pointer", textAlign: "left",
        background: "rgba(12,14,18,0.5)", backdropFilter: "blur(7px)", WebkitBackdropFilter: "blur(7px)",
        border: "1px solid #2a2a2a", borderRadius: 6, padding: 0,
        transition: "border-color 0.2s",
        ...panelStyle,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "#4a4a4a")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "#2a2a2a")}
    >
      <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      <div style={{ position: "absolute", top: 12, left: 15, right: 15, display: "flex", justifyContent: "space-between", alignItems: "center", pointerEvents: "none" }}>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase", color: "#f0f0f0" }}>The Map</span>
        <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>{avg}%</span>
      </div>
    </button>
  );
});

// ---- The map: an Obsidian-style force-directed graph of the operation ------
// Root at the center, big goals as the inner ring (drawn as progress rings),
// projects and Today actions attach to whichever goal their words overlap —
// links emerge from content, nothing to maintain — and checklist items hang
// off their project as satellites. Canvas-rendered (same precedent as the
// waves), monochrome so the theme tint recolors it, physics is a small
// spring/repulsion sim. Drag nodes, drag space to pan, wheel to zoom, click a
// node for its detail card, double-click a project to open it.
type MapNode = {
  id: string; kind: "root" | "goal" | "project" | "action" | "item";
  label: string; r: number; x: number; y: number; vx: number; vy: number;
  pct?: number; done?: boolean; parentId?: string; refId?: string; // refId = the openable entity
};
type MapEdge = { a: number; b: number; rest: number };

const MAP_STOP = new Set(["the", "and", "for", "with", "site", "out", "get", "all", "new", "own"]);
const mapTokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length > 2 && !MAP_STOP.has(w));

function buildGraph(goals: Goal[], projects: Project[], actions: ActionItem[]) {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const idx = new Map<string, number>();
  const add = (n: MapNode) => { idx.set(n.id, nodes.length); nodes.push(n); return nodes.length - 1; };
  const link = (aId: string, bId: string, rest: number) => {
    const a = idx.get(aId), b = idx.get(bId);
    if (a !== undefined && b !== undefined) edges.push({ a, b, rest });
  };

  add({ id: "root", kind: "root", label: "KNOX // OPS", r: 11, x: 0, y: 0, vx: 0, vy: 0 });
  const goalTokens = goals.map(g => new Set([...mapTokens(g.title), ...mapTokens(g.notes || "")]));
  goals.forEach((g, i) => {
    const ang = (i / Math.max(goals.length, 1)) * Math.PI * 2 - Math.PI / 2;
    add({ id: g.id, kind: "goal", label: g.title, pct: g.percent, r: 8, x: Math.cos(ang) * 150, y: Math.sin(ang) * 150, vx: 0, vy: 0, refId: g.id });
    link("root", g.id, 160);
  });
  // attach a thing to the goal whose vocabulary it shares; orphans hang off root
  const bestGoal = (title: string) => {
    const t = mapTokens(title);
    let best = -1, score = 0;
    goalTokens.forEach((gt, i) => {
      const s = t.reduce((n, w) => n + (gt.has(w) ? 1 : 0), 0);
      if (s > score) { score = s; best = i; }
    });
    return best >= 0 ? goals[best].id : "root";
  };
  projects.forEach((p, i) => {
    const parent = bestGoal(p.title + " " + p.items.map(it => it.text).join(" "));
    const pi = idx.get(parent) ?? 0;
    const px = nodes[pi].x, py = nodes[pi].y;
    add({ id: `prj-${p.id}`, kind: "project", label: p.title, r: 5.5 + Math.min(p.items.length, 8) * 0.4, x: px + Math.cos(i * 2.1) * 80, y: py + Math.sin(i * 2.1) * 80, vx: 0, vy: 0, parentId: parent, refId: p.id, pct: p.items.length ? Math.round((p.items.filter(it => it.checked).length / p.items.length) * 100) : undefined });
    link(parent, `prj-${p.id}`, parent === "root" ? 200 : 95);
    p.items.forEach((it, j) => {
      add({ id: `itm-${it.id}`, kind: "item", label: it.text || "Untitled", r: 2.6, done: it.checked, x: px + Math.cos(j) * 120, y: py + Math.sin(j) * 120, vx: 0, vy: 0, parentId: `prj-${p.id}`, refId: p.id });
      link(`prj-${p.id}`, `itm-${it.id}`, 42);
    });
  });
  actions.forEach((a, i) => {
    const parent = bestGoal(a.title + " " + (a.notes || ""));
    add({ id: `act-${a.id}`, kind: "action", label: a.title, r: 4.5, done: a.done, x: Math.cos(i * 2.4) * 220, y: Math.sin(i * 2.4) * 220, vx: 0, vy: 0, parentId: parent, refId: a.id });
    link(parent, `act-${a.id}`, parent === "root" ? 210 : 105);
  });
  return { nodes, edges };
}

const GoalsMapModal = memo(function GoalsMapModal({ goals, projects, actions, brief, onClose, onSetPercent, onOpenProject, onOpenAction }: {
  goals: Goal[];
  projects: Project[];
  actions: ActionItem[];
  brief: string;
  onClose: () => void;
  onSetPercent: (id: string, percent: number) => void;
  onOpenProject: (id: string) => void;
  onOpenAction: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // the canvas engine registers listeners ONCE and reads the latest callbacks
  // through this ref — if the engine effect depended on the props directly, a
  // parent re-render (the clock ticks every second) would tear the whole thing
  // down each time: rAF loop, pan/zoom, hover, everything. That was the
  // "constantly refreshing" bug.
  const opsRef = useRef({ onOpenProject, onOpenAction });
  useEffect(() => { opsRef.current = { onOpenProject, onOpenAction }; });
  const [selected, setSelected] = useState<MapNode | null>(null);   // pinned by click
  const [hoverNode, setHoverNode] = useState<MapNode | null>(null); // live under the cursor
  const graphRef = useRef(buildGraph(goals, projects, actions));
  // sim temperature: forces scale by this and it decays to stillness, so the
  // graph settles instead of wobbling forever; grabbing a node reheats it
  const heatRef = useRef(1);
  // rebuild when data changes, preserving positions of survivors so a percent
  // nudge doesn't scatter the map
  useEffect(() => {
    const prev = new Map(graphRef.current.nodes.map(n => [n.id, n]));
    const next = buildGraph(goals, projects, actions);
    next.nodes.forEach(n => { const o = prev.get(n.id); if (o) { n.x = o.x; n.y = o.y; n.vx = o.vx; n.vy = o.vy; } });
    graphRef.current = next;
    heatRef.current = Math.max(heatRef.current, 0.5); // let the new layout re-settle
    setSelected(cur => (cur ? next.nodes.find(n => n.id === cur.id) ?? null : null));
    setHoverNode(cur => (cur ? next.nodes.find(n => n.id === cur.id) ?? null : null));
  }, [goals, projects, actions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0;
    // pan/zoom with flow: wheel sets targetScale, the loop eases toward it
    // while pinning the world point that was under the cursor
    const view = {
      x: 0, y: 0, scale: 1, targetScale: 1,
      anchor: null as null | { sx: number; sy: number; wx: number; wy: number },
    };
    let hoverId: string | null = null;
    let drag: { node?: MapNode; panning?: boolean; sx: number; sy: number } | null = null;

    const easeView = () => {
      const d = view.targetScale - view.scale;
      if (Math.abs(d) < 0.001) {
        if (view.anchor) { view.scale = view.targetScale; view.anchor = null; }
        return;
      }
      view.scale += d * 0.18;
      if (view.anchor) {
        view.x = view.anchor.sx - w / 2 - view.anchor.wx * view.scale;
        view.y = view.anchor.sy - h / 2 - view.anchor.wy * view.scale;
      }
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = w * dpr; canvas.height = h * dpr;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const toWorld = (cx: number, cy: number) => ({ x: (cx - w / 2 - view.x) / view.scale, y: (cy - h / 2 - view.y) / view.scale });
    const nodeAt = (cx: number, cy: number, slack = 0) => {
      const p = toWorld(cx, cy);
      const { nodes } = graphRef.current;
      let best: MapNode | null = null, bestD = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        // generous targets: the nearest node within its radius + slack wins,
        // so clicking near a small node still lands on it
        if (d < Math.max(n.r + 9, 15) + slack && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    const neighbors = (id: string) => {
      const { nodes, edges } = graphRef.current;
      const set = new Set([id]);
      edges.forEach(e => {
        if (nodes[e.a].id === id) set.add(nodes[e.b].id);
        if (nodes[e.b].id === id) set.add(nodes[e.a].id);
      });
      return set;
    };

    const tick = () => {
      const H = heatRef.current;
      // cold and untouched → perfectly still (this is what kills the wobble)
      if (H < 0.02 && !drag?.node) return;
      const { nodes, edges } = graphRef.current;
      // pin the root
      const root = nodes[0];
      if (root) { root.x = 0; root.y = 0; root.vx = 0; root.vy = 0; }
      // pairwise repulsion + a hard personal-space shove so labels don't stack
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { d2 = 1; dx = 1; dy = 0; }
        const d = Math.sqrt(d2);
        let f = Math.min(2600 / d2, 6);
        const minD = a.r + b.r + 22;
        if (d < minD) f += (minD - d) * 0.12;
        f *= H;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
      }
      // springs
      edges.forEach(e => {
        const a = graphRef.current.nodes[e.a], b = graphRef.current.nodes[e.b];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.max(Math.hypot(dx, dy), 0.01);
        const f = (d - e.rest) * 0.02 * H;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
      });
      nodes.forEach(n => {
        if (n.kind === "root") return;
        if (drag?.node?.id === n.id) { n.vx = 0; n.vy = 0; return; }
        n.vx *= 0.82; n.vy *= 0.82;
        const sp = Math.hypot(n.vx, n.vy);
        if (sp > 5) { n.vx = (n.vx / sp) * 5; n.vy = (n.vy / sp) * 5; }
        n.x += n.vx; n.y += n.vy;
      });
      heatRef.current = Math.max(H * 0.992, drag?.node ? 1 : 0.015);
    };

    const draw = () => {
      const { nodes, edges } = graphRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * (w / 2 + view.x), dpr * (h / 2 + view.y));
      const hood = hoverId ? neighbors(hoverId) : null;
      const alpha = (id: string) => (!hood ? 1 : hood.has(id) ? 1 : 0.18);
      // edges
      edges.forEach(e => {
        const a = nodes[e.a], b = nodes[e.b];
        const lit = hood && (hood.has(a.id) && hood.has(b.id)) && (a.id === hoverId || b.id === hoverId);
        ctx.strokeStyle = lit ? "rgba(232,232,232,0.4)" : `rgba(200,200,200,${0.09 * Math.min(alpha(a.id), alpha(b.id))})`;
        ctx.lineWidth = (lit ? 1.1 : 0.7) / view.scale;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      });
      // nodes
      nodes.forEach(n => {
        const A = alpha(n.id);
        const hot = n.id === hoverId || n.id === selected?.id;
        const r = n.r * (hot ? 1.25 : 1);
        ctx.globalAlpha = A;
        if (n.kind === "goal") {
          // progress ring: dim track, bright arc for percent, soft core
          ctx.strokeStyle = "#3a3a3a"; ctx.lineWidth = 2.4 / Math.sqrt(view.scale);
          ctx.beginPath(); ctx.arc(n.x, n.y, r + 3.4, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = "#e8e8e8";
          ctx.beginPath(); ctx.arc(n.x, n.y, r + 3.4, -Math.PI / 2, -Math.PI / 2 + ((n.pct ?? 0) / 100) * Math.PI * 2); ctx.stroke();
          ctx.fillStyle = hot ? "#e8e8e8" : "#b8b8b8";
          ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
        } else {
          const fills: Record<MapNode["kind"], string> = { root: "#f0f0f0", goal: "#cfcfcf", project: "#9a9a9a", action: n.done ? "#4a4a4a" : "#c8c8c8", item: n.done ? "#3a3a3a" : "#6f6f6f" };
          ctx.fillStyle = hot ? "#ffffff" : fills[n.kind];
          ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
          if (n.kind === "root") { ctx.strokeStyle = "#4a4a4a"; ctx.lineWidth = 1 / view.scale; ctx.beginPath(); ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2); ctx.stroke(); }
        }
        // labels: always for root/goal/project; actions+items when zoomed or lit
        if (n.kind === "root" || n.kind === "goal" || n.kind === "project" || hot || view.scale > 1.5) {
          const fs = (n.kind === "item" ? 8.5 : n.kind === "action" ? 9 : 10) / Math.sqrt(view.scale);
          ctx.font = `${fs}px 'Courier Prime', monospace`;
          ctx.textAlign = "center";
          ctx.fillStyle = hot ? "#f0f0f0" : n.kind === "item" ? "#6a6a6a" : "#9a9a9a";
          const lbl = n.label.length > 26 ? n.label.slice(0, 26) + "…" : n.label;
          ctx.fillText(lbl + (n.kind === "goal" ? ` ${n.pct}%` : ""), n.x, n.y + r + 12 / Math.sqrt(view.scale));
        }
        ctx.globalAlpha = 1;
      });
    };

    // paint frame one synchronously — the rAF loop takes over from there
    const loop = () => { tick(); easeView(); draw(); raf = requestAnimationFrame(loop); };
    tick(); draw();
    raf = requestAnimationFrame(loop);

    const pos = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onPointerDown = (e: PointerEvent) => {
      const p = pos(e);
      const n = nodeAt(p.x, p.y);
      drag = n ? { node: n, sx: p.x, sy: p.y } : { panning: true, sx: p.x, sy: p.y };
      if (drag.panning) view.anchor = null; // a pan takes over from any zoom glide
      if (n && n.kind !== "root") heatRef.current = 1; // grabbing reheats the sim
      canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      const p = pos(e);
      if (drag?.node) {
        if (drag.node.kind !== "root") {
          const wp = toWorld(p.x, p.y);
          drag.node.x = wp.x; drag.node.y = wp.y;
          heatRef.current = 1;
        }
      } else if (drag?.panning) {
        view.x += p.x - drag.sx; view.y += p.y - drag.sy;
        drag.sx = p.x; drag.sy = p.y;
      } else {
        // sticky hover: keep the current node while the cursor is anywhere
        // near it, so the summary panel doesn't flicker between rows
        const cur = hoverId ? graphRef.current.nodes.find(n => n.id === hoverId) : null;
        const still = cur && (() => {
          const wp = toWorld(p.x, p.y);
          return Math.hypot(cur.x - wp.x, cur.y - wp.y) < Math.max(cur.r + 9, 15) + 10;
        })();
        const n = still ? cur! : nodeAt(p.x, p.y);
        if ((n?.id ?? null) !== hoverId) {
          hoverId = n?.id ?? null;
          setHoverNode(n ?? null);
        }
        canvas.style.cursor = n ? "pointer" : "grab";
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const p = pos(e);
      const moved = drag ? Math.hypot(p.x - drag.sx, p.y - drag.sy) : 0;
      // capture VALUES before clearing drag: the setSelected updater runs after
      // this handler finishes, when `drag` is already null — reading through it
      // there crashed the app on every node click
      const node = drag?.node ?? null;
      const panning = !!drag?.panning;
      drag = null;
      if (node && moved < 6) setSelected(cur => (cur?.id === node.id ? null : node)); // click pins, click again unpins
      else if (panning && moved < 6) setSelected(null);
    };
    const onDblClick = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      const n = nodeAt(e.clientX - r.left, e.clientY - r.top, 4);
      if (!n || !n.refId) return;
      if (n.kind === "project" || n.kind === "item") opsRef.current.onOpenProject(n.refId);
      if (n.kind === "action") opsRef.current.onOpenAction(n.refId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      const before = toWorld(cx, cy);
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      // compound the TARGET so fast wheeling accumulates; the loop glides there
      view.targetScale = Math.max(0.35, Math.min(2.8, view.targetScale * factor));
      view.anchor = { sx: cx, sy: cy, wx: before.x, wy: before.y };
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("wheel", onWheel);
    };
    // ONCE. The engine must outlive parent re-renders; callbacks flow in
    // through opsRef instead of deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const avg = goals.length ? Math.round(goals.reduce((n, g) => n + g.percent, 0) / goals.length) : 0;
  // the summary panel follows the cursor; a click pins it in place
  const focus = hoverNode ?? selected;
  const fGoal = focus?.kind === "goal" ? goals.find(g => g.id === focus.refId) : null;
  const fProject = focus && (focus.kind === "project" || focus.kind === "item") ? projects.find(p => p.id === focus.refId) : null;
  const fAction = focus?.kind === "action" ? actions.find(a => a.id === focus.refId) : null;
  const fItem = focus?.kind === "item" ? fProject?.items.find(i => `itm-${i.id}` === focus.id) : null;
  const childrenOf = (id: string) => graphRef.current.nodes.filter(n => n.parentId === id);
  const goalOfNode = (n: MapNode | null) => (n?.parentId ? goals.find(g => g.id === n.parentId) : null);

  const monoLabel: React.CSSProperties = { fontFamily: "'JetBrains Mono', monospace", fontSize: 8.5, letterSpacing: "0.14em", color: "#808080", textTransform: "uppercase" };
  const openBtn: React.CSSProperties = { background: "rgba(255,255,255,0.04)", border: "1px solid #3a3a3a", color: "#9a9a9a", fontSize: 9, padding: "4px 10px", cursor: "pointer", borderRadius: 3, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.1em", textTransform: "uppercase" };

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(6,7,9,0.97)", zIndex: 9000, display: "flex", flexDirection: "column", fontFamily: "'DM Sans', sans-serif", animation: "fadeIn 0.18s ease-out" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px 10px", borderBottom: "1px solid #1a1a1a", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <h2 style={{ margin: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 10, fontWeight: 400, letterSpacing: "0.16em", textTransform: "uppercase", color: "#f0f0f0" }}>The Map</h2>
          <div style={{ width: 110 }}><ProgressBar pct={avg} /></div>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>{avg}%</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.1em", color: "#5f5f5f" }}>DRAG · WHEEL ZOOMS · CLICK SELECTS · DOUBLE-CLICK OPENS</span>
          <button onClick={onClose} aria-label="Close the map" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 20, lineHeight: 1, padding: 0 }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
        </div>
      </div>

      {/* the Brief — Cowork's daily read on how everything fits together */}
      {brief.trim() && (
        <div style={{ padding: "9px 20px", borderBottom: "1px solid #1a1a1a", flexShrink: 0 }}>
          <p style={{ margin: 0, fontSize: 11.5, color: "#9a9a9a", fontStyle: "italic", lineHeight: 1.55 }}>{brief}</p>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        {/* the summary rail: hover fills it live, a click pins it */}
        <aside style={{ width: 300, flexShrink: 0, borderRight: "1px solid #1a1a1a", padding: "16px 18px", overflowY: "auto", scrollbarWidth: "none" }}>
          <div style={{ ...monoLabel, marginBottom: 12, display: "flex", justifyContent: "space-between" }}>
            <span>{fItem ? "Item" : fProject ? "Project" : fGoal ? "Big Goal" : fAction ? "Today" : "Overview"}</span>
            {selected && !hoverNode && <span style={{ color: "#5f5f5f" }}>pinned · click space to unpin</span>}
          </div>

          {fItem && fProject ? (
            <>
              <div style={{ fontSize: 13.5, color: fItem.checked ? "#8a8a8a" : "#f0f0f0", textDecoration: fItem.checked ? "line-through" : "none", lineHeight: 1.4, marginBottom: 8 }}>{fItem.text || "Untitled"}</div>
              <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "#9a9a9a", lineHeight: 1.5 }}>
                {fItem.checked ? "Done." : "Still open."} One of {fProject.items.length} item{fProject.items.length === 1 ? "" : "s"} in <span style={{ color: "#cfcfcf", textTransform: "capitalize" }}>{fProject.title}</span>.
              </p>
              <button onClick={() => onOpenProject(fProject.id)} style={openBtn}>Open project →</button>
            </>
          ) : fProject ? (
            <>
              <div style={{ fontSize: 14, color: "#f0f0f0", textTransform: "capitalize", lineHeight: 1.35, marginBottom: 8 }}>{fProject.title}</div>
              <div style={{ marginBottom: 4 }}><ProgressBar pct={fProject.items.length ? Math.round((fProject.items.filter(i => i.checked).length / fProject.items.length) * 100) : 0} height={5} /></div>
              <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080", marginBottom: 10 }}>
                {fProject.items.filter(i => i.checked).length}/{fProject.items.length} done
                {goalOfNode(focus) ? <> · feeds <span style={{ color: "#cfcfcf" }}>{goalOfNode(focus)!.title}</span></> : null}
              </div>
              {fProject.items.slice(0, 9).map(it => (
                <div key={it.id} style={{ display: "flex", gap: 7, alignItems: "baseline", marginBottom: 5 }}>
                  <span style={{ fontSize: 10, color: it.checked ? "#cfcfcf" : "#555", flexShrink: 0 }}>{it.checked ? "▪" : "▫"}</span>
                  <span style={{ fontSize: 11.5, lineHeight: 1.4, color: it.checked ? "#6f6f6f" : "#9a9a9a", textDecoration: it.checked ? "line-through" : "none", overflowWrap: "break-word", minWidth: 0 }}>{it.text || "Untitled"}</span>
                </div>
              ))}
              {fProject.items.length > 9 && <div style={{ ...monoLabel, margin: "4px 0 8px" }}>+{fProject.items.length - 9} more</div>}
              <div style={{ marginTop: 10 }}><button onClick={() => onOpenProject(fProject.id)} style={openBtn}>Open project →</button></div>
            </>
          ) : fGoal ? (
            <>
              <div style={{ fontSize: 14, color: "#f0f0f0", lineHeight: 1.35, marginBottom: 8 }}>{fGoal.title}</div>
              <div
                role="slider" tabIndex={0} aria-label={`Progress on ${fGoal.title}`}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={fGoal.percent}
                title="Click to set progress; arrow keys nudge by 5"
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onSetPercent(fGoal.id, Math.round(((e.clientX - r.left) / r.width) * 20) * 5); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); onSetPercent(fGoal.id, fGoal.percent + 5); }
                  if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); onSetPercent(fGoal.id, fGoal.percent - 5); }
                }}
                style={{ cursor: "pointer", padding: "3px 0", marginBottom: 4 }}
              ><ProgressBar pct={fGoal.percent} height={5} /></div>
              <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080", marginBottom: 8 }}>{fGoal.percent}%</div>
              {fGoal.notes?.trim() && <p style={{ margin: "0 0 12px", fontSize: 11.5, color: "#9a9a9a", lineHeight: 1.55 }}>{fGoal.notes}</p>}
              {childrenOf(fGoal.id).length > 0 && (
                <>
                  <div style={{ ...monoLabel, margin: "0 0 7px" }}>Feeding this</div>
                  {childrenOf(fGoal.id).map(c => (
                    <div key={c.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 5 }}>
                      <span style={{ fontSize: 11.5, color: c.done ? "#6f6f6f" : "#9a9a9a", textDecoration: c.done ? "line-through" : "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, textTransform: c.kind === "project" ? "capitalize" : "none" }}>{c.label}</span>
                      <span style={{ ...monoLabel, flexShrink: 0 }}>{c.kind === "project" ? `${c.pct ?? 0}%` : c.kind === "action" ? (c.done ? "done" : "today") : ""}</span>
                    </div>
                  ))}
                </>
              )}
            </>
          ) : fAction ? (
            <>
              <div style={{ fontSize: 14, color: fAction.done ? "#8a8a8a" : "#f0f0f0", textDecoration: fAction.done ? "line-through" : "none", lineHeight: 1.35, marginBottom: 8 }}>{fAction.title}</div>
              <div style={{ ...monoLabel, marginBottom: 8 }}>{fAction.done ? "Done" : "On today's board"}{fAction.plan?.trim() ? " · has a plan" : " · no plan written"}</div>
              {fAction.notes?.trim() && <p style={{ margin: "0 0 10px", fontSize: 11.5, color: "#9a9a9a", lineHeight: 1.55 }}>{fAction.notes}</p>}
              <button onClick={() => onOpenAction(fAction.id)} style={openBtn}>Open plan →</button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 14, color: "#f0f0f0", marginBottom: 8 }}>The whole operation</div>
              <div style={{ marginBottom: 4 }}><ProgressBar pct={avg} height={5} /></div>
              <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080", marginBottom: 12 }}>
                {avg}% · {projects.length} project{projects.length === 1 ? "" : "s"} · {projects.reduce((n, p) => n + p.items.filter(i => !i.checked).length, 0)} open items · today {actions.filter(a => a.done).length}/{actions.length}
              </div>
              {goals.map(g => (
                <div key={g.id} style={{ marginBottom: 11 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                    <span style={{ fontSize: 12, color: "#cfcfcf", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{g.title}</span>
                    <span style={{ ...monoLabel, flexShrink: 0 }}>{g.percent}%</span>
                  </div>
                  <ProgressBar pct={g.percent} height={3} />
                  {g.notes?.trim() && <p style={{ margin: "5px 0 0", fontSize: 10.5, color: "#808080", lineHeight: 1.45 }}>{g.notes}</p>}
                </div>
              ))}
              <p style={{ margin: "6px 0 0", fontSize: 10.5, color: "#808080", lineHeight: 1.5 }}>Hover anything on the map for its story. Click to pin it here.</p>
            </>
          )}
        </aside>

        <div style={{ flex: 1, position: "relative", minWidth: 0 }}>
          <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none" }} />
        </div>
      </div>
    </div>,
    document.body
  );
});

function ProjectModal({ project, list, onClose, onAddItem, onDeleteItem, onToggleItem, onEditItem, onEditTitle, onArchive, onMove, onReorderItems, onExtractItem, onSaveNotes, onSaveLinks }: {
  project: Project;
  list: "Short Term" | "Long Term" | null; // which list the project is in (for the Move control)
  onClose: () => void;
  onToggleItem: (projectId: string, itemId: string, checked: boolean) => void;
  onAddItem: (projectId: string, text: string) => void;
  onDeleteItem: (projectId: string, itemId: string) => void;
  onEditItem: (projectId: string, itemId: string, text: string) => void;
  onEditTitle: (id: string, title: string) => Promise<void>;
  onArchive: (id: string) => void;
  onMove: (id: string, target: "Short Term" | "Long Term") => void;
  onReorderItems: (projectId: string, items: ChecklistItem[]) => void; // drag-reorder the checklist
  onExtractItem: (projectId: string, itemId: string) => void; // drag an item out of the checklist → its own task
  onSaveNotes: (projectId: string, notes: string) => void; // autosave the project notes
  onSaveLinks: (projectId: string, links: SavedLink[]) => void; // the project's saved reference links
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(project.title);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState("");
  const [newItem, setNewItem] = useState("");
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState(false); // distraction-free: hide the checklist, widen the notes
  const [itemOver, setItemOver] = useState<{ id: string; side: "top" | "bottom" } | null>(null); // reorder drop indicator
  const addRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const isTemp = project.id.startsWith("temp-");
  const titleId = "proj-modal-title";
  const accent = `hsl(${taskHue(projectWeight(project))}, 55%, 62%)`;

  useEffect(() => { setTitleValue(project.title); }, [project.title]);
  useEffect(() => {
    // Escape closes the modal, but not while renaming (that Escape cancels the edit)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !editingTitle) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editingTitle]);
  // NOTE: deliberately do NOT autofocus the checklist's add-item box. The notes
  // are the main canvas — NotesEditor puts the cursor there so that opening a
  // project and just typing goes into the notes, not the sidebar's add field.
  // return focus to whatever opened the modal when it closes
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => { try { opener?.focus?.(); } catch {} };
  }, []);
  // keep Tab focus inside the dialog
  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusables = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')
    ).filter(el => !el.hasAttribute("disabled") && el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const submitTitle = async () => {
    const t = titleValue.trim();
    if (t && t !== project.title) await onEditTitle(project.id, t);
    setEditingTitle(false);
  };
  const submitItem = () => {
    const t = newItem.trim();
    if (!t || isTemp) return;
    onAddItem(project.id, t);
    setNewItem("");
    setTimeout(() => addRef.current?.focus(), 0);
  };

  // Copy the whole project — title + every checklist item (as a markdown task
  // list, preserving checked state) — to the clipboard.
  const copyAll = async () => {
    const lines = [project.title];
    if (project.items.length) {
      lines.push("");
      for (const it of project.items) lines.push(`- [${it.checked ? "x" : " "}] ${it.text || "Untitled"}`);
    }
    const text = lines.join("\n");
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      // fallback for non-secure contexts / older browsers
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return createPortal(
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.62)",
        backdropFilter: "blur(5px)", WebkitBackdropFilter: "blur(5px)",
        zIndex: 9000, display: "grid", placeItems: "center", padding: 16,
        fontFamily: "'DM Sans', sans-serif", animation: "fadeIn 0.18s ease-out",
      }}
    >
      <div
        ref={dialogRef}
        role="dialog" aria-modal="true" aria-labelledby={titleId}
        onKeyDown={onDialogKeyDown}
        style={{
          width: "min(2100px, 95vw)", height: "93vh",
          background: "rgba(11,13,17,0.94)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
          border: "1px solid #333", borderRadius: 8,
          display: "flex", flexDirection: "column", overflow: "hidden",
          boxShadow: "0 30px 80px rgba(0,0,0,0.75)", position: "relative",
          animation: "modalIn 0.2s ease-out",
        }}>
        {/* header: warmth dot · editable title · focus · close */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px 13px", borderBottom: "1px solid #202020", flexShrink: 0 }}>
          <span aria-hidden style={{ width: 9, height: 9, borderRadius: "50%", background: accent, boxShadow: `0 0 10px ${accent}`, flexShrink: 0 }} />
          {editingTitle ? (
            <input autoFocus value={titleValue} onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submitTitle(); if (e.key === "Escape") { e.stopPropagation(); setTitleValue(project.title); setEditingTitle(false); } }}
              onBlur={submitTitle}
              style={{ flex: 1, background: "#1a1a1a", border: "1px solid #333", color: "#f0f0f0", fontSize: 20, padding: "3px 8px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 4, minWidth: 0 }} />
          ) : (
            <h2 id={titleId} onClick={() => !isTemp && setEditingTitle(true)} title={isTemp ? undefined : "Click to rename"}
              style={{ margin: 0, fontSize: 20, fontWeight: 500, color: "#f0f0f0", lineHeight: 1.25, cursor: isTemp ? "default" : "pointer", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{project.title}</h2>
          )}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button onClick={() => setFocus(f => !f)} aria-pressed={focus} title="Focus — hide the checklist and widen the notes"
              style={{ background: focus ? "rgba(255,255,255,0.09)" : "none", border: "1px solid #3a3a3a", cursor: "pointer", color: focus ? "#e8e8e8" : "#9a9a9a", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 3, transition: "color 0.15s, background 0.15s" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#e8e8e8")} onMouseLeave={(e) => (e.currentTarget.style.color = focus ? "#e8e8e8" : "#9a9a9a")}>Focus</button>
            <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 20, lineHeight: 1, padding: "0 2px", transition: "color 0.15s" }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
          </div>
        </div>

        {/* body: notes ARE the page; the checklist is a small floating card far right */}
        <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
            <NotesEditor value={project.notes || ""} onSave={(v) => onSaveNotes(project.id, v)} />
          </div>

          {!focus && (
          <div style={{ width: 228, flexShrink: 0, display: "flex", flexDirection: "column", gap: 10, margin: "14px 12px 14px 0", minHeight: 0 }}>
            <aside ref={asideRef} style={{
              flex: "1 1 auto", padding: "12px 3px 8px",
              background: "rgba(255,255,255,0.022)", border: "1px solid #1c1c1c", borderRadius: 8,
              display: "flex", flexDirection: "column", minHeight: 0,
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px 9px" }}>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.16em", color: "#6a6a6a", textTransform: "uppercase" }}>Checklist</span>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#5a5a5a" }}>{project.items.length}</span>
              </div>

              <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", minHeight: 40, padding: "0 14px" }}>
                {project.items.length === 0 ? (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 0" }}>
                    <p style={{ color: "#808080", fontSize: 12, textAlign: "center" }}>No items yet.<br />Add one below, or drag one out to make it a task.</p>
                  </div>
                ) : project.items.map((it) => {
                  const temp = it.id.startsWith("temp-");
                  const draggableItem = !temp && editingItemId !== it.id;
                  return (
                    <div
                      key={it.id}
                      draggable={draggableItem}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", it.id);
                        e.dataTransfer.setData("x-checklist", "");
                        e.dataTransfer.effectAllowed = "move";
                        e.currentTarget.style.opacity = "0.4";
                      }}
                      onDragEnd={(e) => {
                        e.currentTarget.style.opacity = "1";
                        // released outside the checklist column → pull it out into its own task
                        const r = asideRef.current?.getBoundingClientRect();
                        const outside = r ? (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) : false;
                        if (outside && !temp) onExtractItem(project.id, it.id);
                        setItemOver(null);
                      }}
                      onDragOver={(e) => {
                        if (!e.dataTransfer.types.includes("x-checklist")) return;
                        e.preventDefault();
                        const b = e.currentTarget.getBoundingClientRect();
                        setItemOver({ id: it.id, side: e.clientY - b.top < b.height / 2 ? "top" : "bottom" });
                      }}
                      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setItemOver(cur => (cur?.id === it.id ? null : cur)); }}
                      onDrop={(e) => {
                        const draggedId = e.dataTransfer.getData("text/plain");
                        const side = itemOver?.id === it.id ? itemOver.side : "top";
                        setItemOver(null);
                        if (!draggedId || draggedId === it.id || !e.dataTransfer.types.includes("x-checklist")) return;
                        e.preventDefault(); e.stopPropagation();
                        const dr = project.items.find(x => x.id === draggedId);
                        if (!dr) return;
                        const arr = project.items.filter(x => x.id !== draggedId);
                        const ti = arr.findIndex(x => x.id === it.id);
                        if (ti < 0) return;
                        arr.splice(side === "top" ? ti : ti + 1, 0, dr);
                        onReorderItems(project.id, arr);
                      }}
                      className="reveal-row"
                      style={{
                        display: "flex", alignItems: "flex-start", gap: 10, padding: "7px 0", borderBottom: "1px solid #1a1a1a",
                        cursor: draggableItem ? "grab" : "default",
                        boxShadow: itemOver?.id === it.id ? (itemOver.side === "top" ? "inset 0 2px 0 #8a8a8a" : "inset 0 -2px 0 #8a8a8a") : "none",
                      }}
                    >
                      {/* check toggle — the item stays, struck through, so progress can count it */}
                      <button
                        disabled={temp} title={it.checked ? "Uncheck" : "Check off"} aria-label={it.checked ? "Uncheck item" : "Check off item"} aria-pressed={it.checked}
                        onClick={() => onToggleItem(project.id, it.id, !it.checked)}
                        style={{
                          width: 18, height: 18, flexShrink: 0, marginTop: 1,
                          background: it.checked ? "#20301f" : "#1e1e1e",
                          border: `1px solid ${it.checked ? "#3f6f4a" : "#505050"}`,
                          borderRadius: 3, color: it.checked ? "#7bd88f" : "#aaa", lineHeight: 1,
                          cursor: temp ? "default" : "pointer", opacity: temp ? 0.4 : 1,
                          display: "flex", alignItems: "center", justifyContent: "center",
                          transition: "color 0.15s, border-color 0.15s, background 0.15s",
                        }}
                        onMouseEnter={(e) => { if (temp || it.checked) return; e.currentTarget.style.color = "#fff"; e.currentTarget.style.borderColor = "#aaa"; }}
                        onMouseLeave={(e) => { if (it.checked) return; e.currentTarget.style.color = "#aaa"; e.currentTarget.style.borderColor = "#505050"; }}
                      >{it.checked ? <CheckIcon size={10} /> : null}</button>
                      {editingItemId === it.id ? (
                        <input autoFocus value={itemDraft} onChange={(e) => setItemDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") { onEditItem(project.id, it.id, itemDraft); setEditingItemId(null); } if (e.key === "Escape") setEditingItemId(null); }}
                          onBlur={() => { onEditItem(project.id, it.id, itemDraft); setEditingItemId(null); }}
                          style={{ flex: 1, minWidth: 0, background: "#1a1a1a", border: "1px solid #333", color: "#ddd", fontSize: 13, padding: "2px 6px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 3 }} />
                      ) : (
                        <span onClick={() => { if (!temp) { setEditingItemId(it.id); setItemDraft(it.text); } }} title={temp ? undefined : "Click to edit"}
                          style={{
                            flex: 1, fontSize: 12, lineHeight: 1.4, minWidth: 0, wordBreak: "break-word",
                            cursor: temp ? "default" : "text",
                            color: it.checked ? "#6f6f6f" : "#9a9a9a",
                            textDecoration: it.checked ? "line-through" : "none",
                            transition: "color 0.15s",
                          }}
                        >{it.text || "Untitled"}</span>
                      )}
                      <button
                        className="row-action" disabled={temp} title="Remove" aria-label={`Remove "${it.text || "item"}"`}
                        onClick={() => onDeleteItem(project.id, it.id)}
                        style={{ background: "none", border: "none", cursor: temp ? "default" : "pointer", color: "#808080", fontSize: 12, lineHeight: 1, padding: "2px 2px 0", flexShrink: 0, transition: "color 0.15s, opacity 0.15s" }}
                        onMouseEnter={(e) => (e.currentTarget.style.color = "#c06464")}
                        onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}
                      >✕</button>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: "flex", gap: 5, padding: "9px 14px 4px" }}>
                <input ref={addRef} value={newItem} onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitItem(); }}
                  placeholder={isTemp ? "Saving project…" : "Add item…"} disabled={isTemp}
                  style={{ flex: 1, minWidth: 0, background: "rgba(255,255,255,0.03)", border: "1px solid #262626", color: "#bbb", fontSize: 11, padding: "5px 7px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 3, opacity: isTemp ? 0.5 : 1 }} />
                <button onClick={submitItem} disabled={isTemp} style={{ background: "rgba(255,255,255,0.04)", border: "1px solid #3a3a3a", color: "#9a9a9a", fontSize: 10, padding: "4px 9px", cursor: isTemp ? "default" : "pointer", borderRadius: 3, flexShrink: 0, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.1em", opacity: isTemp ? 0.5 : 1 }}>ADD</button>
              </div>

              <div style={{ padding: "7px 14px 4px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button onClick={copyAll} aria-label="Copy project contents to clipboard" style={{ background: "none", border: "1px solid #4a4a4a", cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", color: copied ? "#7bd88f" : "#9a9a9a", textTransform: "uppercase", padding: "4px 9px", borderRadius: 3, borderColor: copied ? "#3f6f4a" : "#4a4a4a", transition: "color 0.15s, border-color 0.15s", display: "inline-flex", alignItems: "center", gap: 5 }}
                    onMouseEnter={(e) => { if (!copied) { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; } }} onMouseLeave={(e) => { if (!copied) { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#4a4a4a"; } }}
                  >{copied ? <>Copied <CheckIcon size={9} /></> : "Copy"}</button>
                  {list && !isTemp && (
                    <button onClick={() => { onMove(project.id, list === "Short Term" ? "Long Term" : "Short Term"); onClose(); }} style={{ background: "none", border: "1px solid #4a4a4a", cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", color: "#9a9a9a", textTransform: "uppercase", padding: "4px 9px", borderRadius: 3, transition: "color 0.15s, border-color 0.15s" }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; }} onMouseLeave={(e) => { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#4a4a4a"; }}
                    >{list === "Short Term" ? "→ Long Term" : "→ Short Term"}</button>
                  )}
                </div>
                <button onClick={() => onArchive(project.id)} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.15em", color: "#808080", textTransform: "uppercase", padding: 0, transition: "color 0.15s" }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = "#c06464")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>Archive</button>
              </div>
            </aside>

            <LinksCard links={parseLinks(project.links || "")} onChange={(next) => onSaveLinks(project.id, next)} />
          </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// A little note box for a client — opened by clicking the client's name. The name
// stays editable (click it), and the note autosaves when the box closes.
function ClientNoteModal({ client, onClose, onSaveNotes, onEditTitle }: {
  client: Task;
  onClose: () => void;
  onSaveNotes: (id: string, notes: string) => void;
  onEditTitle: (id: string, title: string) => Promise<void>;
}) {
  const [notes, setNotes] = useState(client.notes || "");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(client.title);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const isTemp = client.id.startsWith("temp-");

  useEffect(() => { setNotes(client.notes || ""); }, [client.notes]);
  useEffect(() => { setTitleValue(client.title); }, [client.title]);
  useEffect(() => { if (!isTemp) setTimeout(() => taRef.current?.focus(), 60); }, [isTemp]);

  // persist the note (if it changed) as the box closes
  const close = useCallback(() => {
    if (!isTemp && (client.notes || "") !== notesRef.current) onSaveNotes(client.id, notesRef.current);
    onClose();
  }, [isTemp, client.notes, client.id, onSaveNotes, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !editingTitle) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, editingTitle]);

  const submitTitle = async () => {
    const t = titleValue.trim();
    if (t && t !== client.title) await onEditTitle(client.id, t);
    setEditingTitle(false);
  };

  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: 9000, display: "grid", placeItems: "center", fontFamily: "'DM Sans', sans-serif", animation: "fadeIn 0.18s ease-out" }}>
      <div role="dialog" aria-modal="true" aria-label={`Notes for ${client.title}`}
        style={{ width: "min(360px, 92vw)", background: "rgba(12,14,18,0.92)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", border: "1px solid #3a3a3a", borderRadius: 6, padding: "16px 18px", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,0.7)", position: "relative", animation: "modalIn 0.2s ease-out" }}>
        <div style={{ position: "absolute", top: -1, left: 16, width: 32, height: 1, background: "#999" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
          {editingTitle ? (
            <input autoFocus value={titleValue} onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submitTitle(); if (e.key === "Escape") { e.stopPropagation(); setTitleValue(client.title); setEditingTitle(false); } }}
              onBlur={submitTitle}
              style={{ flex: 1, background: "#1a1a1a", border: "1px solid #333", color: "#e8e8e8", fontSize: 15, padding: "4px 8px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 3, minWidth: 0 }} />
          ) : (
            <h2 onClick={() => !isTemp && setEditingTitle(true)} title={isTemp ? undefined : "Click to rename"}
              style={{ margin: 0, fontSize: 15, color: "#e8e8e8", fontWeight: 500, cursor: isTemp ? "default" : "text", minWidth: 0, overflowWrap: "anywhere" }}>{client.title}</h2>
          )}
          <button onClick={close} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 18, lineHeight: 1, padding: 0, flexShrink: 0 }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
        </div>
        <textarea ref={taRef} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder={isTemp ? "Saving client…" : "Write a note…"} rows={6} disabled={isTemp}
          style={{ width: "100%", boxSizing: "border-box", background: "#1a1a1a", border: "1px solid #333", color: "#ddd", fontSize: 13, padding: "8px 10px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 4, resize: "vertical", lineHeight: 1.5, minHeight: 96 }} />
        <div style={{ marginTop: 8, fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.12em", color: "#6a6a6a", textTransform: "uppercase" }}>Saved automatically on close</div>
      </div>
    </div>,
    document.body
  );
}

// Edit a scheduled event — title, date, optional time, and type. Opened by
// clicking an event in Up Next.
function EventEditModal({ event, onClose, onSave, onDelete }: {
  event: Event;
  onClose: () => void;
  onSave: (id: string, title: string, date: string, time: string, type: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const [title, setTitle] = useState(event.title);
  const [date, setDate] = useState(event.editDate || "");
  const [time, setTime] = useState(event.editTime || "");
  const [type, setType] = useState(event.type || "");
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const isTemp = event.id.startsWith("temp-");

  useEffect(() => { setTimeout(() => titleRef.current?.focus(), 60); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canSave = !!title.trim() && !!date && !isTemp && !saving;
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    await onSave(event.id, title.trim(), date, time, type);
    onClose();
  };

  const field: React.CSSProperties = { background: "#1a1a1a", border: "1px solid #333", color: "#ddd", fontSize: 13, padding: "6px 8px", fontFamily: "'DM Sans', sans-serif", outline: "none", borderRadius: 3, colorScheme: "dark" };
  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: 9000, display: "grid", placeItems: "center", fontFamily: "'DM Sans', sans-serif", animation: "fadeIn 0.18s ease-out" }}>
      <div role="dialog" aria-modal="true" aria-label="Edit event"
        style={{ width: "min(380px, 92vw)", background: "rgba(12,14,18,0.92)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)", border: "1px solid #3a3a3a", borderRadius: 6, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 20px 60px rgba(0,0,0,0.7)", position: "relative", animation: "modalIn 0.2s ease-out" }}>
        <div style={{ position: "absolute", top: -1, left: 16, width: 32, height: 1, background: "#999" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 2 }}>
          <h2 style={{ margin: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 10, fontWeight: 400, letterSpacing: "0.16em", textTransform: "uppercase", color: "#f0f0f0" }}>Edit Event</h2>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 18, lineHeight: 1, padding: 0 }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ccc")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>✕</button>
        </div>
        <input ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") save(); }} placeholder="Event…" aria-label="Event name" style={field} />
        <div style={{ display: "flex", gap: 8 }}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" style={{ ...field, flex: 1, minWidth: 0 }} />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time (optional)" title="Time (optional)" style={{ ...field, flex: 1, minWidth: 0 }} />
        </div>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" style={{ ...field, cursor: "pointer" }}>
          <option value="">Type…</option>
          <option value="Appointment">Appointment</option>
          <option value="Meeting">Meeting</option>
          <option value="Deadline">Deadline</option>
          <option value="Personal">Personal</option>
        </select>
        <div style={{ marginTop: 6, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <button onClick={() => { onDelete(event.id); onClose(); }} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.15em", color: "#808080", textTransform: "uppercase", padding: 0, transition: "color 0.15s" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#c06464")} onMouseLeave={(e) => (e.currentTarget.style.color = "#808080")}>Delete</button>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={onClose} style={{ background: "none", border: "1px solid #333", color: "#9a9a9a", fontSize: 11, padding: "5px 12px", borderRadius: 3, cursor: "pointer", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase" }}>Cancel</button>
            <button onClick={save} disabled={!canSave} style={{ background: "#1e1e1e", border: "1px solid #505050", color: "#ddd", fontSize: 11, padding: "5px 14px", borderRadius: 3, cursor: canSave ? "pointer" : "default", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.12em", textTransform: "uppercase", opacity: canSave ? 1 : 0.5 }}>{saving ? "Saving…" : "Save"}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ---- Quick capture ("make task") -------------------------------------------
// One input that routes by what you typed: anything with a recognisable date or
// time ("lunch fri 12pm", "dentist 8/21", "call bob tomorrow") becomes a
// Schedule entry; everything else becomes a Short Term task. The matched date
// words are stripped so the title stays clean.
const QC_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const QC_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function parseQuickCapture(raw: string):
  | { kind: "task"; title: string }
  | { kind: "event"; title: string; date: string; time: string } {
  let s = ` ${raw.trim()} `;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let date: Date | null = null;
  let time = "";

  const take = (m: RegExpMatchArray | null) => { if (m) s = s.replace(m[0], " "); return m; };

  // time — "3pm", "3:30pm", "at 3pm", "15:00"
  let m = take(s.match(/ (?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm) /i));
  if (m) {
    let h = parseInt(m[1], 10) % 12;
    if (m[3].toLowerCase() === "pm") h += 12;
    time = `${String(h).padStart(2, "0")}:${m[2] || "00"}`;
  } else if ((m = take(s.match(/ (?:at )?(\d{1,2}):(\d{2}) /)))) {
    time = `${String(parseInt(m[1], 10)).padStart(2, "0")}:${m[2]}`;
  }

  // date — relative words, weekday names, month-day, numeric m/d
  if (take(s.match(/ (today|tonight) /i))) date = today;
  else if (take(s.match(/ (tomorrow|tmrw|tmr) /i))) date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  else if ((m = take(s.match(new RegExp(` (?:this |next |on )?(${QC_WEEKDAYS.join("|")}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun) `, "i"))))) {
    const target = QC_WEEKDAYS.findIndex(d => d.startsWith(m![1].toLowerCase().slice(0, 3)));
    const ahead = ((target - now.getDay() + 7) % 7) || 7; // bare weekday = its next occurrence
    date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
  } else if ((m = take(s.match(new RegExp(` (?:on )?(${QC_MONTHS.join("|")}|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.? (\\d{1,2})(?:st|nd|rd|th)? `, "i"))))) {
    const mo = QC_MONTHS.findIndex(x => x.startsWith(m![1].toLowerCase().slice(0, 3)));
    date = new Date(now.getFullYear(), mo, parseInt(m![2], 10));
    if (date < today) date = new Date(now.getFullYear() + 1, mo, parseInt(m![2], 10));
  } else if ((m = take(s.match(/ (?:on )?(\d{1,2})[\/\-](\d{1,2}) /)))) {
    const mo = parseInt(m[1], 10) - 1, d = parseInt(m[2], 10);
    date = new Date(now.getFullYear(), mo, d);
    if (date < today) date = new Date(now.getFullYear() + 1, mo, d);
  }

  // a bare time means today
  if (time && !date) date = today;

  const title = s.replace(/\s+/g, " ").trim().replace(/^(on|at|this|next)\s+/i, "").trim();
  if (!date) return { kind: "task", title: title || raw.trim() };
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return { kind: "event", title: title || raw.trim(), date: iso, time };
}

// ---- Themes ----------------------------------------------------------------
// The app is monochrome, which makes theming almost free: a single full-screen
// mix-blend-mode:"color" layer re-hues every grey beneath it, so one tint color
// restyles the whole board without touching a line of the grey palette. Each
// theme = page background + tint + how hard the tint bites. PAPER is the odd
// one out: a real luminance inversion (light mode), with images/iframes
// double-inverted back to normal.
type Theme = { name: string; bg: string; tint?: string; tintOpacity?: number; invert?: boolean };
const THEMES: Theme[] = [
  { name: "MONO", bg: "#0a0a0a" },
  { name: "BLUE", bg: "#080b12", tint: "#4a7dbf", tintOpacity: 0.55 },
  { name: "GREEN", bg: "#07100a", tint: "#4fae62", tintOpacity: 0.5 },
  { name: "AMBER", bg: "#100c06", tint: "#c8862a", tintOpacity: 0.55 },
  { name: "PURPLE", bg: "#0c0814", tint: "#8a63c9", tintOpacity: 0.5 },
  { name: "STEEL", bg: "#0a0c0f", tint: "#7d93a8", tintOpacity: 0.4 },
  { name: "CRIMSON", bg: "#120808", tint: "#c05050", tintOpacity: 0.45 },
  { name: "PAPER", bg: "#0a0a0a", invert: true },
];

const localIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Insert text at the caret of a (possibly React-controlled) field. The native
// value setter + input event is what makes React's onChange see the change;
// execCommand covers the contentEditable notes canvas.
function insertTextAtCursor(el: HTMLElement, text: string, smartPad = true) {
  el.focus();
  if (el.isContentEditable) {
    document.execCommand("insertText", false, text);
    return;
  }
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!setter) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  // breathing room when dictating onto the end of existing text (not for
  // literal single characters like the tap-typed backtick)
  const pad = smartPad && start > 0 && !/\s/.test(input.value[start - 1] || "") && !/^\s/.test(text) ? " " : "";
  const next = input.value.slice(0, start) + pad + text + input.value.slice(end);
  setter.call(input, next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  try { input.setSelectionRange(start + pad.length + text.length, start + pad.length + text.length); } catch {}
}

// plain boolean on purpose — an "el is HTMLElement" predicate would narrow the
// else-branch to never and break the checks that follow it
// HTML email → readable plain text. innerText can't be used here: on a parsed
// document that was never rendered it degrades to textContent, which drops
// every line break. So newlines are injected at the block boundaries by hand,
// and style/script bodies (rampant in marketing mail) are removed first.
function htmlToText(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("style, script, title, head").forEach(n => n.remove());
    doc.querySelectorAll("br").forEach(n => n.replaceWith("\n"));
    doc.querySelectorAll("p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, pre").forEach(n => n.append("\n"));
    return (doc.body.textContent || "")
      .replace(/\r/g, "")
      .replace(/[ \t ]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch { return ""; }
}

const isTextField = (el: Element | null): boolean =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable);

// A compact live snapshot of the board that rides along with every ask-box
// question, so answers know what's actually on the plate right now. Same
// Notion state the morning Cowork run works from, read at ask time.
function buildBoardDigest(args: {
  actions: ActionItem[]; shortTerm: Project[]; longTerm: Project[];
  clients: Task[]; goals: Goal[]; brief: string; events: Event[]; blake?: BlakeItem[];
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
      lines.push(`- ${t(p.title, 70)}${p.items.length ? ` (${done}/${p.items.length} checked)` : ""}`);
    });
  }
  if (args.clients.length) lines.push("CLIENTS: " + args.clients.slice(0, 10).map(c => t(c.title, 50)).join("; "));
  if (args.goals.length) {
    lines.push("BIG GOALS:");
    args.goals.forEach(g => lines.push(`- ${t(g.title, 60)}: ${g.percent}%${g.notes ? ` (${t(g.notes, 110)})` : ""}`));
  }
  if (args.brief) lines.push("HOW IT FITS TOGETHER: " + t(args.brief, 400));
  const blakeAsks = (args.blake || []).filter(b => !b.done && b.side !== "K");
  const knoxAsks = (args.blake || []).filter(b => !b.done && b.side === "K");
  if (blakeAsks.length) lines.push("BLAKE (his dad) ASKED KNOX FOR: " + blakeAsks.slice(0, 10).map(b => t(b.title, 60)).join("; "));
  if (knoxAsks.length) lines.push("KNOX IS WAITING ON BLAKE FOR: " + knoxAsks.slice(0, 10).map(b => t(b.title, 60)).join("; "));
  if (args.events.length) {
    lines.push("SCHEDULE:");
    args.events.slice(0, 8).forEach(e => lines.push(`- ${e.displayDate}${e.displayTime ? " " + e.displayTime : ""}: ${t(e.title, 60)} (${e.type})`));
  }
  return lines.join("\n").slice(0, 5500);
}

// A file for Blake goes straight from the browser to the Blob store (no size
// squeeze through a function), then Notion gets a permanent link to it:
// on the loose shelf (target "files"), on an ask page, or under the answer
// heading of an ask (section "response").
async function sendFileForBlake(file: File, where: { target?: "files"; pageId?: string; section?: "response"; by?: "B" | "K" }): Promise<void> {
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
async function sendLinkForBlake(link: string, where: { target?: "files"; pageId?: string; section?: "response"; by?: "B" | "K" }): Promise<void> {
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
function linksFromDrop(dt: DataTransfer): string[] {
  const raw = dt.getData("text/uri-list") || dt.getData("text/plain") || "";
  return raw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#") && /^https?:\/\//i.test(s));
}
const dragHasLink = (dt: DataTransfer) => dt.types.includes("text/uri-list");

// photos run big; shrinking them keeps the store and transfer allowance sane
async function shrinkImageFile(file: File): Promise<File> {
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

// Blake's list on the board: a narrow read-mostly column. He adds and removes
// from his own app; here Knox can check things off, clear the finished, and
// drop files anywhere on the panel to send them to his page.
const BlakePanel = memo(function BlakePanel({ items, loading, fileCount, sending, onToggle, onOpen, onOpenAsk, onClearDone, onDropFiles, onOpenShelf }: {
  items: BlakeItem[]; loading: boolean; fileCount: number; sending: { done: number; total: number } | null;
  onToggle: (id: string, done: boolean) => void; onOpen: (item: BlakeItem) => void; onOpenAsk: () => void;
  onClearDone: () => void; onDropFiles: (files: File[], links: string[]) => void; onOpenShelf: () => void;
}) {
  const [fileDrag, setFileDrag] = useState(false);
  const open = items.filter(i => !i.done);
  const done = items.filter(i => i.done);
  const mono = "'JetBrains Mono', monospace";
  return (
    <Panel
      // real files and dragged links light the panel up; task-card drags
      // (plain text ids) pass straight through
      onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!fileDrag) setFileDrag(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDrag(false); }}
      onDrop={(e) => {
        const files = e.dataTransfer.types.includes("Files") ? Array.from(e.dataTransfer.files) : [];
        const links = files.length ? [] : linksFromDrop(e.dataTransfer);
        if (!files.length && !links.length) return;
        e.preventDefault(); setFileDrag(false);
        onDropFiles(files, links);
      }}
      style={{
        display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0, minWidth: 0, padding: "18px 14px 12px",
        outline: fileDrag ? "1px dashed #8a8a8a" : "1px dashed transparent", outlineOffset: -2, transition: "outline-color 0.15s",
        ...(fileDrag ? { background: "rgba(24,26,30,0.7)" } : {}),
      }}
    >
      <PanelHeader label="Blake" right={
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          {done.length > 0 && (
            <button
              onClick={onClearDone}
              aria-label="Clear the finished items"
              style={{ background: "none", border: "none", cursor: "pointer", padding: 0, fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#5f5f5f" }}
              onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
              onMouseLeave={e => (e.currentTarget.style.color = "#5f5f5f")}
            >CLEAR</button>
          )}
          <span style={{ fontFamily: mono, fontSize: 10, color: "#808080" }}>{open.length}</span>
        </div>
      } />
      <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", minHeight: 0, display: "flex", flexDirection: "column", gap: 7 }}>
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ borderLeft: "1px solid #2a2a2a", paddingLeft: 9 }}>
              <div style={{ height: 9, background: "#1e1e1e", borderRadius: 2, width: `${80 - i * 14}%` }} />
            </div>
          ))
        ) : items.length === 0 ? (
          <p style={{ margin: 0, color: "#808080", fontSize: 11, fontStyle: "italic", lineHeight: 1.5 }}>Nothing from Blake yet.</p>
        ) : [...open, ...done].map(i => (
          <div key={i.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, borderLeft: `1px solid ${i.done ? "#242424" : "#2a2a2a"}`, paddingLeft: 9, opacity: i.done ? 0.55 : 1, transition: "opacity 0.15s" }}>
            <button
              onClick={() => onToggle(i.id, !i.done)}
              aria-label={i.done ? "Reopen this item" : "Mark done"}
              aria-pressed={i.done}
              style={{
                width: 14, height: 14, flexShrink: 0, marginTop: 2, borderRadius: 3, padding: 0, cursor: "pointer",
                background: i.done ? "#20301f" : "#161616", border: `1px solid ${i.done ? "#3f6f4a" : "#505050"}`,
                color: "#7bd88f", display: "flex", alignItems: "center", justifyContent: "center",
              }}
            >
              {i.done && (
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 13l4 4L19 7" />
                </svg>
              )}
            </button>
            {/* B = he asked, K = you asked; the title opens the reply window,
                and an answered item carries a small mark */}
            <span aria-label={i.side === "K" ? "You asked" : "Blake asked"} style={{ flexShrink: 0, marginTop: 3, fontFamily: mono, fontSize: 8, lineHeight: 1.2, letterSpacing: "0.08em", padding: "1px 3px", borderRadius: 2, border: `1px solid ${i.side === "K" ? "#4a4a4a" : "#2e2e2e"}`, color: i.side === "K" ? "#d0d0d0" : "#7a7a7a" }}>
              {i.side === "K" ? "K" : "B"}
            </span>
            <button
              onClick={() => onOpen(i)}
              title={i.notes || undefined}
              style={{ background: "none", border: "none", padding: 0, margin: 0, textAlign: "left", cursor: "pointer", font: "inherit", fontSize: 12, lineHeight: 1.4, color: i.done ? "#7a7a7a" : "#d0d0d0", textDecoration: i.done ? "line-through" : "none", overflowWrap: "anywhere", minWidth: 0 }}
              onMouseEnter={e => (e.currentTarget.style.color = i.done ? "#9a9a9a" : "#ffffff")}
              onMouseLeave={e => (e.currentTarget.style.color = i.done ? "#7a7a7a" : "#d0d0d0")}
            >
              {i.title}
              {i.response ? <span aria-label="replied" style={{ marginLeft: 5, fontFamily: mono, fontSize: 9, color: "#7bd88f", textDecoration: "none", display: "inline-block" }}>↩</span> : null}
            </button>
          </div>
        ))}
      </div>
      {/* the + opens the compose window (title, details, files, links) */}
      <button
        onClick={onOpenAsk} aria-label="Ask Blake for something" title="Ask Blake for something"
        style={{
          background: "none", border: "1px solid #2a2a2a", cursor: "pointer",
          marginTop: 10, width: 26, height: 26, borderRadius: 4, flexShrink: 0,
          display: "flex", alignItems: "center", justifyContent: "center", color: "#808080",
          transition: "color 0.2s, border-color 0.2s, background 0.2s",
        }}
        onMouseEnter={e => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
        onMouseLeave={e => { e.currentTarget.style.color = "#808080"; e.currentTarget.style.borderColor = "#2a2a2a"; e.currentTarget.style.background = "none"; }}
      >
        <span aria-hidden style={{ fontSize: 16, lineHeight: 1 }}>+</span>
      </button>
      <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 8 }}>
        {/* the footer doubles as the way into the shelf once something is on it */}
        <button
          type="button"
          onClick={() => { if (fileCount > 0 && !sending) onOpenShelf(); }}
          aria-label={fileCount > 0 ? "See what's on Blake's shelf" : "Drop files or links here for Blake"}
          aria-live="polite"
          style={{
            flex: 1, minWidth: 0, textAlign: "center", padding: "4px 6px", borderRadius: 3, background: "none",
            border: `1px dashed ${fileDrag ? "#8a8a8a" : "#333"}`, fontFamily: mono, fontSize: 8.5, letterSpacing: "0.12em",
            color: fileDrag || sending ? "#cfcfcf" : "#5f5f5f", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            cursor: fileCount > 0 && !sending ? "pointer" : "default", transition: "color 0.15s, border-color 0.15s",
          }}
          onMouseEnter={e => { if (fileCount > 0) e.currentTarget.style.color = "#cfcfcf"; }}
          onMouseLeave={e => { if (!fileDrag && !sending) e.currentTarget.style.color = "#5f5f5f"; }}
        >
          {sending ? `SENDING ${sending.done + 1}/${sending.total}` : fileDrag ? "DROP TO SEND" : fileCount > 0 ? `${fileCount} ON HIS SHELF ›` : "DROP FILES OR LINKS"}
        </button>
        <a
          href="https://kmvtesting.vercel.app/blake/" target="_blank" rel="noopener noreferrer"
          style={{ flexShrink: 0, fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#5f5f5f", textDecoration: "none" }}
          onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
          onMouseLeave={e => (e.currentTarget.style.color = "#5f5f5f")}
        >APP ↗</a>
      </div>
    </Panel>
  );
});

// The window behind one row of the Blake column. B side (he asked): what he
// sent, a written answer, files to send back, and the two ways to close it.
// K side (you asked): your attachments, his answer with its files, and a
// check-off.
// delete one attachment block (and its blob, if it lives in the store)
async function removeBlakeAttachment(id: string): Promise<boolean> {
  const r = await fetch("/api/blake/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", id }) });
  return r.ok;
}

function BlakeReplyModal({ item, onClose, onReply, onAttachAsk, onToggle, onNotice }: {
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
  // × on an existing attachment arms it for a moment; the second click deletes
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
    else onNotice(`Couldn't remove ${f.name}`);
  };
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const pickRef = useRef<HTMLInputElement | null>(null);
  const mono = "'JetBrains Mono', monospace";

  useEffect(() => {
    taRef.current?.focus();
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
  // the paste field: anything that reads as an http(s) address, Enter queues it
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
  const chip = (f: { id?: string; name: string; url?: string }, i: number, onRemove?: () => void) => {
    const isArmed = !!f.id && armed === f.id;
    return (
      <span key={f.id || i} style={{ display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%", background: "rgba(255,255,255,0.05)", border: `1px solid ${isArmed ? "#7a4a4a" : "#2e2e2e"}`, borderRadius: 3, padding: "3px 7px", fontSize: 11, color: "#c8c8c8", transition: "border-color 0.15s" }}>
        {f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer" style={{ color: "#c8c8c8", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</a>
               : <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>}
        {onRemove && (
          <button onClick={onRemove} aria-label={isArmed ? `Confirm removing ${f.name}` : `Remove ${f.name}`} style={{ background: "none", border: "none", color: isArmed ? "#d08a8a" : "#808080", cursor: "pointer", padding: 0, lineHeight: 1, fontSize: isArmed ? 9 : 13, fontFamily: isArmed ? mono : "inherit", letterSpacing: isArmed ? "0.08em" : 0 }}>
            {isArmed ? "SURE?" : "×"}
          </button>
        )}
      </span>
    );
  };

  return (
    <div onClick={onClose} role="presentation" style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div
        role="dialog" aria-label="Reply to Blake"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        onDragOver={e => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); if (!over) setOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={e => {
          const hasFiles = e.dataTransfer.types.includes("Files");
          const links = hasFiles ? [] : linksFromDrop(e.dataTransfer);
          if (!hasFiles && !links.length) return;
          e.preventDefault(); setOver(false);
          if (hasFiles) addFiles(e.dataTransfer.files); else addLinks(links);
        }}
        style={{ width: "min(560px, 100%)", maxHeight: "90vh", overflowY: "auto", background: "#121212", border: `1px solid ${over ? "#8a8a8a" : "#2a2a2a"}`, borderRadius: 6, boxShadow: "0 16px 48px rgba(0,0,0,0.6)", padding: "18px 20px 16px", display: "flex", flexDirection: "column", gap: 14, transition: "border-color 0.15s" }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.2em", color: "#808080" }}>{kSide ? "K SIDE · YOU ASKED BLAKE" : "B SIDE · BLAKE ASKED YOU"}</span>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 16, lineHeight: 1, padding: 2 }}>×</button>
        </div>

        <div>
          <div style={{ fontSize: 15, fontWeight: 600, color: "#eaeaea", lineHeight: 1.35, overflowWrap: "anywhere" }}>{item.title}</div>
          {item.notes && <p style={{ margin: "6px 0 0", color: "#a8a8a8", fontSize: 12.5, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.notes}</p>}
          {theirs === null ? (
            <div style={{ marginTop: 8, fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "#5f5f5f" }}>LOADING FILES</div>
          ) : theirs.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#5f5f5f", marginBottom: 5 }}>{kSide ? "YOUR FILES" : "HIS FILES"}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{theirs.map((f, i) => chip(f, i, () => deleteExisting(f)))}</div>
            </div>
          )}
        </div>

        {kSide ? (
          // his answer, if it has come back: the text and the files he sent
          <div>
            <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#808080", marginBottom: 6 }}>BLAKE'S ANSWER</div>
            {item.response || sentBefore.length > 0 ? (
              <div style={{ borderLeft: "2px solid #3f6f4a", padding: "6px 10px", background: "rgba(123,216,143,0.05)", borderRadius: "0 4px 4px 0" }}>
                {item.response && <p style={{ margin: 0, color: "#dcdcdc", fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.response}</p>}
                {sentBefore.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: item.response ? 8 : 0 }}>{sentBefore.map((f, i) => chip(f, i, () => deleteExisting(f)))}</div>}
              </div>
            ) : (
              <p style={{ margin: 0, color: "#6f6f6f", fontSize: 12, fontStyle: "italic" }}>{item.done ? "Checked off, no written answer." : "Nothing back yet."}</p>
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="blake-reply-text" style={{ display: "block", fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#808080", marginBottom: 6 }}>WRITTEN REPLY</label>
            <textarea
              id="blake-reply-text" ref={taRef} value={text} onChange={e => setText(e.target.value)} rows={4}
              placeholder="What he needs to know…"
              style={{ width: "100%", boxSizing: "border-box", background: "#0f0f0f", border: "1px solid #262626", borderRadius: 4, color: "#ddd", fontSize: 13, lineHeight: 1.5, padding: "8px 10px", resize: "vertical", outline: "none", fontFamily: "inherit" }}
            />
          </div>
        )}

        <div>
          <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#808080", marginBottom: 6 }}>{kSide ? "ADD FILES OR LINKS TO YOUR ASK" : "FILES OR LINKS BACK TO HIM"}</div>
          {!kSide && sentBefore.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>{sentBefore.map((f, i) => chip(f, i, () => deleteExisting(f)))}</div>}
          {queued.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
              {queued.map((p, i) => chip(p instanceof File ? { name: p.name } : { name: p.link.replace(/^https?:\/\//, ""), url: p.link }, i, () => setQueued(q => q.filter((_, j) => j !== i))))}
            </div>
          )}
          <button
            onClick={() => pickRef.current?.click()}
            style={{ width: "100%", background: over ? "rgba(255,255,255,0.04)" : "transparent", border: `1px dashed ${over ? "#8a8a8a" : "#3a3a3a"}`, borderRadius: 4, padding: "10px", cursor: "pointer", color: over ? "#cfcfcf" : "#6f6f6f", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", transition: "border-color 0.15s, color 0.15s" }}
          >{over ? "DROP TO ATTACH" : "DROP FILES OR LINKS HERE, OR CLICK TO PICK FILES"}</button>
          <input ref={pickRef} type="file" multiple hidden onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <input
            value={linkDraft}
            onChange={e => setLinkDraft(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLinkDraft(); } }}
            onBlur={addLinkDraft}
            onPaste={e => {
              // a pasted address goes straight to the queue, no Enter needed
              const t = e.clipboardData.getData("text").trim();
              if (/^https?:\/\/\S+$/i.test(t)) { e.preventDefault(); addLinks([t]); setLinkDraft(""); }
            }}
            placeholder="or paste a link here"
            aria-label="Paste a link"
            style={{ width: "100%", boxSizing: "border-box", marginTop: 6, background: "#0f0f0f", border: "1px solid #262626", borderRadius: 4, color: "#ddd", fontSize: 12, padding: "7px 10px", outline: "none", fontFamily: "inherit" }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
          {kSide ? (
            <>
              {!item.done && (
                <button
                  onClick={() => submit(true)} disabled={busy}
                  style={{ background: "transparent", border: "1px solid #3a3a3a", borderRadius: 4, color: "#aaa", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 12px", cursor: busy ? "default" : "pointer" }}
                >CHECK OFF</button>
              )}
              <button
                onClick={() => (queued.length ? submit(false) : onClose())} disabled={busy}
                style={{ background: busy ? "#161616" : "#e8e8e8", border: "1px solid #e8e8e8", borderRadius: 4, color: busy ? "#4a4a4a" : "#111", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 14px", cursor: busy ? "default" : "pointer", transition: "background 0.15s" }}
              >{busy ? "SENDING…" : queued.length ? `ATTACH ${queued.length}` : "CLOSE"}</button>
            </>
          ) : (
            <>
              <button
                onClick={() => submit(true)} disabled={busy}
                style={{ background: "transparent", border: "1px solid #3a3a3a", borderRadius: 4, color: "#aaa", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 12px", cursor: busy ? "default" : "pointer" }}
              >{item.done ? "SAVE CHECK ONLY" : "JUST CHECK OFF"}</button>
              <button
                onClick={() => submit(false)} disabled={busy || (!text.trim() && queued.length === 0)}
                style={{ background: busy || (!text.trim() && queued.length === 0) ? "#161616" : "#e8e8e8", border: "1px solid #e8e8e8", borderRadius: 4, color: busy || (!text.trim() && queued.length === 0) ? "#4a4a4a" : "#111", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 14px", cursor: busy || (!text.trim() && queued.length === 0) ? "default" : "pointer", transition: "background 0.15s" }}
              >{busy ? "SENDING…" : "SEND & COMPLETE"}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Everything on Blake's loose shelf, with a way to take a wrong upload back.
function BlakeShelfModal({ onClose, onNotice, onRemoved }: { onClose: () => void; onNotice: (msg: string) => void; onRemoved: () => void }) {
  const [files, setFiles] = useState<BlakeFile[] | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const mono = "'JetBrains Mono', monospace";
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
    if (await removeBlakeAttachment(f.id)) { onRemoved(); onNotice(`Removed ${f.name} from Blake's shelf`); }
    else onNotice(`Couldn't remove ${f.name}`);
  };
  const when = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  return (
    <div onClick={onClose} role="presentation" style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div
        role="dialog" aria-label="Blake's shelf"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        style={{ width: "min(520px, 100%)", maxHeight: "86vh", overflowY: "auto", background: "#121212", border: "1px solid #2a2a2a", borderRadius: 6, boxShadow: "0 16px 48px rgba(0,0,0,0.6)", padding: "18px 20px 16px", display: "flex", flexDirection: "column", gap: 12 }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.2em", color: "#808080" }}>BLAKE'S SHELF</span>
          <button autoFocus onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 16, lineHeight: 1, padding: 2 }}>×</button>
        </div>
        {files === null ? (
          <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "#5f5f5f" }}>LOADING</div>
        ) : files.length === 0 ? (
          <p style={{ margin: 0, color: "#6f6f6f", fontSize: 12, fontStyle: "italic" }}>Nothing on his shelf. Drop files or links on the Blake column to add some.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {files.map(f => {
              const isArmed = armed === f.id;
              return (
                <div key={f.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", background: "rgba(255,255,255,0.03)", border: `1px solid ${isArmed ? "#7a4a4a" : "#262626"}`, borderRadius: 4, transition: "border-color 0.15s" }}>
                  {f.kind === "image" ? (
                    <img src={f.url} alt="" style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 3, flexShrink: 0, background: "#1a1a1a" }} />
                  ) : (
                    <span style={{ width: 34, height: 34, flexShrink: 0, borderRadius: 3, background: "#1a1a1a", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontSize: 8, letterSpacing: "0.1em", color: "#8a8a8a" }}>{f.kind === "link" ? "LINK" : "FILE"}</span>
                  )}
                  <a href={f.url} target="_blank" rel="noopener noreferrer" style={{ flex: 1, minWidth: 0, color: "#d0d0d0", fontSize: 12.5, textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</a>
                  <span style={{ fontFamily: mono, fontSize: 9, color: "#5f5f5f", flexShrink: 0 }}>{when(f.created)}</span>
                  <button
                    onClick={() => remove(f)}
                    aria-label={isArmed ? `Confirm removing ${f.name}` : `Remove ${f.name}`}
                    style={{ flexShrink: 0, background: "none", border: `1px solid ${isArmed ? "#7a4a4a" : "#3a3a3a"}`, borderRadius: 3, color: isArmed ? "#d08a8a" : "#9a9a9a", cursor: "pointer", padding: "3px 7px", fontFamily: mono, fontSize: 9, letterSpacing: "0.1em", minWidth: 44 }}
                  >{isArmed ? "SURE?" : "REMOVE"}</button>
                </div>
              );
            })}
          </div>
        )}
        <p style={{ margin: 0, fontFamily: mono, fontSize: 8.5, letterSpacing: "0.1em", color: "#4a4a4a" }}>REMOVING TAKES IT OFF HIS PAGE AND OUT OF STORAGE</p>
      </div>
    </div>
  );
}

// Compose window for asking Blake for something: a title, optional details,
// and any files or links to go with it, all before it leaves.
function BlakeAskModal({ onClose, onSend }: {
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
  const pickRef = useRef<HTMLInputElement | null>(null);
  const mono = "'JetBrains Mono', monospace";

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
  const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", background: "#0f0f0f", border: "1px solid #262626", borderRadius: 4, color: "#ddd", fontSize: 13, lineHeight: 1.5, padding: "8px 10px", outline: "none", fontFamily: "inherit" };
  const label: React.CSSProperties = { display: "block", fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", color: "#808080", marginBottom: 6 };

  return (
    <div onClick={onClose} role="presentation" style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div
        role="dialog" aria-label="Ask Blake"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        onDragOver={e => { if (!e.dataTransfer.types.includes("Files") && !dragHasLink(e.dataTransfer)) return; e.preventDefault(); if (!over) setOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={e => {
          const hasFiles = e.dataTransfer.types.includes("Files");
          const links = hasFiles ? [] : linksFromDrop(e.dataTransfer);
          if (!hasFiles && !links.length) return;
          e.preventDefault(); setOver(false);
          if (hasFiles) addFiles(e.dataTransfer.files); else addLinks(links);
        }}
        style={{ width: "min(520px, 100%)", maxHeight: "90vh", overflowY: "auto", background: "#121212", border: `1px solid ${over ? "#8a8a8a" : "#2a2a2a"}`, borderRadius: 6, boxShadow: "0 16px 48px rgba(0,0,0,0.6)", padding: "18px 20px 16px", display: "flex", flexDirection: "column", gap: 14, transition: "border-color 0.15s" }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.2em", color: "#808080" }}>ASK BLAKE</span>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 16, lineHeight: 1, padding: 2 }}>×</button>
        </div>

        <div>
          <label htmlFor="blake-ask-title" style={label}>WHAT DO YOU NEED FROM HIM</label>
          <input
            id="blake-ask-title" ref={titleRef} value={title} onChange={e => setTitle(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); send(); } }}
            placeholder="Send me the signed lease"
            style={{ ...field, fontSize: 14, fontWeight: 600 }}
          />
        </div>

        <div>
          <label htmlFor="blake-ask-notes" style={label}>DETAILS (OPTIONAL)</label>
          <textarea
            id="blake-ask-notes" value={notes} onChange={e => setNotes(e.target.value)} rows={3}
            placeholder="Which one, where it is, by when…"
            style={{ ...field, resize: "vertical" }}
          />
        </div>

        <div>
          <div style={label}>FILES OR LINKS TO GO WITH IT</div>
          {queued.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
              {queued.map((p, i) => {
                const name = p instanceof File ? p.name : p.link.replace(/^https?:\/\//, "");
                return (
                  <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6, maxWidth: "100%", background: "rgba(255,255,255,0.05)", border: "1px solid #2e2e2e", borderRadius: 3, padding: "3px 7px", fontSize: 11, color: "#c8c8c8" }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
                    <button onClick={() => setQueued(q => q.filter((_, j) => j !== i))} aria-label={`Remove ${name}`} style={{ background: "none", border: "none", color: "#808080", cursor: "pointer", padding: 0, lineHeight: 1, fontSize: 13 }}>×</button>
                  </span>
                );
              })}
            </div>
          )}
          <button
            onClick={() => pickRef.current?.click()}
            style={{ width: "100%", background: over ? "rgba(255,255,255,0.04)" : "transparent", border: `1px dashed ${over ? "#8a8a8a" : "#3a3a3a"}`, borderRadius: 4, padding: "10px", cursor: "pointer", color: over ? "#cfcfcf" : "#6f6f6f", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", transition: "border-color 0.15s, color 0.15s" }}
          >{over ? "DROP TO ATTACH" : "DROP FILES OR LINKS HERE, OR CLICK TO PICK FILES"}</button>
          <input ref={pickRef} type="file" multiple hidden onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <input
            value={linkDraft}
            onChange={e => setLinkDraft(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLinkDraft(); } }}
            onBlur={addLinkDraft}
            onPaste={e => {
              const t = e.clipboardData.getData("text").trim();
              if (/^https?:\/\/\S+$/i.test(t)) { e.preventDefault(); addLinks([t]); setLinkDraft(""); }
            }}
            placeholder="or paste a link here"
            aria-label="Paste a link"
            style={{ ...field, marginTop: 6, fontSize: 12, padding: "7px 10px" }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
          <button
            onClick={onClose} disabled={busy}
            style={{ background: "transparent", border: "1px solid #3a3a3a", borderRadius: 4, color: "#aaa", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 12px", cursor: busy ? "default" : "pointer" }}
          >CANCEL</button>
          <button
            onClick={send} disabled={!canSend}
            style={{ background: canSend ? "#e8e8e8" : "#161616", border: "1px solid #e8e8e8", borderRadius: 4, color: canSend ? "#111" : "#4a4a4a", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.12em", padding: "8px 14px", cursor: canSend ? "pointer" : "default", transition: "background 0.15s" }}
          >{busy ? "SENDING…" : queued.length ? `SEND WITH ${queued.length}` : "SEND TO BLAKE"}</button>
        </div>
      </div>
    </div>
  );
}

type AskMessage = { role: "user" | "claude"; text: string };

// The ask box: a small always-there spark button, bottom right, that opens a
// chat panel wired to /api/ask. The key comes from the server env when
// deployed; failing that Knox pastes one once and it stays in localStorage.
const AskClaude = memo(function AskClaude({ digestRef }: { digestRef: React.MutableRefObject<string> }) {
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
          appendLast(res.status === 429 ? "Rate limited, give it a few seconds." : "That didn't go through. Try again.");
        }
      } else if (res.body) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (let r = await reader.read(); !r.done; r = await reader.read()) appendLast(dec.decode(r.value, { stream: true }));
      }
    } catch {
      appendLast("That didn't go through. Try again.");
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

  const mono = "'JetBrains Mono', monospace";
  return (
    <>
      <button
        ref={btnRef}
        aria-label={open ? "Close the ask box" : "Ask Claude"}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        style={{
          position: "fixed", right: 18, bottom: 18, width: 38, height: 38, zIndex: 9700,
          borderRadius: 19, background: open ? "#1c1c1c" : "#141414", cursor: "pointer",
          border: `1px solid ${open ? "#5a5a5a" : "#2f2f2f"}`, color: "#b8b8b8",
          display: "flex", alignItems: "center", justifyContent: "center",
          transition: "border-color 0.15s, background 0.15s",
        }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = "#6a6a6a")}
        onMouseLeave={e => (e.currentTarget.style.borderColor = open ? "#5a5a5a" : "#2f2f2f")}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
          <path d="M12 2 L14.5 9.5 L22 12 L14.5 14.5 L12 22 L9.5 14.5 L2 12 L9.5 9.5 Z" />
        </svg>
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Ask Claude"
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
          style={{
            position: "fixed", right: 18, bottom: 64, zIndex: 9700,
            width: "min(420px, calc(100vw - 36px))", height: "min(540px, 72vh)",
            display: "flex", flexDirection: "column",
            background: "#121212", border: "1px solid #2a2a2a", borderRadius: 6,
            boxShadow: "0 16px 48px rgba(0,0,0,0.6)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", borderBottom: "1px solid #222" }}>
            <span style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.2em", color: "#808080" }}>ASK</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                onClick={() => { setNeedKey(k => (k ? null : "no_key")); }}
                aria-label="Set the API key"
                style={{ background: "none", border: "none", cursor: "pointer", color: "#5f5f5f", fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", padding: 2 }}
                onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
                onMouseLeave={e => (e.currentTarget.style.color = "#5f5f5f")}
              >KEY</button>
              {msgs.length > 0 && (
                <button
                  onClick={() => setMsgs([])}
                  aria-label="Clear the conversation"
                  style={{ background: "none", border: "none", cursor: "pointer", color: "#5f5f5f", fontFamily: mono, fontSize: 9, letterSpacing: "0.14em", padding: 2 }}
                  onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
                  onMouseLeave={e => (e.currentTarget.style.color = "#5f5f5f")}
                >CLEAR</button>
              )}
              <button
                onClick={() => setOpen(false)}
                aria-label="Close"
                style={{ background: "none", border: "none", cursor: "pointer", color: "#808080", fontSize: 14, lineHeight: 1, padding: 2 }}
                onMouseEnter={e => (e.currentTarget.style.color = "#ddd")}
                onMouseLeave={e => (e.currentTarget.style.color = "#808080")}
              >×</button>
            </div>
          </div>

          <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
            {msgs.length === 0 && (
              <p style={{ color: "#5f5f5f", fontSize: 11.5, lineHeight: 1.6, margin: "auto", textAlign: "center", padding: "0 20px" }}>
                Ask anything. It can see the board: today, projects, goals, schedule.
              </p>
            )}
            {msgs.map((m, i) => m.role === "user" ? (
              <div key={i} style={{ alignSelf: "flex-end", maxWidth: "85%", background: "rgba(255,255,255,0.05)", border: "1px solid #2e2e2e", borderRadius: 5, padding: "6px 10px", color: "#cfcfcf", fontSize: 12.5, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {m.text}
              </div>
            ) : (
              <div key={i} style={{ alignSelf: "stretch", color: "#d6d6d6", fontSize: 13, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {m.text || (busy && i === msgs.length - 1 ? "…" : "")}
              </div>
            ))}
          </div>

          {needKey && (
            <div style={{ borderTop: "1px solid #222", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 7 }}>
              <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.08em", color: needKey === "bad_key" ? "#d08a8a" : "#808080", lineHeight: 1.5 }}>
                {needKey === "bad_key" ? "THAT KEY WAS REJECTED. PASTE A GOOD ONE." : "PASTE AN ANTHROPIC API KEY. IT STAYS IN THIS BROWSER ONLY."}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="password"
                  value={keyDraft}
                  onChange={e => setKeyDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") saveKey(); }}
                  placeholder="sk-ant-…"
                  aria-label="Anthropic API key"
                  style={{ flex: 1, background: "#0f0f0f", border: "1px solid #262626", borderRadius: 4, color: "#ddd", fontSize: 11.5, fontFamily: mono, padding: "6px 9px", outline: "none" }}
                />
                <button
                  onClick={saveKey}
                  style={{ background: "#1e1e1e", border: "1px solid #505050", borderRadius: 4, color: "#ccc", fontFamily: mono, fontSize: 9.5, letterSpacing: "0.1em", padding: "0 12px", cursor: "pointer" }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = "#8a8a8a")}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = "#505050")}
                >SAVE</button>
              </div>
            </div>
          )}

          <div style={{ borderTop: "1px solid #222", padding: "10px 12px 7px" }}>
            <div style={{ display: "flex", gap: 7, alignItems: "flex-end" }}>
              <textarea
                ref={taRef}
                value={input}
                rows={Math.min(4, Math.max(1, input.split("\n").length))}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
                  if (e.key === "Escape") setOpen(false);
                }}
                placeholder="Ask anything…"
                aria-label="Your question"
                style={{ flex: 1, background: "#0f0f0f", border: "1px solid #262626", borderRadius: 4, color: "#ddd", fontSize: 12.5, lineHeight: 1.5, padding: "7px 10px", resize: "none", outline: "none", fontFamily: "inherit" }}
              />
              <button
                onClick={send}
                disabled={busy || !input.trim()}
                aria-label="Send"
                style={{
                  width: 30, height: 30, flexShrink: 0, borderRadius: 4,
                  background: busy || !input.trim() ? "#161616" : "#1e1e1e",
                  border: `1px solid ${busy || !input.trim() ? "#262626" : "#505050"}`,
                  color: busy || !input.trim() ? "#4a4a4a" : "#ccc",
                  cursor: busy || !input.trim() ? "default" : "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", transition: "border-color 0.15s, color 0.15s",
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            </div>
            <div style={{ textAlign: "center", paddingTop: 6, fontFamily: mono, fontSize: 8, letterSpacing: "0.22em", color: "#454545" }}>
              POWERED BY CLAUDE
            </div>
          </div>
        </div>
      )}
    </>
  );
});

function Dashboard() {
  const clock = useClock();
  const [shortTerm, setShortTerm] = useState<Project[]>([]);
  const [longTerm, setLongTerm] = useState<Project[]>([]);
  const [clients, setClients] = useState<Task[]>([]);
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [brief, setBrief] = useState("");
  const [blakeItems, setBlakeItems] = useState<BlakeItem[]>([]);
  const [blakeFileCount, setBlakeFileCount] = useState(0);
  const [blakeSending, setBlakeSending] = useState<{ done: number; total: number } | null>(null);
  const [blakeReply, setBlakeReply] = useState<BlakeItem | null>(null);
  const [blakeShelfOpen, setBlakeShelfOpen] = useState(false);
  const [blakeAskOpen, setBlakeAskOpen] = useState(false);
  // Notion's query index lags a write by a few seconds, so a background
  // refetch right after a check-off can hand back the old state. Edits are
  // pinned here for a short window and win over server rows in fetchData.
  const blakeLocal = useRef<Map<string, { done: boolean; response: string; hidden?: boolean; keep?: BlakeItem; until: number }>>(new Map());
  const pinBlake = useCallback((id: string, patch: { done: boolean; response: string; hidden?: boolean; keep?: BlakeItem }) => {
    blakeLocal.current.set(id, { ...patch, until: Date.now() + 20000 });
  }, []);
  // server rows with the pinned local edits laid over them
  const applyBlakePins = useCallback((serverRows: BlakeItem[]): BlakeItem[] => {
    const now = Date.now();
    const pins = blakeLocal.current;
    pins.forEach((v, k) => { if (v.until <= now) pins.delete(k); });
    const rows = serverRows
      .filter(r => !pins.get(r.id)?.hidden)
      .map(r => { const p = pins.get(r.id); return p ? { ...r, done: p.done, response: p.response } : r; });
    // a row created seconds ago may not be in Notion's index yet; keep it
    const present = new Set(rows.map(r => r.id));
    pins.forEach((v, k) => { if (v.keep && !present.has(k)) rows.push(v.keep); });
    return rows;
  }, []);
  // Blake's side alone, without the whole board: used when his rows change
  const refreshBlake = useCallback(async () => {
    try {
      const [rowsRes, filesRes] = await Promise.all([
        fetch("/api/blake", { cache: "no-store" }),
        fetch("/api/blake/files", { cache: "no-store" }),
      ]);
      if (rowsRes.ok) {
        const d = await rowsRes.json();
        const rows: BlakeItem[] = (d.items || []).map((r: any) => ({
          id: r.id, title: r.title, notes: r.notes || "", done: !!r.done, response: r.response || "", side: r.side === "K" ? "K" : "B", created: r.created,
        }));
        setBlakeItems(applyBlakePins(rows));
      }
      if (filesRes.ok) {
        const f = await filesRes.json();
        setBlakeFileCount((f.files || []).length);
      }
    } catch {}
  }, [applyBlakePins]);
  // Heartbeat: every 15 seconds while the tab is visible, ask for the cheap
  // fingerprint of Blake's rows; pull the rows only when it moved. This is
  // what makes his sends show up here without a refresh.
  const blakeVersion = useRef<string | null>(null);
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/blake/version", { cache: "no-store" });
        if (!r.ok) return;
        const { v } = await r.json();
        if (blakeVersion.current !== null && v !== blakeVersion.current) refreshBlake();
        blakeVersion.current = v;
      } catch {}
    };
    check();
    const id = setInterval(check, 15000);
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { stopped = true; clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [refreshBlake]);
  const [openActionId, setOpenActionId] = useState<string | null>(null);
  const [verse, setVerse] = useState<Verse | null>(null);
  const [allVerses, setAllVerses] = useState<Verse[]>([]);
  const [verseIndex, setVerseIndex] = useState(0);
  const [aphorismo, setAphorismo] = useState<string | null>(null);
  const [aphorismoLoading, setAphorismoLoading] = useState(false);
  const [aphAdding, setAphAdding] = useState(false);
  const [aphDraft, setAphDraft] = useState("");
  const [emails, setEmails] = useState<Email[]>([]);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [sorenEmails, setSorenEmails] = useState<Email[]>([]);
  const [sorenConnected, setSorenConnected] = useState(false);
  const [events, setEvents] = useState<Event[]>([]);
  const [nowPlaying, setNowPlaying] = useState<NowPlaying>({ connected: false });
  // live board snapshot for the ask box, rebuilt when board data changes
  const askDigestRef = useRef("");
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [volume, setVolume] = useState(50);
  const [loading, setLoading] = useState(true);
  const [dragOver, setDragOver] = useState<"Short Term" | "Long Term" | null>(null);
  const [priorityDrag, setPriorityDrag] = useState<"high" | "normal" | null>(null);
  const [todayDrag, setTodayDrag] = useState(false);
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  const [openClientId, setOpenClientId] = useState<string | null>(null);
  const [progressOpen, setProgressOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<Event | null>(null);
  const [openEmail, setOpenEmail] = useState<{ source: "gmail" | "zoho"; email: Email } | null>(null);

  useEffect(() => {
    askDigestRef.current = buildBoardDigest({ actions, shortTerm, longTerm, clients, goals, brief, events, blake: blakeItems });
  }, [actions, shortTerm, longTerm, clients, goals, brief, events, blakeItems]);
  const [hover, setHover] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; undo?: () => void; actionLabel?: string }[]>([]);
  const spotifyInterval = useRef<NodeJS.Timeout | null>(null);
  // let each list open its add-input when its empty space is clicked
  const shortAddRef = useRef<AddHandle>(null);
  const longAddRef = useRef<AddHandle>(null);
  const clientsAddRef = useRef<AddHandle>(null);
  const highAddRef = useRef<AddHandle>(null);
  const scheduleAddRef = useRef<AddHandle>(null);

  // actionLabel renames the toast's button (default "Undo") — voice capture uses
  // it to offer "Calendar" as the alternate destination.
  const toast = useCallback((msg: string, undo?: () => void, actionLabel?: string) => {
    const id = (typeof performance !== "undefined" ? performance.now() : 0) + Math.random();
    setToasts(prev => [...prev, { id, msg, undo, actionLabel }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), undo ? 7000 : 4000);
  }, []);

  // Global undo stack. Every mutation pushes an inverse closure; Ctrl/Cmd+Z pops
  // and runs the most recent one. Capped so it can't grow without bound.
  const undoStack = useRef<{ label: string; run: () => Promise<void> }[]>([]);
  const pushUndo = useCallback((label: string, run: () => Promise<void>) => {
    undoStack.current.push({ label, run });
    if (undoStack.current.length > 40) undoStack.current.shift();
  }, []);

  // Blake's list: check off (undoable) and clear the finished ones
  const toggleBlake = useCallback(async (id: string, done: boolean) => {
    const prev = blakeItems;
    const response = prev.find(i => i.id === id)?.response || "";
    pinBlake(id, { done, response });
    setBlakeItems(prev.map(i => (i.id === id ? { ...i, done } : i)));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", id, done }) });
      if (!r.ok) throw new Error();
      pushUndo(done ? "finish Blake item" : "reopen Blake item", async () => {
        pinBlake(id, { done: !done, response });
        setBlakeItems(items => items.map(i => (i.id === id ? { ...i, done: !done } : i)));
        await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", id, done: !done }) });
      });
    } catch {
      blakeLocal.current.delete(id);
      setBlakeItems(prev);
      toast("Couldn't update Blake's item");
    }
  }, [blakeItems, pinBlake, pushUndo, toast]);

  const clearBlakeDone = useCallback(async () => {
    const prev = blakeItems;
    const gone = prev.filter(i => i.done);
    if (!gone.length) return;
    gone.forEach(i => pinBlake(i.id, { done: true, response: i.response || "", hidden: true }));
    setBlakeItems(prev.filter(i => !i.done));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clearDone" }) });
      if (!r.ok) throw new Error();
      toast(`Cleared ${gone.length} from Blake's list`);
    } catch {
      gone.forEach(i => blakeLocal.current.delete(i.id));
      setBlakeItems(prev);
      toast("Couldn't clear Blake's list");
    }
  }, [blakeItems, pinBlake, toast]);

  // files and links dropped on the Blake column go to his shelf, one at a time
  const sendFilesToBlake = useCallback(async (files: File[], links: string[]) => {
    const failed: string[] = [];
    const total = files.length + links.length;
    let sent = 0;
    const jobs: { label: string; run: () => Promise<void> }[] = [
      ...files.map(f => ({ label: f.name, run: () => sendFileForBlake(f, { target: "files" }) })),
      ...links.map(l => ({ label: l, run: () => sendLinkForBlake(l, { target: "files" }) })),
    ];
    for (let i = 0; i < jobs.length; i++) {
      setBlakeSending({ done: i, total });
      try { await jobs[i].run(); sent++; setBlakeFileCount(c => c + 1); }
      catch { failed.push(jobs[i].label); }
    }
    setBlakeSending(null);
    if (sent) toast(total === 1 && sent === 1 ? `Sent ${links.length ? "the link" : files[0].name} to Blake` : `Sent ${sent} to Blake's shelf`);
    if (failed.length) toast(`Couldn't send ${failed.join(", ")}`);
  }, [toast]);

  // answer one of his requests: the written reply (or a bare check) goes on
  // the row and it flips Complete; reply files land under "From Knox"
  const openBlakeReply = useCallback((item: BlakeItem) => setBlakeReply(item), []);
  const replyToBlake = useCallback(async (id: string, text: string, files: File[], links: string[], justCheck: boolean) => {
    const prev = blakeItems;
    pinBlake(id, { done: true, response: text });
    setBlakeItems(prev.map(i => (i.id === id ? { ...i, done: true, response: text } : i)));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "respond", id, text }) });
      if (!r.ok) throw new Error();
      const failed: string[] = [];
      for (const file of files) {
        try { await sendFileForBlake(file, { pageId: id, section: "response", by: "K" }); }
        catch { failed.push(file.name); }
      }
      for (const link of links) {
        try { await sendLinkForBlake(link, { pageId: id, section: "response", by: "K" }); }
        catch { failed.push(link); }
      }
      setBlakeReply(null);
      const okCount = files.length + links.length - failed.length;
      toast(justCheck ? "Checked off for Blake" : okCount > 0 ? `Replied to Blake with ${okCount} attachment${okCount === 1 ? "" : "s"}` : "Replied to Blake");
      if (failed.length) toast(`Couldn't send ${failed.join(", ")}`);
    } catch {
      blakeLocal.current.delete(id);
      setBlakeItems(prev);
      toast("Couldn't send that to Blake");
    }
  }, [blakeItems, pinBlake, toast]);

  // K side: ask him for something from the compose window. The row is made
  // first, then any files and links are hung on it; returns whether it sent.
  const askBlake = useCallback(async (title: string, notes: string, files: File[], links: string[]) => {
    const t = title.trim();
    if (!t) return false;
    const tempId = `temp-${Date.now()}`;
    setBlakeItems(items => [...items, { id: tempId, title: t, notes, done: false, side: "K" }]);
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", title: t, notes, side: "K" }) });
      if (!r.ok) throw new Error();
      const { item } = await r.json();
      const real: BlakeItem = { id: item.id, title: item.title, notes: item.notes || "", done: false, response: "", side: "K", created: item.created };
      pinBlake(real.id, { done: false, response: "", keep: real });
      setBlakeItems(items => items.map(i => (i.id === tempId ? real : i)));
      setBlakeAskOpen(false);
      const failed: string[] = [];
      for (const file of files) {
        try { await sendFileForBlake(file, { pageId: real.id }); } catch { failed.push(file.name); }
      }
      for (const link of links) {
        try { await sendLinkForBlake(link, { pageId: real.id }); } catch { failed.push(link); }
      }
      const okCount = files.length + links.length - failed.length;
      toast(okCount > 0 ? `Asked Blake, with ${okCount} attachment${okCount === 1 ? "" : "s"}` : `Asked Blake for: ${t}`);
      if (failed.length) toast(`Couldn't attach ${failed.join(", ")}`);
      return true;
    } catch {
      setBlakeItems(items => items.filter(i => i.id !== tempId));
      toast("Couldn't send that ask to Blake");
      return false;
    }
  }, [pinBlake, toast]);

  // files and links added to one of your own asks (no section: they sit with the ask)
  const attachToBlakeAsk = useCallback(async (id: string, files: File[], links: string[]) => {
    let sent = 0;
    const failed: string[] = [];
    for (const file of files) {
      try { await sendFileForBlake(file, { pageId: id }); sent++; }
      catch { failed.push(file.name); }
    }
    for (const link of links) {
      try { await sendLinkForBlake(link, { pageId: id }); sent++; }
      catch { failed.push(link); }
    }
    if (sent) toast(`Attached ${sent} to your ask`);
    if (failed.length) toast(`Couldn't attach ${failed.join(", ")}`);
  }, [toast]);

  // Census: while the board is open, pull the newest Health Center report out
  // of the Triad inbox and log its daily totals (a few seconds after load,
  // then every three hours). The first run backfills the year over a few
  // passes. Quiet unless it actually logged something new. The report lands
  // on weekday mornings, so through the morning in Tulsa it also takes a
  // light look every ten minutes: that is what gets the day's count in, and
  // the daily census email out, soon after the report arrives.
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const run = async (light = false) => {
      if (busy) return;
      busy = true;
      try {
        let wrote = 0;
        let mailed = false;
        let refused = false;
        for (let pass = 0; pass < 8 && !stopped; pass++) {
          const r = await fetch(light ? "/api/census/sync?light=1" : "/api/census/sync", { cache: "no-store" });
          if (!r.ok) return;
          const d = await r.json();
          wrote += d.written || 0;
          mailed = mailed || d.mail === "sent";
          refused = refused || d.mail === "failed";
          if (!d.remaining) {
            if (wrote > 0 && d.latest) {
              const when = new Date(`${d.latest.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
              toast(`Census logged through ${when}: ${d.latest.total} on the billed census`);
            }
            if (mailed) toast("Census email sent");
            // a send that failed is retried on the next check; the job page says why
            else if (refused) toast("Census email did not send. The census job page says why.");
            return;
          }
        }
      } catch {} finally { busy = false; }
    };
    // Two tabs of the board (or one that was asleep) fire their timers in the
    // same instant, and each would log the day and send the email. The browser
    // hands out one lock per name across tabs, so only one of them syncs; the
    // rest sit this round out. The server guards against the same thing from
    // two different devices.
    const sync = (light = false) => {
      const locks = (navigator as unknown as { locks?: { request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => unknown) => Promise<unknown> } }).locks;
      if (locks && typeof locks.request === "function") {
        locks.request("census-sync", { ifAvailable: true }, (lock) => (lock ? run(light) : undefined)).catch(() => {});
      } else run(light);
    };
    const tulsaHour = () => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    const first = setTimeout(() => sync(), 8000);
    const every = setInterval(() => sync(), 3 * 60 * 60 * 1000);
    const mornings = setInterval(() => { const h = tulsaHour(); if (h >= 6 && h < 13) sync(true); }, 10 * 60 * 1000);
    return () => { stopped = true; clearTimeout(first); clearInterval(every); clearInterval(mornings); };
  }, [toast]);
  const undoLast = useCallback(async () => {
    const item = undoStack.current.pop();
    if (!item) { toast("Nothing to undo"); return; }
    try { await item.run(); toast(`Undid: ${item.label}`); }
    catch { toast("Undo failed"); }
  }, [toast]);

  // Ctrl/Cmd+Z anywhere undoes the last mutation. Skip when the user is typing in
  // a text field so the browser's native text-undo keeps working there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key !== "z" && e.key !== "Z") return;
      const el = document.activeElement as HTMLElement | null;
      const tag = (el?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || el?.isContentEditable) return;
      e.preventDefault();
      undoLast();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLast]);

  // ensure the tasks DB has an "Order" field so manual reordering can persist
  useEffect(() => {
    fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ensureOrderField" }) }).catch(() => {});
  }, []);

  // Each source fetches independently so one slow endpoint never blocks the
  // others — no single-dependency bottleneck.
  const fetchTasks = useCallback(async () => {
    try {
      const res = await fetch("/api/notion");
      const data = await res.json();
      // Short Term + Clients honor the manual Order (persisted in Notion); Long
      // Term is arranged by warmth in ProjectGrid so its order is left alone.
      setShortTerm((data.shortTerm || []).slice().sort(byOrder));
      setLongTerm(data.longTerm || []);
      setClients((data.clients || []).slice().sort(byClient));
      setActions((data.actions || []).slice().sort(byOrder));
      setGoals(data.goals || []);
      setBrief(data.brief || "");
      setBlakeItems(applyBlakePins((data.blake || []) as BlakeItem[]));
      setBlakeFileCount(data.blakeFiles || 0);
    } catch {}
  }, []);

  const fetchVerse = useCallback(async () => {
    try {
      const res = await fetch("/api/verse");
      const data = await res.json();
      setVerse(data.verse || data); // handle both old and new format
      setAllVerses(data.allVerses || []);
      setVerseIndex(data.dayOfYear || 0);
    } catch {}
  }, []);

  const fetchAphorismo = useCallback(async () => {
    try {
      const res = await fetch("/api/aphorismo");
      const data = await res.json();
      setAphorismo(data.aphorismo || null);
    } catch {}
  }, []);

  const fetchStatic = useCallback(async () => {
    setLoading(true);
    await fetchTasks();   // primary content — drop the skeleton as soon as it lands
    setLoading(false);
    // these update their own slots as they arrive; not gated on each other
    fetchVerse();
    fetchAphorismo();
  }, [fetchTasks, fetchVerse, fetchAphorismo]);

  const fetchSpotify = useCallback(async () => {
    try {
      const res = await fetch("/api/spotify/now-playing");
      const data = await res.json();
      if (data.expired) {
        await fetch("/api/spotify/refresh", { method: "POST" });
        const res2 = await fetch("/api/spotify/now-playing");
        setNowPlaying(await res2.json());
      } else {
        setNowPlaying(data);
      }
    } catch {}
  }, []);

  const fetchGmail = useCallback(async () => {
    try {
      const res = await fetch("/api/gmail");
      const data = await res.json();
      setGmailConnected(data.connected);
      setEmails(data.emails || []);
    } catch {}
  }, []);

  const fetchSoren = useCallback(async () => {
    try {
      const res = await fetch("/api/zoho");
      const data = await res.json();
      setSorenConnected(data.connected);
      setSorenEmails(data.emails || []);
    } catch {}
  }, []);

  const fetchSchedule = useCallback(async () => {
    try {
      const res = await fetch("/api/schedule");
      const data = await res.json();
      setEvents(data.events || []);
    } catch {}
  }, []);

  const fetchPlaylists = useCallback(async () => {
    try {
      const res = await fetch("/api/spotify/playlists");
      const data = await res.json();
      setPlaylists(data.playlists || []);
    } catch {}
  }, []);

  const rerollAphorismo = useCallback(async () => {
    setAphorismoLoading(true);
    try {
      const res = await fetch("/api/aphorismo");
      const data = await res.json();
      setAphorismo(data.aphorismo || null);
    } catch {}
    setAphorismoLoading(false);
  }, []);

  // Add a quote to the rotation straight from the footer — no Notion trip. The
  // new quote shows immediately; undo archives the page it created.
  const addAphorism = useCallback(async (text: string) => {
    const t = text.trim();
    if (!t) return;
    const prev = aphorismo;
    setAphorismo(t);
    try {
      const res = await fetch("/api/aphorismo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) { setAphorismo(prev); toast("Couldn’t save the quote — try again"); return; }
      toast("Added to Aphorismo");
      pushUndo(`add quote “${undoClip(t)}”`, async () => {
        await fetch("/api/aphorismo", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive", id: data.id }),
        }).catch(() => {});
        fetchAphorismo();
      });
    } catch {
      setAphorismo(prev); toast("Couldn’t save the quote — try again");
    }
  }, [aphorismo, toast, pushUndo, fetchAphorismo]);

  // CLEAR on the Today panel: finished items leave the board (un-tagged, they
  // stay Complete in Notion). Nothing is pulled in to replace them — Today only
  // ever shows what's deliberately tagged in Notion (the morning routine's
  // three, or anything tagged by hand). No auto-promotion from the backlog.
  const clearToday = async () => {
    const finished = actions.filter(a => a.done && !a.id.startsWith("temp-"));
    if (!finished.length) { toast("Nothing checked off yet — Clear sweeps finished items"); return; }

    setActions(prev => prev.filter(a => !a.done)); // optimistic

    const tag = (id: string, tagged: boolean, order?: number | null) =>
      fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionTag", id, tagged, ...(typeof order === "number" ? { order } : {}) }),
      });
    try {
      await Promise.all(finished.map(a => tag(a.id, false)));
      pushUndo("clear Today", async () => {
        await Promise.all(finished.map(a => tag(a.id, true, a.order))).catch(() => {});
        await fetchTasks();
      });
      toast(`Cleared ${finished.length} finished`);
    } catch {
      toast("Couldn’t clear — try again");
    }
    await fetchTasks();
  };

  // Nudge a goal's percent by hand (the bar in the goals window is clickable).
  // useCallback so the memoized map isn't re-rendered by the 1 Hz clock tick.
  const setGoalPercent = useCallback(async (id: string, percent: number) => {
    const g = goals.find(x => x.id === id);
    if (!g) return;
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    const prev = g.percent;
    if (pct === prev) return;
    setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: pct } : x)));
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setGoalPercent", id, percent: pct }),
      });
      if (!res.ok) { setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x))); toast("Couldn’t save progress — reverted"); return; }
      pushUndo(`set “${undoClip(g.title)}” to ${pct}%`, async () => {
        setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x)));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setGoalPercent", id, percent: prev }) }).catch(() => {});
      });
    } catch {
      setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x)));
      toast("Couldn’t save progress — reverted");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals, toast, pushUndo]);

  // The + on an email row: the subject becomes a Short Term task, the email BODY
  // lands in the task's notes (so opening the task shows the whole message), and
  // a link back to the thread rides along. The email itself stays put (✓
  // archives it separately).
  const makeTaskFromEmail = async (email: Email, source: "gmail" | "zoho") => {
    const title = email.subject && email.subject !== "(no subject)" ? email.subject : `Email from ${email.from}`;
    toast(`→ Short Term: “${undoClip(title)}”`);
    // fetch the body while the task is being created — neither waits on the other
    const contentP = fetch(`/api/${source}?content=${encodeURIComponent(email.id)}`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    const id = await addTask(title, "Short Term");
    if (!id) return;
    if (email.link) {
      fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setLinks", id, links: `Email|${email.link}` }),
      }).catch(() => {});
    }
    const c = await contentP;
    let bodyText = (c?.text || "").trim();
    if (!bodyText && c?.html) bodyText = htmlToText(c.html);
    if (!bodyText) {
      // say so instead of failing silently — the task exists either way, and
      // the thread link on it still reaches the full message
      toast("Task made, but couldn’t pull the email body");
      return;
    }
    const clean = bodyText
      .replace(/\r/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
    // Notes is a Notion rich-text property capped at 2000 chars — leave room for
    // the header line and mark the cut when a long email doesn't fit
    const header = `# ${email.from}${email.date ? ` — ${email.date}` : ""}`;
    const room = 1980 - header.length;
    const notes = `${header}\n${clean.length > room ? clean.slice(0, room) + "\n[cut]" : clean}`;
    fetch("/api/notion", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setClientNotes", id, notes }),
    }).then(res => {
      if (res.ok) patchProject(id, p => ({ ...p, notes })); // visible on open, no refetch
    }).catch(() => {});
  };

  // The calendar button on a task row: put it on the schedule. Reads any date
  // words in the title (same parser as quick capture); a title with none lands
  // on today. The task stays in its list — this dates it, it doesn't move it.
  const sendTaskToCalendar = (id: string) => {
    const t = shortTerm.find(x => x.id === id) || longTerm.find(x => x.id === id);
    if (!t) return;
    const p = parseQuickCapture(t.title);
    const date = p.kind === "event" ? p.date : localIso(new Date());
    const time = p.kind === "event" ? p.time : "";
    addEvent(p.title, date, time, "");
    const d = new Date(`${date}T${time || "00:00"}`);
    const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    toast(`→ Schedule: ${day}${time ? " " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }) : ""}`);
  };

  // ---- Hold-` voice ---------------------------------------------------------
  // Hold the backtick key to dictate. In a text field the words land at the
  // caret; anywhere else the transcript becomes a Short Term task, with a
  // Calendar button on the toast for when it was really an appointment. A quick
  // tap still types a plain backtick.
  // theme index persists per device; hydrated after mount so SSR markup stays stable
  const [themeIdx, setThemeIdx] = useState(0);
  useEffect(() => {
    try {
      const saved = parseInt(localStorage.getItem("knox_theme") || "0", 10);
      if (saved >= 0 && saved < THEMES.length) setThemeIdx(saved);
    } catch {}
  }, []);
  const theme = THEMES[themeIdx] || THEMES[0];
  const cycleTheme = () => {
    const next = (themeIdx + 1) % THEMES.length;
    setThemeIdx(next);
    try { localStorage.setItem("knox_theme", String(next)); } catch {}
    toast(`Theme: ${THEMES[next].name}`);
  };

  const [voice, setVoice] = useState<{ mode: "field" | "capture"; text: string } | null>(null);
  // latest handler closures for the once-registered key listeners. Null at
  // first paint (addTask/addEvent are declared further down), assigned every
  // commit — voice can only fire after mount, so it always sees them populated.
  const voiceOps = useRef<null | {
    addTask: (title: string, status: "Short Term" | "Clients", priority?: boolean) => Promise<string | null>;
    addEvent: (title: string, date: string, time: string, type: string) => void;
    toast: (msg: string, undo?: () => void, actionLabel?: string) => void;
    fetchTasks: () => Promise<void>;
  }>(null);
  useEffect(() => { voiceOps.current = { addTask, addEvent, toast, fetchTasks }; });
  // modal state mirrored into a ref so the once-registered key listeners see it
  const modalOpenRef = useRef(false);
  modalOpenRef.current = !!(openProjectId || openClientId || openActionId || openEmail || editingEvent || progressOpen);

  useEffect(() => {
    let rec: any = null;              // active SpeechRecognition instance
    let listening = false;            // recognition actually started
    let holdTimer: number | null = null;
    let held = false;                 // physical key currently down
    let target: HTMLElement | null = null; // field focused when the hold began
    let finalText = "";
    let cancelled = false;            // Esc / click while listening → discard

    const commit = () => {
      const ops = voiceOps.current;
      const text = finalText.trim();
      const discard = cancelled;
      cancelled = false;
      listening = false; rec = null; finalText = "";
      setVoice(null);
      if (discard || !text || !ops) return;
      if (target) { insertTextAtCursor(target, text); target = null; return; }
      // no field held focus → quick capture. Dates route to the schedule on
      // their own; plain speech lands in Short Term with a Calendar alternate.
      const p = parseQuickCapture(text);
      if (p.kind === "event") {
        ops.addEvent(p.title, p.date, p.time, "");
        const d = new Date(`${p.date}T${p.time || "00:00"}`);
        ops.toast(`→ Schedule: ${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}${p.time ? " " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }) : ""}`);
        return;
      }
      const created = ops.addTask(p.title, "Short Term");
      ops.toast(`→ Short Term: “${p.title.length > 26 ? p.title.slice(0, 26) + "…" : p.title}”`, async () => {
        const id = await created;
        if (id) fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "complete" }) }).catch(() => {});
        ops.addEvent(p.title, localIso(new Date()), "", "");
        voiceOps.current?.fetchTasks();
      }, "Calendar");
    };

    const start = () => {
      const SR = (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition;
      if (!SR) { voiceOps.current?.toast("Voice needs Chrome or Edge — no speech API in this browser"); return; }
      rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.onresult = (ev: any) => {
        let interim = "";
        finalText = "";
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        setVoice(v => (v ? { ...v, text: (finalText + interim).trim() } : v));
      };
      rec.onerror = (ev: any) => {
        if (ev.error === "not-allowed") voiceOps.current?.toast("Mic blocked — allow it for this site in the browser");
      };
      rec.onend = commit; // fires after stop() AND after silence timeouts
      try { rec.start(); } catch { rec = null; return; }
      listening = true;
      setVoice({ mode: target ? "field" : "capture", text: "" });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Backquote" || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault(); // never let raw backticks spray into the page while held
      if (e.repeat || held) return;
      held = true;
      const a = document.activeElement;
      target = isTextField(a) ? (a as HTMLElement) : null;
      holdTimer = window.setTimeout(() => { holdTimer = null; start(); }, 250);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Backquote") return;
      held = false;
      if (holdTimer !== null) {
        // released before the hold threshold → it was a tap, type the backtick
        clearTimeout(holdTimer); holdTimer = null;
        if (target) insertTextAtCursor(target, "`", false);
        target = null;
        return;
      }
      if (listening && rec) { try { rec.stop(); } catch { commit(); } } // commit runs via onend
    };

    // Bail out mid-dictation: Escape or clicking anywhere discards the take.
    // Both run in the capture phase so the same press can't also close a modal,
    // and the cancelling click is swallowed so it doesn't open what it hit.
    const cancel = () => {
      cancelled = true;
      if (rec) { try { rec.stop(); } catch { commit(); } } else commit();
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !listening) return;
      e.preventDefault(); e.stopPropagation();
      cancel();
    };
    const onPointerDown = () => {
      if (!listening) return;
      window.addEventListener("click", (ce) => { ce.stopPropagation(); ce.preventDefault(); }, { capture: true, once: true });
      cancel();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      if (holdTimer !== null) clearTimeout(holdTimer);
      if (rec) { rec.onend = null; try { rec.stop(); } catch {} }
    };
  }, []);

  // ---- Type anywhere → Short Term ------------------------------------------
  // With nothing focused, just start typing: the Short Term add box opens with
  // that first keystroke already in it. "/" keeps jumping to the header capture,
  // "`" belongs to voice, and modals/inputs/buttons are left alone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 || e.key === "/" || e.key === "`" || e.key === " ") return;
      if (modalOpenRef.current) return;
      const a = document.activeElement as HTMLElement | null;
      if (isTextField(a)) return;
      // focused buttons/links/rows handle their own keys (Space/Enter activate)
      if (a && a !== document.body && (a.tagName === "BUTTON" || a.tagName === "A" || a.tagName === "SELECT" || a.getAttribute("role") === "button" || a.getAttribute("role") === "radio")) return;
      e.preventDefault();
      shortAddRef.current?.openWith?.(e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    fetchStatic();
    fetchSpotify();
    fetchGmail();
    fetchSoren();
    fetchSchedule();
  }, [fetchStatic, fetchSpotify, fetchGmail, fetchSoren, fetchSchedule]);

  useEffect(() => {
    spotifyInterval.current = setInterval(fetchSpotify, 10000);
    return () => { if (spotifyInterval.current) clearInterval(spotifyInterval.current); };
  }, [fetchSpotify]);

  // Keep the board live: refetch everything on a slow interval and whenever the
  // tab comes back into focus, so the morning routine's writes (the three, the
  // goals, the Brief) appear without touching REFRESH. Skips while a modal is
  // open or an optimistic add is still reconciling, so a background reconcile
  // can't clobber an in-flight edit.
  const tempPendingRef = useRef(false);
  tempPendingRef.current =
    shortTerm.some(t => t.id.startsWith("temp-")) ||
    longTerm.some(p => p.id.startsWith("temp-")) ||
    events.some(e => e.id.startsWith("temp-"));
  useEffect(() => {
    const refresh = () => {
      if (document.hidden || modalOpenRef.current || tempPendingRef.current) return;
      fetchTasks(); fetchGmail(); fetchSoren(); fetchSchedule();
    };
    const iv = setInterval(refresh, 4 * 60 * 1000);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", onVis); };
  }, [fetchTasks, fetchGmail, fetchSoren, fetchSchedule]);


  // the hover popover is pinned to a captured rect, so it detaches on scroll —
  // just dismiss it (capture:true also catches the inner panel's scroll)
  useEffect(() => {
    if (!hover) return;
    const clear = () => setHover(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [hover]);

  // trim a title for use inside a short undo label
  const undoClip = (s: string) => (s.length > 24 ? s.slice(0, 24) + "…" : s);

  // open a project's modal, clearing any hover preview first so a popover can't
  // stay pinned on screen behind/after the modal
  const handleOpenProject = useCallback((id: string) => { setHover(null); setOpenProjectId(id); }, []);

  // stable handles for the map/banner (memoized components stay quiet through
  // the every-second clock re-render)
  const openMap = useCallback(() => setProgressOpen(true), []);
  const mapOpenProject = useCallback((id: string) => { setProgressOpen(false); handleOpenProject(id); }, [handleOpenProject]);
  const mapOpenAction = useCallback((id: string) => { setProgressOpen(false); setOpenActionId(id); }, []);
  const closeMap = useCallback(() => setProgressOpen(false), []);

  // Save a client's note (optimistic; persisted to the Notion "Notes" property).
  const saveClientNotes = async (id: string, notes: string) => {
    if (id.startsWith("temp-")) return;
    const prev = clients.find(c => c.id === id)?.notes ?? "";
    if (prev === notes) return;
    setClients(cs => cs.map(c => c.id === id ? { ...c, notes } : c));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id, notes }) });
      if (!res.ok) { setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c)); toast("Couldn’t save note — reverted"); return; }
      pushUndo("edit note", async () => {
        setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id, notes: prev }) });
      });
    } catch { setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c)); toast("Couldn’t save note — reverted"); }
  };

  // Set a client's 1–5 priority; re-sorts so higher priority floats to the top.
  const setClientRating = async (id: string, rating: number) => {
    if (id.startsWith("temp-")) return;
    const cur = clients.find(c => c.id === id);
    if (!cur) return;
    const prev = cur.rating ?? 0;
    if (prev === rating) return;
    setClients(cs => cs.map(c => c.id === id ? { ...c, rating } : c).sort(byClient)); // optimistic + re-sort
    const revert = () => setClients(cs => cs.map(c => c.id === id ? { ...c, rating: prev } : c).sort(byClient));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientRating", id, rating }) });
      if (!res.ok) { revert(); toast("Couldn’t set priority — reverted"); return; }
      pushUndo(`set ${cur.title.slice(0, 20)} priority`, async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientRating", id, rating: prev }) });
      });
    } catch { revert(); toast("Couldn’t set priority — reverted"); }
  };

  const completeTask = async (id: string) => {
    const done = shortTerm.find(t => t.id === id) || longTerm.find(t => t.id === id) || clients.find(t => t.id === id) || actions.find(a => a.id === id);
    // optimistic: drop it from the UI immediately
    setShortTerm(prev => prev.filter(t => t.id !== id));
    setLongTerm(prev => prev.filter(t => t.id !== id));
    setClients(prev => prev.filter(t => t.id !== id));
    setActions(prev => prev.filter(a => a.id !== id));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "complete" }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t complete — reverted"); return; }
      pushUndo(`complete “${undoClip(done?.title || "task")}”`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "restore" }) });
        await fetchTasks();
      });
    } catch {
      await fetchTasks(); toast("Couldn’t complete — reverted");
    }
  };

  const editTask = async (id: string, newTitle: string) => {
    const prevTitle = (shortTerm.find(t => t.id === id) || longTerm.find(t => t.id === id) || clients.find(t => t.id === id))?.title ?? "";
    // Optimistic update
    setShortTerm(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));
    setLongTerm(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));
    setClients(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));

    // API call
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, title: newTitle, action: "update" }),
      });
      if (!res.ok) {
        await fetchTasks(); // revert just the task lists (no full-dashboard reload)
        toast("Rename failed — reverted");
        return;
      }
      if (prevTitle && prevTitle !== newTitle) {
        pushUndo(`rename to “${undoClip(newTitle)}”`, async () => {
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, title: prevTitle, action: "update" }) });
          await fetchTasks();
        });
      }
    } catch {
      await fetchTasks();
      toast("Rename failed — reverted");
    }
  };

  // Short Term tasks and Clients differ in shape (Short Term carries a checklist,
  // Clients don't), so add to the right list with the right shape. Returns the
  // created page id so callers (voice capture's CALENDAR button, email→task) can
  // follow up on the row they just made.
  const addTask = async (title: string, status: "Short Term" | "Clients", priority = false): Promise<string | null> => {
    const tempId = `temp-${Date.now()}`;
    if (status === "Short Term") setShortTerm(prev => [...prev, { id: tempId, title, items: [], priority }]);
    else setClients(prev => [...prev, { id: tempId, title }]);
    const rollback = () => status === "Short Term"
      ? setShortTerm(prev => prev.filter(t => t.id !== tempId))
      : setClients(prev => prev.filter(t => t.id !== tempId));
    const swap = (realId: string) => status === "Short Term"
      ? setShortTerm(prev => prev.map(t => t.id === tempId ? { ...t, id: realId } : t))
      : setClients(prev => prev.map(t => t.id === tempId ? { ...t, id: realId } : t));
    try {
      const res = await fetch("/api/notion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { rollback(); toast("Couldn’t add — try again"); return null; }
      // swap the temp id for the real page id in place (no reconcile GET)
      if (data.id) {
        swap(data.id);
        // persist priority for a task added straight into the High Priority box
        if (priority && status === "Short Term") {
          fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setPriority", id: data.id, priority: true }) }).catch(() => {});
        }
        pushUndo(`add “${undoClip(title)}”`, async () => {
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) });
          await fetchTasks();
        });
        return data.id as string;
      } else fetchTasks();
    } catch {
      rollback(); toast("Couldn’t add — try again");
    }
    return null;
  };

  // A Long Term "project" is a Notion page (Status=Long Term) that starts empty.
  const addProject = async (title: string) => {
    const tempId = `temp-${Date.now()}`;
    setLongTerm(prev => [...prev, { id: tempId, title, items: [] }]);
    try {
      const res = await fetch("/api/notion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, status: "Long Term" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLongTerm(prev => prev.filter(p => p.id !== tempId));
        toast("Couldn’t create project — try again");
        return;
      }
      if (data.id) {
        // swap temp -> real page id in place (new project has no items yet), and
        // carry an already-open modal across the swap so it doesn't vanish
        setLongTerm(prev => prev.map(p => p.id === tempId ? { ...p, id: data.id } : p));
        setOpenProjectId(cur => (cur === tempId ? data.id : cur));
        pushUndo(`add project “${undoClip(title)}”`, async () => {
          setOpenProjectId(cur => (cur === data.id ? null : cur));
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) });
          await fetchTasks();
        });
      } else {
        fetchTasks();
      }
    } catch {
      setLongTerm(prev => prev.filter(p => p.id !== tempId));
      toast("Couldn’t create project — try again");
    }
  };

  // A project can live in either Short Term or Long Term, so update whichever
  // list holds it (ids are unique, so at most one list actually changes).
  const patchProject = (projectId: string, fn: (p: Project) => Project) => {
    setLongTerm(prev => prev.map(p => p.id === projectId ? fn(p) : p));
    setShortTerm(prev => prev.map(p => p.id === projectId ? fn(p) : p));
  };
  const findProject = (projectId: string): Project | null =>
    longTerm.find(p => p.id === projectId) || shortTerm.find(p => p.id === projectId) || null;

  // Save a project's notes to its Notion page (reuses the generic Notes property
  // writer). Optimistic with revert + undo.
  const saveProjectNotes = async (projectId: string, notes: string) => {
    if (projectId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.notes ?? "";
    if (prev === notes) return;
    patchProject(projectId, p => ({ ...p, notes }));
    const revert = () => patchProject(projectId, p => ({ ...p, notes: prev }));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id: projectId, notes }) });
      if (!res.ok) { revert(); toast("Couldn’t save notes — reverted"); return; }
      pushUndo("edit notes", async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id: projectId, notes: prev }) });
      });
    } catch { revert(); toast("Couldn’t save notes — reverted"); }
  };

  // Save a project's reference links (optimistic, with revert + undo).
  const saveProjectLinks = async (projectId: string, links: SavedLink[]) => {
    if (projectId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.links ?? "";
    const next = serializeLinks(links);
    if (prev === next) return;
    patchProject(projectId, p => ({ ...p, links: next }));
    const revert = () => patchProject(projectId, p => ({ ...p, links: prev }));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setLinks", id: projectId, links: next }) });
      if (!res.ok) { revert(); toast("Couldn’t save link — reverted"); return; }
      pushUndo("edit links", async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setLinks", id: projectId, links: prev }) });
      });
    } catch { revert(); toast("Couldn’t save link — reverted"); }
  };

  // ----- Checklist items within a project (optimistic) -----
  const addChecklistItem = async (projectId: string, text: string) => {
    if (projectId.startsWith("temp-")) return; // project page doesn't exist yet
    const trimmed = text.trim();
    if (!trimmed) return;
    const tempId = `temp-${Date.now()}`;
    patchProject(projectId, p => ({ ...p, items: [...p.items, { id: tempId, text: trimmed, checked: false }] }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "addChecklistItem", projectId, text: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item?.id) {
        patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== tempId) }));
        return;
      }
      // swap the temp id for the real Notion block id
      patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === tempId ? { ...it, id: data.item.id } : it) }));
      const realId = data.item.id;
      pushUndo(`add item “${undoClip(trimmed)}”`, async () => {
        patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== realId) }));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deleteChecklistItem", itemId: realId }) });
      });
    } catch {
      patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== tempId) }));
    }
  };

  const deleteChecklistItem = async (projectId: string, itemId: string) => {
    if (itemId.startsWith("temp-")) return;
    const proj = findProject(projectId);
    const idx = proj ? proj.items.findIndex(it => it.id === itemId) : -1;
    const removed = idx >= 0 ? proj!.items[idx] : null;
    patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== itemId) }));
    // on failure re-insert only the removed item at its old spot, keeping any
    // concurrent toggles/adds to sibling items intact
    const restore = () => {
      if (!removed) return;
      patchProject(projectId, p => {
        if (p.items.some(it => it.id === removed.id)) return p;
        const items = [...p.items];
        items.splice(Math.min(idx, items.length), 0, removed);
        return { ...p, items };
      });
    };
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deleteChecklistItem", itemId }),
      });
      if (!res.ok) { restore(); return; }
      if (removed) {
        // the original block is gone; undo re-creates it as a fresh block
        pushUndo(`delete item “${undoClip(removed.text)}”`, async () => {
          const r = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addChecklistItem", projectId, text: removed.text }) });
          const d = await r.json().catch(() => ({}));
          const newId = d.item?.id || `temp-${Date.now()}`;
          patchProject(projectId, p => {
            const items = [...p.items];
            items.splice(Math.min(idx, items.length), 0, { id: newId, text: removed.text, checked: false });
            return { ...p, items };
          });
        });
      }
    } catch {
      restore();
    }
  };

  // Check / un-check a checklist item. The item stays in the list struck
  // through — that persistence is what makes project progress measurable.
  const toggleChecklistItem = async (projectId: string, itemId: string, checked: boolean) => {
    if (itemId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.items.find(it => it.id === itemId)?.checked ?? false;
    if (prev === checked) return;
    const patch = (v: boolean) => patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, checked: v } : it) }));
    patch(checked);
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateChecklistItem", itemId, checked }),
      });
      if (!res.ok) { patch(prev); toast("Couldn’t update the item — reverted"); return; }
      pushUndo(`${checked ? "check" : "uncheck"} an item`, async () => {
        patch(prev);
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateChecklistItem", itemId, checked: prev }) }).catch(() => {});
      });
    } catch {
      patch(prev); toast("Couldn’t update the item — reverted");
    }
  };

  const editChecklistItem = async (projectId: string, itemId: string, text: string) => {
    if (itemId.startsWith("temp-")) return;
    const trimmed = text.trim();
    const prev = findProject(projectId)?.items.find(it => it.id === itemId)?.text ?? "";
    if (!trimmed || trimmed === prev) return;
    patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, text: trimmed } : it) }));
    const revert = () => patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, text: prev } : it) }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateChecklistItem", itemId, text: trimmed }),
      });
      if (!res.ok) { revert(); toast("Couldn’t rename item — reverted"); return; }
      pushUndo(`rename item to “${undoClip(trimmed)}”`, async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateChecklistItem", itemId, text: prev }) });
      });
    } catch {
      revert(); toast("Couldn’t rename item — reverted");
    }
  };

  // Reorder a project's checklist items. Notion can't move blocks, so we recreate
  // them in the new order (server appends the new sequence then deletes the old
  // blocks); the item ids therefore change, which we swap in from the response.
  const reorderChecklistItems = async (projectId: string, newItems: ChecklistItem[]) => {
    const proj = findProject(projectId);
    if (!proj) return;
    const prevItems = proj.items;
    if (newItems.some(it => it.id.startsWith("temp-"))) return; // wait until every block is saved
    if (newItems.length === prevItems.length && newItems.every((it, i) => it.id === prevItems[i].id)) return; // unchanged
    patchProject(projectId, p => ({ ...p, items: newItems })); // optimistic
    const oldIds = prevItems.map(it => it.id);
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reorderChecklist", projectId, items: newItems.map(it => ({ text: it.text, checked: it.checked })), oldIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.items)) { await fetchTasks(); toast("Couldn’t reorder — reverted"); return; }
      patchProject(projectId, p => ({ ...p, items: data.items })); // swap temp/old ids for the new block ids
      pushUndo("reorder items", async () => {
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reorderChecklist", projectId, items: prevItems.map(it => ({ text: it.text, checked: it.checked })), oldIds: data.items.map((it: any) => it.id) }),
        }).catch(() => {});
        await fetchTasks();
      });
    } catch { await fetchTasks(); toast("Couldn’t reorder — reverted"); }
  };

  // Pull a checklist item OUT of a project (drag it off the modal): it becomes its
  // own Short Term task and the project window closes.
  const extractChecklistItem = async (projectId: string, itemId: string) => {
    if (itemId.startsWith("temp-") || projectId.startsWith("temp-")) return;
    const removed = findProject(projectId)?.items.find(it => it.id === itemId);
    if (!removed) return;
    const text = removed.text;
    patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== itemId) })); // optimistic remove
    const tempId = `temp-extract-${Date.now()}`;
    setShortTerm(prev => [...prev, { id: tempId, title: text || "Untitled", items: [], priority: false }]);
    setOpenProjectId(null); // pull the user out of the window view
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "extractItem", projectId, itemId, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) { setShortTerm(prev => prev.filter(t => t.id !== tempId)); await fetchTasks(); toast("Couldn’t pull out — reverted"); return; }
      setShortTerm(prev => prev.map(t => t.id === tempId ? { ...t, id: data.id } : t));
      pushUndo(`pull out “${undoClip(text)}”`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) }).catch(() => {});
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addChecklistItem", projectId, text }) }).catch(() => {});
        await fetchTasks();
      });
    } catch { setShortTerm(prev => prev.filter(t => t.id !== tempId)); await fetchTasks(); toast("Couldn’t pull out — reverted"); }
  };

  // Merge one movable item INTO a bucket: its title (and its own checklist items)
  // become checklist items in the target, and the source page is archived.
  const mergeInto = async (targetId: string, sourceId: string) => {
    setDragOver(null);
    if (!sourceId || sourceId === targetId) return;
    if (targetId.startsWith("temp-") || sourceId.startsWith("temp-")) return;
    const source = findProject(sourceId);
    if (!source) return;
    const targetTitle = findProject(targetId)?.title || "";

    const stamp = Date.now();
    const merged = [
      { id: `temp-${stamp}-t`, text: source.title, checked: false },
      ...source.items.map((it, i) => ({ id: `temp-${stamp}-${i}`, text: it.text, checked: it.checked })),
    ];
    // optimistic: remove the source, append its content to the target
    setLongTerm(prev => prev.filter(p => p.id !== sourceId));
    setShortTerm(prev => prev.filter(p => p.id !== sourceId));
    if (openProjectId === sourceId) setOpenProjectId(null);
    patchProject(targetId, p => ({ ...p, items: [...p.items, ...merged] }));

    let ok = false;
    let appendedIds: string[] = [];
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mergeInto", targetId, sourceId,
          title: source.title, items: source.items.map(it => ({ text: it.text, checked: it.checked })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      ok = res.ok && !!data.success;
      appendedIds = data.appendedIds || [];
    } catch {}
    // reconcile: swaps temp item ids for real block ids and confirms the source
    // is gone (or restores the true state if the merge failed)
    await fetchTasks();
    const clip = (s: string) => (s.length > 22 ? s.slice(0, 22) + "…" : s);
    if (ok) {
      const undoMerge = async () => {
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unmerge", sourceId, blockIds: appendedIds }),
        }).catch(() => {});
        await fetchTasks();
      };
      toast(`Merged “${clip(source.title)}” into “${clip(targetTitle)}”`, undoMerge);
      pushUndo(`merge “${undoClip(source.title)}”`, undoMerge);
    } else {
      toast("Merge failed — reverted");
    }
  };

  // Move a task between Short Term and Long Term by dragging it to the other list
  const moveTask = async (id: string, target: "Short Term" | "Long Term") => {
    if (id.startsWith("temp-")) return; // not yet reconciled to a real page id
    const inShort = shortTerm.find(t => t.id === id);
    const inLong = longTerm.find(p => p.id === id);
    const src = inShort || inLong;
    if (!src) return;
    // already in the target list -> nothing to do
    if ((inShort && target === "Short Term") || (inLong && target === "Long Term")) return;

    // optimistic move between the two lists — both carry a checklist now, so move
    // the whole project across; the items persist (its Notion blocks stay put).
    if (target === "Short Term") {
      setLongTerm(prev => prev.filter(p => p.id !== id));
      setShortTerm(prev => [...prev, src]);
    } else {
      setShortTerm(prev => prev.filter(t => t.id !== id));
      setLongTerm(prev => [...prev, src]);
    }

    const origin: "Short Term" | "Long Term" = inShort ? "Short Term" : "Long Term";
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: target, action: "move" }),
      });
      if (!res.ok) { await fetchTasks(); toast("Move failed — reverted"); return; }
      pushUndo(`move “${undoClip(src.title)}” to ${target}`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status: origin, action: "move" }) });
        await fetchTasks();
      });
    } catch {
      await fetchTasks(); toast("Move failed — reverted");
    }
  };

  // Flag/unflag a Short Term task as high priority (persists to Notion's Priority
  // checkbox); optimistic, reverts via a refetch on failure.
  const setPriority = async (id: string, priority: boolean) => {
    if (id.startsWith("temp-")) return;
    const cur = findProject(id);
    if (cur && !!cur.priority === priority) return; // already in that state
    const wasPriority = !!cur?.priority;
    const title = cur?.title || "task";
    patchProject(id, p => ({ ...p, priority }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setPriority", id, priority }),
      });
      if (!res.ok) { await fetchTasks(); toast("Priority change failed — reverted"); return; }
      pushUndo(`${priority ? "flag" : "unflag"} “${undoClip(title)}”`, async () => {
        patchProject(id, p => ({ ...p, priority: wasPriority }));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setPriority", id, priority: wasPriority }) });
      });
    } catch {
      await fetchTasks(); toast("Priority change failed — reverted");
    }
  };

  // Drop handler for the Short Term high/normal zones: pull the item into Short
  // Term if it came from Long Term, then set its priority flag.
  // Personal notes on a Today item — the Scratch property, its own space. The
  // routine's why-line in Notes is never touched, so the box starts empty.
  const saveActionScratch = async (id: string, scratch: string) => {
    const a = actions.find(x => x.id === id);
    if (!a || (a.scratch || "") === scratch) return;
    const prev = a.scratch || "";
    setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch } : x)));
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setScratch", id, scratch }),
      });
      if (!res.ok) { setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x))); toast("Couldn’t save the note — reverted"); return; }
      pushUndo(`edit notes on “${undoClip(a.title)}”`, async () => {
        setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x)));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setScratch", id, scratch: prev }) }).catch(() => {});
      });
    } catch {
      setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x)));
      toast("Couldn’t save the note — reverted");
    }
  };

  // Drag a Short Term / High Priority task INTO Today: a deliberate hand-tag,
  // which is exactly what the tag-only rule allows. Buckets are refused, and
  // the six cap is enforced at the door.
  const moveTaskToToday = async (id: string) => {
    if (!id || id.startsWith("temp-")) return;
    if (actions.some(a => a.id === id)) return; // already on the board
    const t = shortTerm.find(x => x.id === id);
    if (!t) {
      if (longTerm.some(p => p.id === id)) toast("Buckets stay in Projects — drag a task instead");
      return;
    }
    if (actions.length >= 6) { toast("Today is full — six max"); return; }
    const nextOrder = actions.reduce((m, a) => Math.max(m, a.order ?? 0), 0) + 1;
    setShortTerm(prev => prev.filter(x => x.id !== id));
    setActions(prev => [...prev, { id, title: t.title, notes: t.notes, links: t.links, plan: "", order: nextOrder, done: false, status: "Short Term" }]);
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionTag", id, tagged: true, order: nextOrder }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t tag it — reverted"); return; }
      pushUndo(`put “${undoClip(t.title)}” on Today`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setActionTag", id, tagged: false }) }).catch(() => {});
        await fetchTasks();
      });
      toast("→ Today");
    } catch {
      await fetchTasks(); toast("Couldn’t tag it — reverted");
    }
    await fetchTasks();
  };

  // Drag-reorder within the Today board. Order = index persists to Notion, so
  // the arrangement survives refreshes and the morning routine's next write.
  const reorderActions = (draggedId: string, targetId: string, placeBefore: boolean) => {
    if (!draggedId || draggedId === targetId || draggedId.startsWith("temp-")) return;
    const prevIds = actions.map(a => a.id);
    const dragged = actions.find(a => a.id === draggedId);
    const arr = actions.filter(a => a.id !== draggedId);
    const ti = arr.findIndex(a => a.id === targetId);
    if (!dragged || ti < 0) return;
    arr.splice(placeBefore ? ti : ti + 1, 0, dragged);
    setActions(arr.map((a, i) => ({ ...a, order: i })));
    persistTaskOrder(arr.map(a => a.id));
    pushUndo("reorder Today", async () => {
      setActions(cur => sortByIds(cur, prevIds).map((a, i) => ({ ...a, order: i })));
      persistTaskOrder(prevIds);
    });
  };

  // A Today card dragged into High Priority (or plain Short Term): it leaves
  // the board — un-tagged, deliberately, by your own hand — and lands as a
  // Short Term task with the priority flag to match the box it was dropped on.
  // Dragging a finished card reopens it (Status back to Short Term).
  const moveActionOut = async (id: string, priority: boolean) => {
    const a = actions.find(x => x.id === id);
    if (!a) return;
    setActions(prev => prev.filter(x => x.id !== id));
    setShortTerm(prev => [...prev, { id, title: a.title, items: [], priority, notes: a.notes, links: a.links }]);
    const post = (body: Record<string, unknown>) =>
      fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      await Promise.all([
        post({ action: "setActionTag", id, tagged: false }),
        post({ action: "setPriority", id, priority }),
        post({ id, status: "Short Term", action: "move" }),
      ]);
      pushUndo(`move “${undoClip(a.title)}” off Today`, async () => {
        await Promise.all([
          post({ action: "setActionTag", id, tagged: true, order: a.order }),
          post({ action: "setPriority", id, priority: false }),
          a.done ? post({ action: "setActionDone", id, done: true }) : Promise.resolve(),
        ]).catch(() => {});
        await fetchTasks();
      });
      toast(priority ? "→ High Priority" : "→ Short Term");
    } catch {
      toast("Couldn’t move it — reverted");
    }
    await fetchTasks();
  };

  const dropToPriority = (id: string, priority: boolean) => {
    if (!id || id.startsWith("temp-")) return;
    if (actions.some(a => a.id === id)) { moveActionOut(id, priority); return; }
    if (longTerm.some(p => p.id === id)) moveTask(id, "Short Term");
    setPriority(id, priority);
  };

  // Persist a list's manual order to Notion (Order = index for each page id).
  const persistTaskOrder = (ids: string[]) => {
    fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reorderTasks", ids }) }).catch(() => {});
  };
  const sortByIds = <T extends { id: string }>(arr: T[], ids: string[]) => {
    const pos = new Map(ids.map((id, i) => [id, i]));
    return [...arr].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity));
  };

  // Drag-reorder a task within its OWN list. Short Term reorders only within the
  // same box (high vs normal); returns true if it actually reordered so the row's
  // drop handler knows to stop the event (else it bubbles to the move/priority
  // drop zone). Long Term isn't reorderable — it's arranged by warmth.
  const reorderTask = (draggedId: string, targetId: string, placeBefore: boolean): boolean => {
    if (!draggedId || draggedId === targetId || draggedId.startsWith("temp-")) return false;
    const inShort = shortTerm.some(t => t.id === draggedId) && shortTerm.some(t => t.id === targetId);
    const inClients = clients.some(t => t.id === draggedId) && clients.some(t => t.id === targetId);
    const apply = (list: (Task | Project)[], setList: (v: any) => void) => {
      const prevIds = list.map(t => t.id);
      const dr = list.find(t => t.id === draggedId)!;
      const arr = list.filter(t => t.id !== draggedId);
      const ti = arr.findIndex(t => t.id === targetId);
      arr.splice(placeBefore ? ti : ti + 1, 0, dr);
      setList(arr);
      persistTaskOrder(arr.map(t => t.id));
      pushUndo("reorder", async () => { setList((cur: any[]) => sortByIds(cur, prevIds)); persistTaskOrder(prevIds); });
    };
    if (inShort) {
      const dr = shortTerm.find(t => t.id === draggedId)!;
      const tg = shortTerm.find(t => t.id === targetId)!;
      if (!!dr.priority !== !!tg.priority) return false; // different box → let it move instead
      apply(shortTerm, setShortTerm);
      return true;
    }
    if (inClients) { apply(clients, setClients); return true; }
    return false;
  };

  const archiveEmail = async (id: string) => {
    const em = emails.find(e => e.id === id);
    setEmails(prev => prev.filter(e => e.id !== id));
    try {
      const res = await fetch("/api/gmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { toast("Archive failed — reverted"); }
      else pushUndo(`archive “${undoClip(em?.subject || "email")}”`, async () => {
        await fetch("/api/gmail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "unarchive" }) });
        await fetchGmail();
      });
    } catch { toast("Archive failed — reverted"); }
    await fetchGmail();
  };

  const archiveSorenEmail = async (id: string) => {
    const em = sorenEmails.find(e => e.id === id);
    setSorenEmails(prev => prev.filter(e => e.id !== id));
    try {
      const res = await fetch("/api/zoho", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { toast("Archive failed — reverted"); }
      else pushUndo(`archive “${undoClip(em?.subject || "email")}”`, async () => {
        await fetch("/api/zoho", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "unarchive" }) });
        await fetchSoren();
      });
    } catch { toast("Archive failed — reverted"); }
    await fetchSoren();
  };

  const deleteEvent = async (id: string) => {
    const ev = events.find(e => e.id === id);
    setEvents(prev => prev.filter(e => e.id !== id));
    try {
      const res = await fetch("/api/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { await fetchSchedule(); toast("Couldn’t delete — reverted"); return; }
      if (!id.startsWith("temp-")) pushUndo(`delete event “${undoClip(ev?.title || "event")}”`, async () => {
        await fetch("/api/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "restore" }) });
        await fetchSchedule();
      });
    } catch { await fetchSchedule(); toast("Couldn’t delete — reverted"); }
  };

  const addEvent = async (title: string, date: string, time: string, type: string) => {
    // with a time it's a timed event (stored as a UTC ISO so it round-trips);
    // without a time it's an all-day event (date-only string)
    const hasTime = !!time;
    const notionDate = hasTime ? new Date(`${date}T${time}`).toISOString() : date;
    const tempId = `temp-${Date.now()}`;
    // optimistic display (reconciled by fetchSchedule)
    // local calendar days — toISOString here flipped the labels every evening
    const now = new Date();
    const todayStr = localIso(now);
    const tomStr = localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const evDay = hasTime ? notionDate.split("T")[0] : date;
    const dObj = new Date(hasTime ? `${date}T${time}` : `${date}T00:00`);
    const displayDate = evDay === todayStr ? "Today" : evDay === tomStr ? "Tomorrow" : dObj.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const displayTime = hasTime ? dObj.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }) : "";
    setEvents(prev => [...prev, { id: tempId, title, displayDate, displayTime, type }]);
    try {
      const res = await fetch("/api/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, date: notionDate, type }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setEvents(prev => prev.filter(e => e.id !== tempId)); toast("Couldn’t add event — try again"); return; }
      if (data.id) pushUndo(`add event “${undoClip(title)}”`, async () => {
        await fetch("/api/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id }) });
        await fetchSchedule();
      });
    } catch { setEvents(prev => prev.filter(e => e.id !== tempId)); toast("Couldn’t add event — try again"); return; }
    fetchSchedule();
  };

  // Edit an existing event's title / date / time / type.
  const updateEvent = async (id: string, title: string, date: string, time: string, type: string) => {
    const prev = events.find(e => e.id === id);
    if (!prev || id.startsWith("temp-")) return;
    const hasTime = !!time;
    const notionDate = hasTime ? new Date(`${date}T${time}`).toISOString() : date;
    // optimistic display (reconciled by fetchSchedule)
    // local calendar days — toISOString here flipped the labels every evening
    const now = new Date();
    const todayStr = localIso(now);
    const tomStr = localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const evDay = hasTime ? notionDate.split("T")[0] : date;
    const dObj = new Date(hasTime ? `${date}T${time}` : `${date}T00:00`);
    const displayDate = evDay === todayStr ? "Today" : evDay === tomStr ? "Tomorrow" : dObj.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const displayTime = hasTime ? dObj.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }) : "";
    setEvents(evs => evs.map(e => e.id === id ? { ...e, title, type, displayDate, displayTime, editDate: date, editTime: time } : e));
    try {
      const res = await fetch("/api/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "update", title, date: notionDate, type }) });
      if (!res.ok) { await fetchSchedule(); toast("Couldn’t save event — reverted"); return; }
      pushUndo(`edit event “${undoClip(title)}”`, async () => {
        const pHasTime = !!prev.editTime;
        const pNotionDate = pHasTime ? new Date(`${prev.editDate}T${prev.editTime}`).toISOString() : (prev.editDate || "");
        if (pNotionDate) await fetch("/api/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "update", title: prev.title, date: pNotionDate, type: prev.type }) }).catch(() => {});
        await fetchSchedule();
      });
    } catch { await fetchSchedule(); toast("Couldn’t save event — reverted"); }
    fetchSchedule();
  };

  const spotifyAction = async (action: string) => {
    // optimistic: flip play/pause in the UI immediately
    if (action === "play" || action === "pause") {
      setNowPlaying(p => ({ ...p, playing: action === "play" }));
    }
    await fetch("/api/spotify/now-playing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setTimeout(fetchSpotify, 500);
  };

  const setSpotifyVolume = async (v: number) => {
    setVolume(v);
    await fetch(`/api/spotify/volume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ volume: v }),
    });
  };

  const playPlaylist = async (uri: string) => {
    await fetch("/api/spotify/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uri }),
    });
    setShowPlaylists(false);
    setTimeout(fetchSpotify, 800);
  };

  // Finish / un-finish a Today item. It stays on the board either way: crossed
  // off rather than removed, still clickable to read its plan. Optimistic, with
  // a rollback if Notion rejects it, and Ctrl+Z flips it back.
  const toggleActionDone = useCallback(async (id: string, done: boolean) => {
    const prev = actions.find(a => a.id === id);
    if (!prev || !!prev.done === done) return;
    const priorStatus = prev.status || "Short Term";
    const patch = (v: boolean) => setActions(cur => cur.map(a => (a.id === id ? { ...a, done: v } : a)));
    patch(done);
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionDone", id, done, status: priorStatus }),
      });
      if (!res.ok) { patch(!done); toast(done ? "Couldn’t finish that — reverted" : "Couldn’t reopen that — reverted"); return; }
      const data = await res.json().catch(() => ({}));
      if (data.status) setActions(cur => cur.map(a => (a.id === id ? { ...a, status: data.status } : a)));
      pushUndo(`${done ? "finish" : "reopen"} “${undoClip(prev.title)}”`, async () => {
        patch(!done);
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "setActionDone", id, done: !done, status: priorStatus }),
        }).catch(() => {});
      });
    } catch {
      patch(!done); toast("Couldn’t update that — reverted");
    }
  }, [actions, pushUndo, toast]);

  const progressPct = nowPlaying.duration ? (nowPlaying.progress || 0) / nowPlaying.duration * 100 : 0;

  // modal + hover read live project state so optimistic item edits reflect instantly
  const openProject = openProjectId ? findProject(openProjectId) : null;
  const openClient = openClientId ? clients.find(c => c.id === openClientId) : null;
  const openAction = openActionId ? actions.find(a => a.id === openActionId) : null;
  const hoverProject = hover && !openProjectId ? findProject(hover.id) : null;
  const shortHigh = shortTerm.filter(t => t.priority);
  const shortNormal = shortTerm.filter(t => !t.priority);
  // Today shows six, full stop. Anything tagged beyond six stays off the board
  // (the header shows the surplus count so over-tagging is visible).
  const todayShown = actions.slice(0, 6);

  return (
    <div style={{
      background: theme.bg,
      // definite viewport height (not minHeight) so the flex column is bounded:
      // main gets the leftover space and its panels scroll internally, instead of
      // the whole page growing past the (non-scrolling) viewport and clipping the footer
      height: "100vh",
      width: "100vw",
      overflow: "hidden",
      display: "flex",
      flexDirection: "column",
      backgroundImage: "linear-gradient(rgba(255,255,255,0.012) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.012) 1px, transparent 1px)",
      backgroundSize: "48px 48px",
      fontFamily: "'DM Sans', sans-serif",
    }}>
      <GlowyWaves />
      {/* scanline sweeps behind the panels (z0), not over the text */}
      <div className="scan" aria-hidden style={{
        position: "fixed", top: 0, left: 0, right: 0, height: 1,
        background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.06), transparent)",
        animation: "scan 12s linear infinite", zIndex: 0, pointerEvents: "none",
      }} />

      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "20px 24px 12px", position: "relative", zIndex: 1 }}>
        <h1 style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0,0,0,0)", whiteSpace: "nowrap", border: 0 }}>Knox Command Center</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#999", boxShadow: "0 0 8px #999" }} />
          <Tag accent>KNOX // COMMAND CENTER</Tag>
        </div>
        {/* the voice slot — live transcript renders here while ` is held */}
        <div aria-live="polite" style={{ flex: "0 1 420px", minWidth: 160, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 22, overflow: "hidden" }}>
          {voice ? (
            <>
              <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: "#c06464", boxShadow: "0 0 8px #c06464", animation: "skpulse 1.2s ease-in-out infinite", flexShrink: 0 }} />
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.14em", color: "#9a9a9a", flexShrink: 0 }}>
                {voice.mode === "field" ? "DICTATING" : "LISTENING"}
              </span>
              <span style={{ fontSize: 12, color: "#cfcfcf", fontStyle: "italic", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                {voice.text || "…"}
              </span>
            </>
          ) : (
            <span aria-hidden style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: "0.14em", color: "#3a3a3a", userSelect: "none" }}>
              HOLD ` TO TALK
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <Tag>{clock.day}</Tag>
          <Tag>{clock.date}</Tag>
          <button onClick={cycleTheme} title="Cycle theme" aria-label={`Theme: ${theme.name}. Click for the next one`} style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}>
            <Tag>{theme.name}</Tag>
          </button>
          <button onClick={() => { fetchStatic(); fetchGmail(); fetchSoren(); fetchSpotify(); fetchSchedule(); }} style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}>
            <Tag>REFRESH</Tag>
          </button>
        </div>
      </header>

      <div style={{ textAlign: "center", padding: "4px 0 16px" }}>
        <div style={{
          fontFamily: "'Barlow Condensed', sans-serif",
          fontSize: "clamp(64px, 9vw, 108px)",
          fontWeight: 300,
          letterSpacing: "0.06em",
          color: "#f0f0f0",
          lineHeight: 1,
          display: "inline-flex",
          alignItems: "center",
          gap: "0.04em",
        }}>
          <span>{clock.h}</span>
          <span style={{ color: "#303030", fontWeight: 200 }}>:</span>
          <span>{clock.m}</span>
          <span style={{ color: "#303030", fontWeight: 200 }}>:</span>
          <span style={{ color: "#484848", fontSize: "0.45em", alignSelf: "flex-end", paddingBottom: "0.2em" }}>{clock.s}</span>
          <span style={{ color: "#484848", fontSize: "0.28em", alignSelf: "flex-end", paddingBottom: "0.32em", letterSpacing: "0.1em" }}>{clock.ampm}</span>
        </div>
      </div>

      <main style={{
        flex: 1,
        display: "grid",
        // flat 4-col board (same proportions as the old 1fr/3fr[0.5fr 1fr]/1fr).
        // Only cols 1-2 split into rows, so Today takes space from Soren + Short
        // Term while Projects and email keep their full height.
        // the wide track sits in the middle now: Up Next | Today (wide) | map
        gridTemplateColumns: "1fr 2fr 1fr 1fr",
        // three rows: content, the thin banner strip (the panhandle), content.
        gridTemplateRows: "1.8fr auto 1.25fr",
        gap: 12,
        padding: "0 24px",
        minHeight: 0,
        position: "relative",
        zIndex: 1,
      }}>

        {/* TODAY — the wide middle slot, between Up Next and the map */}
        <Panel style={{ gridColumn: 2, gridRow: 3, display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0, minWidth: 0, padding: "14px 16px 10px" }}>
          <PanelHeader label="Today" right={
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              {actions.length > 6 && (
                <span title={`${actions.length} rows are tagged for Today; the board caps at six`} style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>
                  6/{actions.length}
                </span>
              )}
              {actions.length > 0 && (
                <button
                  onClick={clearToday}
                  aria-label="Clear finished items off the board"
                  title="Finished items leave the board. Nothing is pulled in — Today only shows what's tagged in Notion"
                  style={{
                    background: "none", cursor: "pointer", border: "1px solid #3a3a3a",
                    fontFamily: "'JetBrains Mono', monospace", fontSize: 9,
                    letterSpacing: "0.12em", textTransform: "uppercase",
                    color: "#9a9a9a", padding: "3px 8px", borderRadius: 3,
                    transition: "color 0.15s, border-color 0.15s",
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "#e8e8e8"; e.currentTarget.style.borderColor = "#7a7a7a"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = "#9a9a9a"; e.currentTarget.style.borderColor = "#3a3a3a"; }}
                >Clear</button>
              )}
              <Tag>COWORK</Tag>
            </div>
          } />
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("x-today")) return; // reorders are handled per-card
              e.preventDefault(); e.dataTransfer.dropEffect = "move";
              if (!todayDrag) setTodayDrag(true);
            }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setTodayDrag(false); }}
            onDrop={(e) => {
              if (e.dataTransfer.types.includes("x-today")) return;
              e.preventDefault();
              setTodayDrag(false);
              const id = e.dataTransfer.getData("text/plain");
              if (id) moveTaskToToday(id);
            }}
            style={{
              flex: 1, overflowY: "auto", scrollbarWidth: "none", minHeight: 0, borderRadius: 2, outlineOffset: -2,
              outline: todayDrag ? "1px dashed #8a8a8a" : "1px dashed transparent",
              background: todayDrag ? "rgba(255,255,255,0.025)" : "transparent",
              transition: "background 0.15s, outline-color 0.15s",
            }}
          >
            {loading ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="skeleton" style={{ height: 84, background: "rgba(255,255,255,0.02)", border: "1px solid #2a2a2a", borderRadius: 5 }} />
                ))}
              </div>
            ) : actions.length === 0 ? (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "18px 0" }}>
                <p style={{ color: "#808080", fontSize: 12, textAlign: "center", lineHeight: 1.6 }}>
                  No action items yet.<br />
                  <span style={{ color: "#5f5f5f" }}>Your Cowork routine drops three here each morning.</span>
                </p>
              </div>
            ) : (
              // the cards split the whole panel between them, whatever the
              // count. Six-column base so one, two, or three per row divides
              // evenly (todaySpan hands out the widths; five goes three up,
              // two down). minHeight 100% leaves the spare height for the
              // default align-content stretch to share among the rows, and
              // rows still grow past the even split when a long title needs
              // it, with the panel scrolling if all of them outgrow it.
              <div style={{
                display: "grid", gridTemplateColumns: "repeat(6, 1fr)",
                gridAutoRows: "minmax(84px, auto)", minHeight: "100%",
                gap: 8, alignItems: "stretch",
              }}>
                {todayShown.map((a, i) => (
                  <ActionCard key={a.id} action={a} index={i} span={todaySpan(todayShown.length, i)} compact={todayShown.length > 2} onOpen={() => setOpenActionId(a.id)} onToggleDone={(d) => toggleActionDone(a.id, d)} onReorder={reorderActions} />
                ))}
              </div>
            )}
          </div>
        </Panel>

        {/* Top row runs its OWN grid, decoupled from the bottom tracks — so
            Today's wide middle track below can't squeeze Projects. Blake's
            narrow column in the middle is carved out of both neighbors. */}
        <div style={{ gridColumn: "1 / span 3", gridRow: 1, display: "grid", gridTemplateColumns: "1fr 0.42fr 1fr", gap: 12, minHeight: 0, minWidth: 0 }}>
          {/* High Priority + Short Term, left half */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0, minWidth: 0 }}>
            {/* HIGH PRIORITY — same darkness as the other panels, framed in a
                black/white hazard-tape border so it still reads as the focal point */}
            <div
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (priorityDrag !== "high") setPriorityDrag("high"); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setPriorityDrag(null); }}
              onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); setPriorityDrag(null); if (id) dropToPriority(id, true); }}
              className="hp-box"
              style={{
                flexShrink: 0, maxHeight: "42%", display: "flex", flexDirection: "column", overflow: "hidden",
                // a light-grey box (with dark text) — its lift off the near-black panels is what makes it pop
                background: "rgba(255,255,255,0.62)", backdropFilter: "blur(7px)", WebkitBackdropFilter: "blur(7px)",
                border: priorityDrag === "high" ? "1px solid #ffffff" : "1px solid #9a9a9a",
                borderRadius: 6, padding: "13px 15px 11px",
                transition: "background 0.2s, border-color 0.2s",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontFamily: "'JetBrains Mono', monospace", fontSize: 10, fontWeight: 400, letterSpacing: "0.16em", textTransform: "uppercase" as const, color: "#f0f0f0", display: "flex", alignItems: "center", gap: 7 }}>
                  <span aria-hidden style={{ fontSize: 9 }}>▲</span> High Priority
                </h2>
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>{shortHigh.length}</span>
              </div>
              <div
                onClick={(e) => { if (e.target === e.currentTarget) highAddRef.current?.open(); }}
                style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", minHeight: 0, cursor: "pointer" }}
              >
                {loading ? null : shortHigh.length === 0 ? (
                  <div style={{ borderLeft: "1px dashed #4a4a4a", padding: "2px 0 2px 10px" }}>
                    <p style={{ margin: 0, color: "#808080", fontSize: 11, fontStyle: "italic" }}>Drag tasks here, or use + to add</p>
                  </div>
                ) : <TaskList tasks={shortHigh} onComplete={completeTask} onEdit={editTask} onOpen={handleOpenProject} onHover={(id, rect) => setHover({ id, rect })} onLeave={() => setHover(null)} listKey="short" onReorder={reorderTask} onToCalendar={sendTaskToCalendar} />}
              </div>
              <AddTaskInput ref={highAddRef} onAdd={(title) => addTask(title, "Short Term", true)} placeholder="New priority task..." />
            </div>

            {/* SHORT TERM — everything not prioritized */}
            <Panel style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0 }}>
              <PanelHeader label="Short Term" right={
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>
                  {shortNormal.length}
                </span>
              } />
              <div
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (priorityDrag !== "normal") setPriorityDrag("normal"); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setPriorityDrag(null); }}
                onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); setPriorityDrag(null); if (id) dropToPriority(id, false); }}
                onClick={(e) => { if (e.target === e.currentTarget) shortAddRef.current?.open(); }}
                style={{
                  flex: 1, overflowY: "auto", scrollbarWidth: "none", borderRadius: 2, outlineOffset: -2, cursor: "pointer",
                  outline: priorityDrag === "normal" ? "1px dashed #8a8a8a" : "1px dashed transparent",
                  background: priorityDrag === "normal" ? "rgba(255,255,255,0.025)" : "transparent",
                  transition: "background 0.15s, outline-color 0.15s",
                }}
              >
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="skeleton" style={{ borderLeft: "1px solid #2a2a2a", paddingLeft: 10, marginBottom: 8 }}>
                      <div style={{ height: 9, background: "#1e1e1e", borderRadius: 2, width: `${75 - i * 8}%` }} />
                    </div>
                  ))
                ) : <TaskList tasks={shortNormal} onComplete={completeTask} onEdit={editTask} onOpen={handleOpenProject} onHover={(id, rect) => setHover({ id, rect })} onLeave={() => setHover(null)} listKey="short" onReorder={reorderTask} onToCalendar={sendTaskToCalendar} />}
              </div>
              <AddTaskInput ref={shortAddRef} onAdd={(title) => addTask(title, "Short Term")} />
            </Panel>
          </div>

          {/* Blake's list, the narrow middle column */}
          <BlakePanel items={blakeItems} loading={loading} fileCount={blakeFileCount} sending={blakeSending} onToggle={toggleBlake} onOpen={openBlakeReply} onOpenAsk={() => setBlakeAskOpen(true)} onClearDone={clearBlakeDone} onDropFiles={sendFilesToBlake} onOpenShelf={() => setBlakeShelfOpen(true)} />

          {/* Projects, right half — full width again */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0, minWidth: 0 }}>
            <Panel style={{ flex: 1.6, display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0 }}>
              <PanelHeader label="Projects" right={
                <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080" }}>
                  {longTerm.length}
                </span>
              } />
              <div
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== "Long Term") setDragOver("Long Term"); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null); }}
                onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); setDragOver(null); if (id) moveTask(id, "Long Term"); }}
                onClick={(e) => { if (e.target === e.currentTarget) longAddRef.current?.open(); }}
                style={{
                  flex: 1, overflowY: "auto", scrollbarWidth: "none", borderRadius: 2, outlineOffset: -2, cursor: "pointer",
                  outline: dragOver === "Long Term" ? "1px dashed #8a8a8a" : "1px dashed transparent",
                  background: dragOver === "Long Term" ? "rgba(255,255,255,0.025)" : "transparent",
                  transition: "background 0.15s, outline-color 0.15s",
                }}
              >
                {loading ? (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(158px, 1fr))", gap: 10 }}>
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="skeleton" style={{ height: 88, background: "rgba(255,255,255,0.02)", border: "1px solid #2a2a2a", borderRadius: 4 }} />
                    ))}
                  </div>
                ) : (
                  <ProjectGrid
                    projects={longTerm}
                    onOpen={handleOpenProject}
                    onHover={(id, rect) => setHover({ id, rect })}
                    onLeave={() => setHover(null)}
                    onMerge={mergeInto}
                    onAddNew={() => longAddRef.current?.open()}
                  />
                )}
              </div>
              <AddTaskInput ref={longAddRef} onAdd={addProject} placeholder="New project..." />
            </Panel>

          </div>

        </div>

        {/* the panhandle: the goals bar in its own strip, spanning the map
            column and Today — the map block hangs flush beneath its left end */}
        <GoalsBanner goals={goals} onOpen={openMap} panelStyle={BANNER_PANHANDLE_STYLE} seamInsetRight="calc((100% - 12px) / 3)" />
        <MiniMap goals={goals} projects={longTerm} actions={actions} onExpand={openMap} panelStyle={MAP_BLOCK_STYLE} />

        {/* Right column - Gmail + Spotify (full height, all rows) */}
        <div style={{ gridColumn: 4, gridRow: "1 / span 3", display: "flex", flexDirection: "column", gap: 12, minHeight: 0, minWidth: 0 }}>
          <Panel style={{ flex: 2, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <PanelHeader label="Triad Email" right={<Tag>GMAIL</Tag>} />
            {!gmailConnected ? (
              <ConnectButton href="/api/gmail/login" label="CONNECT GMAIL" />
            ) : emails.length === 0 ? (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <p style={{ color: "#808080", fontSize: 12 }}>No emails</p>
              </div>
            ) : (
              <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}>
                {emails.map((email) => (
                  <EmailRow key={email.id} email={email} onArchive={archiveEmail} onOpen={(e) => setOpenEmail({ source: "gmail", email: e })} onMakeTask={(e) => makeTaskFromEmail(e, "gmail")} />
                ))}
              </div>
            )}
          </Panel>

          <Panel style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0 }}>
            <PanelHeader label="Spotify" right={
              nowPlaying.connected ? (
                <button onClick={() => { setShowPlaylists(!showPlaylists); if (!showPlaylists) fetchPlaylists(); }}
                  style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}>
                  <Tag>PLAYLISTS</Tag>
                </button>
              ) : null
            } />
            {!nowPlaying.connected ? (
              <ConnectButton href="/api/spotify/login" label="CONNECT SPOTIFY" />
            ) : showPlaylists ? (
              <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}>
                {playlists.map(p => (
                  <button key={p.id} onClick={() => playPlaylist(p.uri)} style={{
                    display: "block", width: "100%", background: "none", border: "none",
                    borderBottom: "1px solid #1e1e1e", padding: "8px 0", cursor: "pointer", textAlign: "left",
                  }}
                    onMouseEnter={e => (e.currentTarget.style.borderBottomColor = "#555")}
                    onMouseLeave={e => (e.currentTarget.style.borderBottomColor = "#1e1e1e")}
                  >
                    <span style={{ fontSize: 13, color: "#909090" }}>{p.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
                <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                  {nowPlaying.albumArt && (
                    <img src={nowPlaying.albumArt} alt={nowPlaying.track ? `Album art — ${nowPlaying.track}` : ""} style={{ width: 44, height: 44, objectFit: "cover", border: "1px solid #2a2a2a", flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <p style={{ margin: 0, fontSize: 13, color: "#e0e0e0", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {nowPlaying.track || <span style={{ color: "#808080" }}>Not playing</span>}
                    </p>
                    {nowPlaying.artist && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#9a9a9a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{nowPlaying.artist}</p>}
                  </div>
                </div>
                {nowPlaying.playing && (
                  <div role="progressbar" aria-label="Track progress" aria-valuenow={Math.round(progressPct)} aria-valuemin={0} aria-valuemax={100}
                    style={{ height: 3, background: "#2e2e2e", borderRadius: 2, margin: "8px 0" }}>
                    <div style={{ height: "100%", width: `${progressPct}%`, background: "#9a9a9a", transition: "width 1s linear", borderRadius: 2 }} />
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "center", gap: 16 }}>
                  {[
                    { action: "previous", label: "⏮", aria: "Previous track" },
                    { action: nowPlaying.playing ? "pause" : "play", label: nowPlaying.playing ? "⏸" : "▶", aria: nowPlaying.playing ? "Pause" : "Play" },
                    { action: "next", label: "⏭", aria: "Next track" },
                  ].map(btn => (
                    <button key={btn.action} aria-label={btn.aria} onClick={() => spotifyAction(btn.action)} style={{
                      background: "none", border: "none", cursor: "pointer",
                      color: "#9a9a9a", fontSize: 14, padding: "4px 8px", transition: "color 0.15s",
                    }}
                      onMouseEnter={e => (e.currentTarget.style.color = "#ddd")}
                      onMouseLeave={e => (e.currentTarget.style.color = "#9a9a9a")}
                    ><span aria-hidden>{btn.label}</span></button>
                  ))}
                </div>
                {/* Volume slider */}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                  <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#808080" }}>VOL</span>
                  <input
                    type="range" min={0} max={100} value={volume}
                    aria-label="Volume"
                    onChange={e => setSpotifyVolume(Number(e.target.value))}
                    style={{ flex: 1, accentColor: "#9a9a9a", cursor: "pointer", height: 4 }}
                  />
                  <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#808080", width: 24, textAlign: "right" }}>{volume}</span>
                </div>
              </div>
            )}
          </Panel>
        </div>

        {/* Schedule — bottom-left, rising through the strip row since the arm
            no longer reaches over it */}
        <Panel style={{ gridColumn: 1, gridRow: "2 / span 2", display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0, minWidth: 0 }}>
              <PanelHeader label="Up Next" right={<Tag>SCHEDULE</Tag>} />
              <div
                onClick={(e) => { if (e.target === e.currentTarget) scheduleAddRef.current?.open(); }}
                style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", cursor: "pointer" }}
              >
                {events.length === 0 ? (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", paddingTop: 20 }}>
                    <p style={{ color: "#808080", fontSize: 12 }}>Nothing scheduled</p>
                  </div>
                ) : (
                  // grid stretches the events across the panel's full width; each
                  // event still reads top-to-bottom (title, date, time, type)
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))", gap: "14px 18px", paddingBottom: 2 }}>
                    {events.map((event) => (
                      <div key={event.id} className="reveal-row" style={{ borderLeft: "1px solid #2a2a2a", paddingLeft: 10, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6, minWidth: 0 }}>
                        <div
                          role="button" tabIndex={0}
                          onClick={() => { if (!event.id.startsWith("temp-")) setEditingEvent(event); }}
                          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !event.id.startsWith("temp-")) { e.preventDefault(); setEditingEvent(event); } }}
                          title="Click to edit"
                          style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, cursor: "pointer", flex: 1 }}
                        >
                          <p style={{ margin: 0, fontSize: 13, color: "#b0b0b0", lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{event.title}</p>
                          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080", letterSpacing: "0.05em" }}>{event.displayDate}</span>
                          {event.displayTime && <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: "#808080", letterSpacing: "0.05em" }}>{event.displayTime}</span>}
                          {event.type && <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, color: "#808080", letterSpacing: "0.12em" }}>{event.type.toUpperCase()}</span>}
                        </div>
                        <button className="row-action" aria-label="Delete appointment" onClick={() => deleteEvent(event.id)} style={{
                          background: "none", border: "none", cursor: "pointer", color: "#808080",
                          fontSize: 12, lineHeight: 1, padding: "0 2px", flexShrink: 0, transition: "color 0.15s, opacity 0.15s",
                        }}
                          onMouseEnter={e => (e.currentTarget.style.color = "#c06464")}
                          onMouseLeave={e => (e.currentTarget.style.color = "#808080")}
                        >✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <AddEventInput ref={scheduleAddRef} onAdd={addEvent} />
            </Panel>
      </main>

      <footer style={{
        padding: "12px 24px 16px",
        borderTop: "1px solid #1e1e1e",
        marginTop: 12,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 24,
        minHeight: 60,
        position: "relative",
        zIndex: 1,
      }}>
        {/* Left side - Aphorismo (no box — floats on the footer) */}
        <div style={{
          flex: 1, display: "flex", alignItems: "center", gap: 12, minWidth: 0,
        }}>
          {aphorismo ? (
            <>
              <button
                onClick={rerollAphorismo}
                disabled={aphorismoLoading}
                aria-label="New aphorism"
                style={{
                  background: "none", border: "1px solid #444", cursor: "pointer",
                  color: "#9a9a9a", fontSize: 11, padding: "4px 8px",
                  fontFamily: "'JetBrains Mono', monospace",
                  transition: "all 0.15s", flexShrink: 0,
                  opacity: aphorismoLoading ? 0.5 : 1,
                }}
                onMouseEnter={e => !aphorismoLoading && (e.currentTarget.style.borderColor = "#999", e.currentTarget.style.color = "#aaa")}
                onMouseLeave={e => !aphorismoLoading && (e.currentTarget.style.borderColor = "#444", e.currentTarget.style.color = "#9a9a9a")}
              >⟳</button>
              <button
                onClick={() => { setAphAdding(a => !a); setAphDraft(""); }}
                aria-label={aphAdding ? "Cancel adding a quote" : "Add a quote"}
                aria-expanded={aphAdding}
                style={{
                  background: "none", border: "1px solid #444", cursor: "pointer",
                  color: "#9a9a9a", fontSize: 11, padding: "4px 8px",
                  fontFamily: "'JetBrains Mono', monospace",
                  transition: "all 0.15s", flexShrink: 0,
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = "#999"; e.currentTarget.style.color = "#aaa"; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = "#444"; e.currentTarget.style.color = "#9a9a9a"; }}
              >{aphAdding ? "✕" : "+"}</button>
              <Tag>APHORISMO</Tag>
              <span style={{ color: "#222" }}>|</span>
              {aphAdding ? (
                <input
                  autoFocus
                  value={aphDraft}
                  onChange={(e) => setAphDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && aphDraft.trim()) { addAphorism(aphDraft); setAphAdding(false); setAphDraft(""); }
                    if (e.key === "Escape") { setAphAdding(false); setAphDraft(""); }
                  }}
                  placeholder="New quote… (Enter saves, Esc cancels)"
                  aria-label="New aphorism text"
                  style={{
                    flex: 1, minWidth: 0, background: "rgba(255,255,255,0.03)",
                    border: "1px solid #333", color: "#bbb", fontSize: 12, fontStyle: "italic",
                    padding: "5px 9px", borderRadius: 3, outline: "none",
                  }}
                />
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: "#9a9a9a", fontStyle: "italic", minWidth: 0 }}>
                  {aphorismo}
                </p>
              )}
            </>
          ) : (
            <div style={{ height: 8, width: 200, background: "#1e1e1e", borderRadius: 2 }} />
          )}
        </div>

        {/* Right side - Daily Word (no box — floats on the footer) */}
        <div style={{
          flex: 1, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 12, minWidth: 0,
        }}>
          {verse && allVerses.length > 0 ? (
            <>
              <button
                onClick={() => setVerseIndex((i) => (i - 1 + allVerses.length) % allVerses.length)}
                aria-label="Previous verse"
                style={{
                  background: "none", border: "none", cursor: "pointer",
                  color: "#808080", fontSize: 12, padding: "4px 8px",
                  fontFamily: "'JetBrains Mono', monospace",
                  transition: "color 0.15s", flexShrink: 0,
                }}
                onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
                onMouseLeave={e => (e.currentTarget.style.color = "#808080")}
              >←</button>
              <div style={{ textAlign: "right", minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 13, color: "#9a9a9a", fontStyle: "italic" }}>
                  {allVerses[verseIndex]?.text || verse.text}
                </p>
                <span style={{
                  fontFamily: "'Barlow Condensed', sans-serif",
                  fontSize: 12, fontWeight: 500,
                  color: "#9a9a9a", letterSpacing: "0.06em",
                  whiteSpace: "nowrap",
                  display: "block",
                  marginTop: 4,
                }}>{allVerses[verseIndex]?.ref || verse.ref}</span>
              </div>
              <span style={{ color: "#222" }}>|</span>
              <Tag>DAILY WORD</Tag>
              <button
                onClick={() => setVerseIndex((i) => (i + 1) % allVerses.length)}
                aria-label="Next verse"
                style={{
                  background: "none", border: "none", cursor: "pointer",
                  color: "#808080", fontSize: 12, padding: "4px 8px",
                  fontFamily: "'JetBrains Mono', monospace",
                  transition: "color 0.15s", flexShrink: 0,
                }}
                onMouseEnter={e => (e.currentTarget.style.color = "#aaa")}
                onMouseLeave={e => (e.currentTarget.style.color = "#808080")}
              >→</button>
            </>
          ) : (
            <div style={{ height: 8, width: 200, background: "#1e1e1e", borderRadius: 2 }} />
          )}
        </div>
      </footer>

      {hoverProject && createPortal(<HoverPopover project={hoverProject} rect={hover!.rect} />, document.body)}

      {progressOpen && (
        <GoalsMapModal
          goals={goals}
          projects={longTerm}
          actions={actions}
          brief={brief}
          onClose={closeMap}
          onSetPercent={setGoalPercent}
          onOpenProject={mapOpenProject}
          onOpenAction={mapOpenAction}
        />
      )}

      {openProject && (
        <ProjectModal
          project={openProject}
          list={shortTerm.some(p => p.id === openProject.id) ? "Short Term" : longTerm.some(p => p.id === openProject.id) ? "Long Term" : null}
          onClose={() => setOpenProjectId(null)}
          onAddItem={addChecklistItem}
          onDeleteItem={deleteChecklistItem}
          onToggleItem={toggleChecklistItem}
          onEditItem={editChecklistItem}
          onEditTitle={editTask}
          onArchive={(id) => { completeTask(id); setOpenProjectId(null); }}
          onMove={moveTask}
          onReorderItems={reorderChecklistItems}
          onExtractItem={extractChecklistItem}
          onSaveNotes={saveProjectNotes}
          onSaveLinks={saveProjectLinks}
        />
      )}

      {openAction && (
        <ActionPlanModal
          action={openAction}
          onClose={() => setOpenActionId(null)}
          onComplete={() => toggleActionDone(openAction.id, !openAction.done)}
          onSaveScratch={saveActionScratch}
        />
      )}

      {openClient && (
        <ClientNoteModal
          client={openClient}
          onClose={() => setOpenClientId(null)}
          onSaveNotes={saveClientNotes}
          onEditTitle={editTask}
        />
      )}

      {editingEvent && (
        <EventEditModal
          event={editingEvent}
          onClose={() => setEditingEvent(null)}
          onSave={updateEvent}
          onDelete={deleteEvent}
        />
      )}

      {openEmail && (
        <EmailReader source={openEmail.source} email={openEmail.email} onClose={() => setOpenEmail(null)} />
      )}

      {blakeReply && (
        <BlakeReplyModal
          item={blakeItems.find(i => i.id === blakeReply.id) || blakeReply}
          onClose={() => setBlakeReply(null)}
          onReply={replyToBlake}
          onAttachAsk={attachToBlakeAsk}
          onToggle={async (id, done) => { await toggleBlake(id, done); setBlakeReply(null); }}
          onNotice={toast}
        />
      )}

      {blakeShelfOpen && (
        <BlakeShelfModal onClose={() => setBlakeShelfOpen(false)} onNotice={toast} onRemoved={() => setBlakeFileCount(c => Math.max(0, c - 1))} />
      )}

      {blakeAskOpen && (
        <BlakeAskModal onClose={() => setBlakeAskOpen(false)} onSend={askBlake} />
      )}

      <AskClaude digestRef={askDigestRef} />

      {/* theme tint: one color-blend layer re-hues the whole monochrome board.
          Portaled last into body so it also covers every portaled modal/toast. */}
      {theme.tint && typeof document !== "undefined" && createPortal(
        <div aria-hidden style={{
          position: "fixed", inset: 0, background: theme.tint,
          mixBlendMode: "color", opacity: theme.tintOpacity ?? 0.5,
          pointerEvents: "none", zIndex: 99998,
        }} />,
        document.body
      )}
      {/* PAPER: cheap light mode — invert the page, re-invert real imagery */}
      {theme.invert && (
        <style dangerouslySetInnerHTML={{ __html: `
          html { filter: invert(1) hue-rotate(180deg); background: #f2f0ec; }
          img, video, iframe { filter: invert(1) hue-rotate(180deg); }
        ` }} />
      )}

      {/* transient status toasts — sync failures and merge undo */}
      {toasts.length > 0 && (
        <div aria-live="polite" style={{ position: "fixed", left: "50%", bottom: 20, transform: "translateX(-50%)", zIndex: 9800, display: "flex", flexDirection: "column", gap: 8, alignItems: "center", pointerEvents: "none" }}>
          {toasts.map(t => (
            <div key={t.id} role="status" style={{
              pointerEvents: "auto", display: "flex", alignItems: "center", gap: 12,
              background: "rgba(14,16,20,0.96)", backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
              border: "1px solid #3a3a3a", borderRadius: 4, padding: "8px 14px",
              boxShadow: "0 8px 28px rgba(0,0,0,0.6)", animation: "toastIn 0.18s ease-out",
              fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: "0.04em", color: "#cfcfcf",
            }}>
              <span>{t.msg}</span>
              {t.undo && (
                <button onClick={() => { t.undo!(); setToasts(prev => prev.filter(x => x.id !== t.id)); }} style={{
                  background: "none", border: "1px solid #505050", color: "#e8e8e8", cursor: "pointer",
                  fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: "0.1em",
                  padding: "3px 8px", borderRadius: 3, textTransform: "uppercase",
                }}>{t.actionLabel || "Undo"}</button>
              )}
            </div>
          ))}
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        @import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@300;400;500;600&family=JetBrains+Mono:wght@300;400&family=DM+Sans:wght@300;400;500&family=Courier+Prime:ital,wght@0,400;0,700;1,400;1,700&display=swap');
        /* everything in Courier Prime — beats inline font-family declarations */
        * { font-family: 'Courier Prime', 'Courier New', monospace !important; }
        @keyframes scan { 0% { transform: translateY(-2px); } 100% { transform: translateY(100vh); } }
        @keyframes skpulse { 0%,100% { opacity: 0.5 } 50% { opacity: 0.85 } }
        @keyframes toastIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        @keyframes modalIn { from { opacity: 0; transform: translateY(8px) scale(0.985); } to { opacity: 1; transform: none; } }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        /* the big-goals banner: hatch texture drifts through the fill (17px =
           one -45deg stripe period), the leading-edge dot breathes */
        @keyframes barDrift { from { background-position: 0 0; } to { background-position: 17px 0; } }
        @keyframes edgePulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
        * { box-sizing: border-box; }
        body { margin: 0; overflow: hidden; }
        ::-webkit-scrollbar { width: 3px; height: 3px; }
        ::-webkit-scrollbar-thumb { background: #3a3a3a; border-radius: 3px; }
        /* visible keyboard focus everywhere (!important beats inline outline:none on inputs) */
        :focus-visible { outline: 2px solid #cfcfcf !important; outline-offset: 2px; }
        /* keep the ring from being clipped by panel overflow */
        .reveal-row:focus-within, .reveal-row .row-action:focus-visible { outline-offset: -2px; }
        /* row action buttons: hidden until the row is hovered / keyboard-focused */
        .reveal-row .row-action { opacity: 0; transition: opacity 0.15s; }
        .reveal-row:hover .row-action,
        .reveal-row:focus-within .row-action { opacity: 1; }
        @media (hover: none) { .reveal-row .row-action { opacity: 1; } }
        .skeleton { animation: skpulse 1.4s ease-in-out infinite; }
        /* High Priority is a light box, so its text goes dark (overrides the inline
           light colors the shared rows use elsewhere) */
        .hp-box h2, .hp-box p { color: #141414 !important; }
        .hp-box > div:first-child > span { color: #3a3a3a !important; }
        .hp-box .reveal-row { border-left-color: #707070 !important; }
        .hp-box .reveal-row p:hover { background-color: rgba(0,0,0,0.06) !important; }
        /* project notes editor — two block types only: heading and bullet */
        .notes-edit { word-break: break-word; }
        .notes-edit .nb-p { margin: 0 0 0.55em; min-height: 1.8em; }
        .notes-edit .nb-h { font-size: 1.55em; font-weight: 600; color: #f0ede8; line-height: 1.3; margin: 1.15em 0 0.4em; letter-spacing: -0.01em; }
        .notes-edit .nb-h:first-child { margin-top: 0; }
        .notes-edit .nb-li { position: relative; padding-left: 1.55em; margin: 0 0 0.3em; min-height: 1.8em; }
        .notes-edit .nb-li::before { content: "\\25CF"; position: absolute; left: 0.42em; top: 0; font-size: 0.55em; line-height: 3.2; color: #8f8a80; }
        .notes-edit[data-empty="1"] .nb-p:first-child::before {
          content: "Write\\2026"; color: #55514b; pointer-events: none; position: absolute;
        }
        .notes-edit[data-empty="1"] .nb-p:first-child { position: relative; }
        @media (prefers-reduced-motion: reduce) {
          .scan { animation: none !important; }
          .skeleton { animation: none !important; }
          * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
        }
      ` }} />
    </div>
  );
}

const ACCESS_CODE = "2904";

// Simple client-side access gate. Note: this only keeps casual visitors out —
// the code ships in the page bundle, so it isn't real security.
function Lock({ onUnlock }: { onUnlock: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const submit = () => {
    if (value.trim() === ACCESS_CODE) {
      // localStorage is per-browser and persists across tab closes, so this
      // device stays unlocked while a different browser/device must enter the code
      try { localStorage.setItem("knox_unlocked", "1"); } catch {}
      onUnlock();
    } else {
      setError(true);
      setValue("");
    }
  };

  return (
    <div style={{
      background: "#0a0a0a",
      minHeight: "100vh",
      width: "100vw",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: 22,
      fontFamily: "'DM Sans', sans-serif",
      backgroundImage: "linear-gradient(rgba(255,255,255,0.012) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.012) 1px, transparent 1px)",
      backgroundSize: "48px 48px",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#999", boxShadow: "0 0 8px #999" }} />
        <span style={{
          fontFamily: "'JetBrains Mono', monospace", fontSize: 11,
          letterSpacing: "0.18em", color: "#e8e8e8", textTransform: "uppercase",
        }}>KNOX // COMMAND CENTER</span>
      </div>

      <span role={error ? "alert" : undefined} aria-live="assertive" style={{
        fontFamily: "'JetBrains Mono', monospace", fontSize: 10,
        letterSpacing: "0.2em", textTransform: "uppercase",
        color: error ? "#c06464" : "#808080",
        transition: "color 0.2s",
      }}>{error ? "ACCESS DENIED" : "ENTER ACCESS CODE"}</span>

      <input
        ref={inputRef}
        type="password"
        inputMode="numeric"
        aria-label="Access code"
        value={value}
        onChange={e => { setValue(e.target.value); if (error) setError(false); }}
        onKeyDown={e => { if (e.key === "Enter") submit(); }}
        style={{
          background: "rgba(20,20,20,0.6)",
          border: `1px solid ${error ? "#7a3a3a" : "#2a2a2a"}`,
          color: "#ddd", fontSize: 22, letterSpacing: "0.5em",
          textAlign: "center", padding: "12px 16px", width: 200,
          fontFamily: "'JetBrains Mono', monospace", outline: "none",
          borderRadius: 2, transition: "border-color 0.2s",
        }}
      />

      <button onClick={submit} style={{
        background: "#1e1e1e", border: "1px solid #444", color: "#aaa",
        fontFamily: "'JetBrains Mono', monospace", fontSize: 10, letterSpacing: "0.2em",
        padding: "8px 22px", cursor: "pointer", textTransform: "uppercase", borderRadius: 2,
        transition: "border-color 0.2s, color 0.2s",
      }}
        onMouseEnter={e => { e.currentTarget.style.borderColor = "#888"; e.currentTarget.style.color = "#fff"; }}
        onMouseLeave={e => { e.currentTarget.style.borderColor = "#444"; e.currentTarget.style.color = "#aaa"; }}
      >UNLOCK</button>
    </div>
  );
}

export default function Page() {
  const [unlocked, setUnlocked] = useState(false);
  const [ready, setReady] = useState(false);

  // read the saved unlock state once, client-side, before deciding what to show
  useEffect(() => {
    try { setUnlocked(localStorage.getItem("knox_unlocked") === "1"); } catch {}
    setReady(true);
  }, []);

  if (!ready) return null;                       // avoid a flash of the lock on reload
  if (!unlocked) return <Lock onUnlock={() => setUnlocked(true)} />;
  return <Dashboard />;
}