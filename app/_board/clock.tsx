"use client";

// The time, and the focus timer that sits on it. Press the clock and it asks
// for 25 or 50 minutes. While the timer runs, the minutes left stand beside the
// time, and a press stops it.

import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useDismiss } from "./kit";
import { keyClick } from "./sound";

const MIN = 60_000;

// The time turns over once a minute, inside the few small components that show
// it, so nothing else on the board redraws to keep it.
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      const d = new Date();
      setNow(d);
      // wake just after the next minute begins
      timer = setTimeout(arm, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 25);
    };
    arm();
    // a sleeping tab or a closed lid: set the time again when the page is back
    const onShow = () => { if (!document.hidden) { clearTimeout(timer); arm(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onShow); };
  }, []);
  return now;
}

// ---- The focus timer ------------------------------------------------------------
// The end time is kept on this device, so a reload keeps it.

const FOCUS_KEY = "knox_focus";
const LENGTHS = [25, 50] as const;

function useFocus() {
  const [end, setEnd] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [, redraw] = useState(0);

  useEffect(() => {
    try {
      const saved = Number(JSON.parse(localStorage.getItem(FOCUS_KEY) || "null")?.end);
      if (saved > Date.now()) setEnd(saved);
      else localStorage.removeItem(FOCUS_KEY);
    } catch {}
  }, []);

  // wake when the minute shown changes, and at the end
  useEffect(() => {
    if (!end) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      const left = end - Date.now();
      if (left <= 0) {
        try { localStorage.removeItem(FOCUS_KEY); } catch {}
        keyClick();
        setEnd(null);
        setDone(true);
        return;
      }
      redraw((n) => n + 1);
      timer = setTimeout(arm, Math.min((left % MIN || MIN) + 25, left));
    };
    arm();
    const onShow = () => { if (!document.hidden) { clearTimeout(timer); arm(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [end]);

  // "Done" for a few seconds
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 4000);
    return () => clearTimeout(t);
  }, [done]);

  const start = (minutes: number) => {
    const at = Date.now() + minutes * MIN;
    try { localStorage.setItem(FOCUS_KEY, JSON.stringify({ end: at, minutes })); } catch {}
    setDone(false);
    setEnd(at);
  };
  const stop = () => {
    try { localStorage.removeItem(FOCUS_KEY); } catch {}
    setEnd(null);
  };
  const left = end ? Math.max(1, Math.ceil((end - Date.now()) / MIN)) : 0;
  return { left, done, start, stop };
}

// ---- The clock --------------------------------------------------------------------

export const DeckClock = memo(function DeckClock() {
  const now = useNow();
  const focus = useFocus();
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback(() => { setMenu(false); key.current?.focus(); }, []);
  useDismiss(menu, box, close);
  useEffect(() => { if (menu) items.current[0]?.focus(); }, [menu]);

  const press = () => {
    if (focus.left) focus.stop();
    else setMenu((m) => !m);
  };
  const onMenuKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = items.current.findIndex((b) => b === document.activeElement);
    items.current[(i + (e.key === "ArrowDown" ? 1 : -1) + LENGTHS.length) % LENGTHS.length]?.focus();
  };

  const h = now.getHours() % 12 || 12; // 12-hour clock, no leading zero on the hour
  const m = String(now.getMinutes()).padStart(2, "0");
  const title = focus.left ? `${focus.left} ${focus.left === 1 ? "minute" : "minutes"} of focus left. Click to stop` : "Start a focus timer";
  return (
    <div className="dk-clock" ref={box}>
      <button
        type="button" ref={key} className="dk-time" title={title} onClick={press}
        aria-haspopup={focus.left ? undefined : "menu"} aria-expanded={focus.left ? undefined : menu}
      >
        <time dateTime={`${String(now.getHours()).padStart(2, "0")}:${m}`}>{h}<span className="c">:</span>{m}</time>
        <span className="half">{now.getHours() < 12 ? "AM" : "PM"}</span>
        {(focus.left > 0 || focus.done) && <span className="run">{focus.left ? `${focus.left} min` : "Done"}</span>}
      </button>
      {menu && (
        <div className="dk-pop dk-menu" role="menu" aria-label="Focus for" data-tauri-drag-region="false" onKeyDown={onMenuKey}>
          {LENGTHS.map((n, i) => (
            <button key={n} type="button" role="menuitem" ref={(b) => { items.current[i] = b; }} onClick={() => { focus.start(n); close(); }}>
              {n} minutes
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
