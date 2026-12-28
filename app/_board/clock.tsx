"use client";

import { memo, useEffect, useState } from "react";

// The time turns over once a minute, inside these two small components and the
// calendar, so nothing else on the board redraws to keep it.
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
