"use client";

import { memo, useEffect, useState } from "react";

// The time turns over once a minute, inside these two small components, so
// nothing else on the board redraws to keep it.
function useNow() {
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

export const DeckClock = memo(function DeckClock() {
  const now = useNow();
  const h = now.getHours() % 12 || 12; // 12-hour clock, no leading zero on the hour
  const m = String(now.getMinutes()).padStart(2, "0");
  // a time is only exact with its zone beside it ("CST")
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(now).find(p => p.type === "timeZoneName")?.value || "";
  return (
    <div className="cc-clock">
      <time dateTime={`${String(now.getHours()).padStart(2, "0")}:${m}`}>{h}<span className="c">:</span>{m}</time>
      <span className="zone">{now.getHours() < 12 ? "AM" : "PM"} {zone}</span>
    </div>
  );
});

export const DeckDate = memo(function DeckDate() {
  const now = useNow();
  return (
    <span className="cc-date">
      {now.toLocaleDateString("en-US", { weekday: "long" })}, {now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
    </span>
  );
});

// The day as a rule: a tick an hour and a taller one every six, what has
// passed filled in, and now.
const DIAL_HOURS: [number, string][] = [[360, "6am"], [720, "noon"], [1080, "6pm"]];

export const DayRule = memo(function DayRule() {
  const now = useNow();
  const mins = now.getHours() * 60 + now.getMinutes();
  const at = (m: number) => `${(Math.max(0, Math.min(1440, m)) / 1440) * 100}%`;
  return (
    <div
      className="cc-day"
      role="img"
      aria-label={`The day, midnight to midnight: ${Math.round((mins / 1440) * 100)}% gone`}
      title="The day, midnight to midnight"
    >
      <div className="scale">
        <i className="past" style={{ transform: `scaleX(${mins / 1440})` }} />
        <svg className="ticks" viewBox="0 0 24 1" preserveAspectRatio="none" aria-hidden focusable="false">
          {Array.from({ length: 25 }, (_, h) => <line key={h} x1={h} x2={h} y1={h % 6 === 0 ? 0 : 0.5} y2={1} />)}
        </svg>
        {DIAL_HOURS.map(([m, t]) => <span key={t} className="h" style={{ left: at(m) }}>{t}</span>)}
        <i className="now" style={{ left: at(mins) }} />
      </div>
    </div>
  );
});
