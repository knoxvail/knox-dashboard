"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNow } from "./clock";
import { ExpandButton, Icon, htmlToText } from "./kit";

// The calendar: what is on, read from the links his calendars are shared by. It
// only reads. An event is changed on the phone, and the change shows here.

export type CalEvent = {
  id: string; cal: string; title: string; allDay: boolean;
  start: string; end: string; // timed: instants. All day: dates, the end being the day after its last
  place?: string; notes?: string; link?: string;
};
export type Cal = { id: string; name: string; state: "ok" | "off" | "down" };
export type CalState = "loading" | "in" | "out" | "down"; // the same four the mail has

// ---- Days and times ---------------------------------------------------------
// A day is kept as it is written ("2026-12-22"), which compares and sorts as it is.
const two = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const dateOf = (k: string) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));
const shift = (k: string, days: number) => { const d = dateOf(k); d.setDate(d.getDate() + days); return keyOf(d); };
const firstOf = (k: string, months = 0) => { const d = dateOf(k); return keyOf(new Date(d.getFullYear(), d.getMonth() + months, 1)); };

const longDay = (k: string) => dateOf(k).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const shortDay = (k: string) => dateOf(k).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const monthName = (k: string) => dateOf(k).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const dayName = (k: string, today: string) => (k === today ? "Today" : k === shift(today, 1) ? "Tomorrow" : longDay(k));
const clockOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");

const firstDay = (e: CalEvent) => (e.allDay ? e.start : keyOf(new Date(e.start)));
const lastDay = (e: CalEvent) => {
  if (e.allDay) return shift(e.end, -1);
  const a = keyOf(new Date(e.start)), b = keyOf(new Date(Date.parse(e.end) - 1));
  return b > a ? b : a;
};
// when it is, in words: "2:00 to 3:00 PM"
function whenOf(e: CalEvent) {
  const a = firstDay(e), b = lastDay(e);
  if (e.allDay) return a === b ? "All day" : `${shortDay(a)} to ${shortDay(b)}`;
  const s = clockOf(e.start), t = clockOf(e.end);
  if (e.start === e.end) return s;
  if (a !== b) return `${s} to ${t}, ${shortDay(keyOf(new Date(e.end)))}`;
  return s.slice(-2) === t.slice(-2) ? `${s.slice(0, -3)} to ${t}` : `${s} to ${t}`;
}
const byStart = (a: CalEvent, b: CalEvent) => {
  const at = (e: CalEvent) => (e.allDay ? dateOf(e.start).getTime() : Date.parse(e.start));
  return at(a) - at(b) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title);
};
// notes from Google come as a page, the rest as plain lines
const wordsOf = (s: string) => (/<(br|p|a|div|span|b|i|ul|ol|li)\b/i.test(s) ? htmlToText(s) : s);

// What goes with an event that is made into a task: its day, time and place.
export const eventNote = (e: CalEvent) =>
  [`# ${longDay(firstDay(e))}${e.allDay && firstDay(e) === lastDay(e) ? "" : `, ${whenOf(e)}`}`, e.place, e.notes && wordsOf(e.notes), e.link].filter(Boolean).join("\n").slice(0, 1980);

// ---- Reading it -------------------------------------------------------------
const YEARS = 5; // how far back and ahead the page turns
const WHY: Record<string, string> = {
  link: "That isn’t a calendar’s share link. Tap Share Link on your phone and copy it again.",
  off: "Nothing is shared at that link. Turn Public Calendar on, then copy it again.",
  down: "The calendar did not answer. Try again in a minute.",
  full: "Six calendars is the most. Take one off first.",
};

export function useCalendar() {
  const [state, setState] = useState<CalState>("loading");
  const [calendars, setCalendars] = useState<Cal[]>([]);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [known, setKnown] = useState({ from: "", to: "" }); // the days that have been read
  const span = useRef<{ from: string; to: string } | null>(null);
  const turn = useRef(0), opened = useRef(false);

  const read = useCallback(async () => {
    const mine = ++turn.current;
    const today = keyOf(new Date());
    const s = span.current ?? { from: firstOf(today, -2), to: firstOf(today, 5) };
    const { from, to } = span.current = { from: s.from, to: s.to > firstOf(today, 4) ? s.to : firstOf(today, 5) };
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch(`/api/calendar?${new URLSearchParams({ from, to, tz, ...(opened.current ? {} : { renew: "1" }) })}`);
      const data = await res.json();
      if (mine !== turn.current) return; // a newer read is on its way
      if (!res.ok || typeof data.connected !== "boolean") throw new Error("calendar");
      opened.current = true;
      // a calendar that did not answer this time keeps what it last had on screen
      const quiet = new Set((data.calendars as Cal[]).filter(c => c.state === "down").map(c => c.id));
      setCalendars(data.calendars);
      setEvents(cur => [...(data.events as CalEvent[]), ...cur.filter(e => quiet.has(e.cal))].sort(byStart));
      setKnown({ from, to });
      setState(data.connected ? "in" : "out");
    } catch {
      if (mine === turn.current) setState(cur => (cur === "loading" ? "down" : cur)); // what is on screen stays
    }
  }, []);

  // The page turned to a month that has not been read: read on from there.
  const want = useCallback((day: string) => {
    const s = span.current, lo = firstOf(day, -1), hi = firstOf(day, 2);
    if (!s || (lo >= s.from && hi <= s.to)) return;
    span.current = { from: lo < s.from ? firstOf(day, -6) : s.from, to: hi > s.to ? firstOf(day, 6) : s.to };
    read();
  }, [read]);

  const add = useCallback(async (link: string): Promise<string | null> => {
    try {
      const res = await fetch("/api/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link }) });
      if (!res.ok) { const { error } = await res.json().catch(() => ({ error: "" })); return WHY[error] || WHY.down; }
      await read();
      return null;
    } catch { return WHY.down; }
  }, [read]);

  const remove = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/calendar?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) return false;
      await read();
      return true;
    } catch { return false; }
  }, [read]);

  return useMemo(() => ({ state, calendars, events, known, read, want, add, remove }), [state, calendars, events, known, read, want, add, remove]);
}

// ---- The box ----------------------------------------------------------------
// What is still ahead, each under its day: all of today and tomorrow, and from
// there on enough to make four.
type Next = { e: CalEvent; day: string; on: boolean };
function ahead(events: CalEvent[], now: Date): Next[] {
  const today = keyOf(now), t = now.getTime();
  const left = events
    .filter(e => (e.allDay ? e.end > today : Date.parse(e.end) > t || Date.parse(e.start) >= t))
    .map(e => ({ e, day: firstDay(e) < today ? today : firstDay(e), on: !e.allDay && Date.parse(e.start) <= t }));
  const soon = left.filter(x => x.day <= shift(today, 1)).length;
  return left.slice(0, Math.max(4, soon));
}

function MakeTask({ e, onMakeTask }: { e: CalEvent; onMakeTask: (e: CalEvent) => void }) {
  return (
    <button
      type="button" className="row-action icon-btn"
      aria-label={`Make a task from "${e.title}"`} title="Put this in the queue as a task"
      onClick={() => onMakeTask(e)}
    ><Icon name="plus" size={12} /></button>
  );
}

function BoxRow({ x: { e, day, on }, onOpen, onMakeTask }: { x: Next; onOpen: (day: string) => void; onMakeTask: (e: CalEvent) => void }) {
  const time = clockOf(e.start), last = lastDay(e);
  const until = on ? `until ${clockOf(e.end)}${last > day ? `, ${shortDay(last)}` : ""}` : e.allDay && last > day ? `through ${shortDay(last)}` : "";
  const sub = [until, e.place?.split("\n")[0]].filter(Boolean).join(", ");
  return (
    <div className={on ? "reveal-row cal-row is-on" : "reveal-row cal-row"}>
      <button type="button" className="cal-open" onClick={() => onOpen(day)} title="Open this day">
        <span className="at">{on ? "Now" : e.allDay ? "All day" : <>{time.slice(0, -3)} <small>{time.slice(-2)}</small></>}</span>
        <span className="what"><span className="t">{e.title}</span>{sub && <span className="sub">{sub}</span>}</span>
      </button>
      <MakeTask e={e} onMakeTask={onMakeTask} />
    </div>
  );
}

// ---- The page: a month ------------------------------------------------------
const weeksOf = (day: string) => {
  const first = dateOf(firstOf(day)), next = firstOf(day, 1), weeks: string[][] = [];
  for (let k = shift(keyOf(first), -first.getDay()); k < next; k = shift(k, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => shift(k, i)));
  return weeks;
};
// Under a day long, an event stands on the day it starts. Longer, it runs across.
const runsTo = (e: CalEvent) => (e.allDay || Date.parse(e.end) - Date.parse(e.start) >= 86_400_000 ? lastDay(e) : firstDay(e));

// One week's events on its lines: what runs longest first, each on the first line
// that is free on all of its days. A day with more than fit says how many.
type Line = { e: CalEvent; a: number; b: number; line: number; bar: boolean; before: boolean; after: boolean };
function layWeek(week: string[], events: CalEvent[], lines: number) {
  const here = events
    .map(e => ({ e, first: firstDay(e), last: runsTo(e) }))
    .filter(x => x.first <= week[6] && x.last >= week[0])
    .map(x => ({ ...x, a: x.first < week[0] ? 0 : week.indexOf(x.first), b: x.last > week[6] ? 6 : week.indexOf(x.last) }))
    .sort((p, q) => p.a - q.a || (q.b - q.a) - (p.b - p.a) || Number(q.e.allDay) - Number(p.e.allDay) || byStart(p.e, q.e));
  const taken: boolean[][] = [];
  const laid = here.map(({ e, first, last, a, b }): Line => {
    let line = 0;
    while (taken[line]?.slice(a, b + 1).some(Boolean)) line++;
    (taken[line] ??= Array(7).fill(false)).fill(true, a, b + 1);
    return { e, a, b, line, bar: e.allDay || last > first, before: first < week[0], after: last > week[6] };
  });
  const deep = week.map((_, d) => taken.reduce((n, days, i) => (days[d] ? i + 1 : n), 0));
  const over = (x: Line) => x.line >= lines || (x.line === lines - 1 && deep.slice(x.a, x.b + 1).some(n => n > lines));
  return { shown: laid.filter(x => !over(x)), more: week.map((_, d) => laid.filter(x => over(x) && x.a <= d && x.b >= d).length) };
}

function Month({ day, today, now, events, onPick }: { day: string; today: string; now: number; events: CalEvent[]; onPick: (k: string) => void }) {
  const month = firstOf(day);
  const weeks = useMemo(() => weeksOf(month), [month]);
  const grid = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(3); // how many events fit under a day's number
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const fit = () => {
      const week = el.querySelector<HTMLElement>(".cal-week");
      const line = el.querySelector<HTMLElement>(".cal-line");
      if (week && line) setLines(Math.max(1, Math.floor((week.clientHeight - line.offsetTop + week.offsetTop - 4) / line.offsetHeight)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [weeks.length]);
  const laid = useMemo(() => weeks.map(w => layWeek(w, events, lines)), [weeks, events, lines]);
  const counts = useMemo(() => new Map(weeks.flat().map(k => [k, events.filter(e => firstDay(e) <= k && runsTo(e) >= k).length])), [weeks, events]);

  // the arrows walk the days; the keyboard stays on the chosen one
  const walked = useRef(false);
  useEffect(() => {
    if (!walked.current) return;
    walked.current = false;
    grid.current?.querySelector<HTMLElement>('.cal-day[aria-selected="true"]')?.focus();
  }, [day]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const d = dateOf(day);
    const months = (n: number) => { const last = dateOf(firstOf(day, n + 1)); last.setDate(0); return shift(firstOf(day, n), Math.min(d.getDate(), last.getDate()) - 1); };
    const to = ({
      ArrowLeft: () => shift(day, -1), ArrowRight: () => shift(day, 1), ArrowUp: () => shift(day, -7), ArrowDown: () => shift(day, 7),
      Home: () => shift(day, -d.getDay()), End: () => shift(day, 6 - d.getDay()), PageUp: () => months(-1), PageDown: () => months(1),
    } as Record<string, () => string>)[e.key]?.();
    if (!to) return;
    e.preventDefault();
    walked.current = true;
    onPick(to);
  };

  return (
    <div className="cal-grid" role="grid" aria-label={monthName(day)} ref={grid} onKeyDown={onKeyDown} style={{ "--lines": lines } as React.CSSProperties}>
      <div className="cal-names" role="row">
        {weeks[0].map(k => <span key={k} role="columnheader">{dateOf(k).toLocaleDateString("en-US", { weekday: "short" })}</span>)}
      </div>
      {weeks.map((week, w) => (
        <div key={week[0]} className="cal-week" role="row">
          <i className="cal-line" aria-hidden />
          {week.map((k, d) => {
            const n = counts.get(k) || 0;
            return (
              <button
                key={k} type="button" role="gridcell" className={k < month || k >= firstOf(day, 1) ? "cal-day is-out" : "cal-day"} style={{ gridColumn: d + 1 }}
                aria-selected={k === day} aria-current={k === today ? "date" : undefined} tabIndex={k === day ? 0 : -1}
                aria-label={`${longDay(k)}${n ? `, ${n} ${n === 1 ? "event" : "events"}` : ""}`}
                onClick={() => onPick(k)}
              ><span className="n">{dateOf(k).getDate()}</span></button>
            );
          })}
          {laid[w].shown.map(x => {
            const over = x.e.allDay ? x.e.end <= today : Date.parse(x.e.end) <= now;
            return (
              <span
                key={x.e.cal + x.e.id} aria-hidden
                className={`cal-ev${x.bar ? " is-bar" : ""}${over ? " is-over" : ""}`}
                data-before={x.before || undefined} data-after={x.after || undefined} data-edge={x.a === 0 || undefined}
                style={{ gridColumn: `${x.a + 1} / ${x.b + 2}`, gridRow: x.line + 2 }}
              ><span className="t">{x.e.title}</span>{!x.bar && <span className="at">{clockOf(x.e.start)}</span>}</span>
            );
          })}
          {laid[w].more.map((n, d) => (n > 0 ? <span key={d} aria-hidden className="cal-ev cal-more" data-edge={d === 0 || undefined} style={{ gridColumn: d + 1, gridRow: lines + 1 }}>{n} more</span> : null))}
        </div>
      ))}
    </div>
  );
}

// ---- The page: one day ------------------------------------------------------
// Text with its web addresses live.
function Said({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((s, i) => (i % 2 ? <a key={i} className="link" href={s} target="_blank" rel="noreferrer">{s}</a> : s))}
    </>
  );
}

function Day({ day, today, now, events, calendars, ready, onMakeTask }: {
  day: string; today: string; now: number; events: CalEvent[]; calendars: Cal[]; ready: boolean; onMakeTask: (e: CalEvent) => void;
}) {
  const list = events.filter(e => firstDay(e) <= day && lastDay(e) >= day);
  return (
    <aside className="cal-side" aria-label={longDay(day)}>
      <header className="cal-date" aria-live="polite">
        <span className="dow">{day === today ? "Today, " : ""}{dateOf(day).toLocaleDateString("en-US", { weekday: "long" })}</span>
        <h3>{dateOf(day).toLocaleDateString("en-US", { month: "long", day: "numeric" })}</h3>
      </header>
      <div className="pane-body" aria-busy={!ready || undefined}>
        {list.map(e => {
          const on = !e.allDay && Date.parse(e.start) <= now && Date.parse(e.end) > now;
          return (
            <article key={e.cal + e.id} className={on ? "reveal-row cal-item is-on" : "reveal-row cal-item"}>
              <p className="when">{whenOf(e)}{on ? ", now" : ""}</p>
              <h4>{e.title}</h4>
              {e.place && <p className="where"><Said text={e.place} /></p>}
              {e.notes && <p className="notes"><Said text={wordsOf(e.notes)} /></p>}
              {e.link && !e.notes?.includes(e.link) && <p className="where"><Said text={e.link} /></p>}
              {calendars.length > 1 && <p className="from">{calendars.find(c => c.id === e.cal)?.name}</p>}
              <MakeTask e={e} onMakeTask={onMakeTask} />
            </article>
          );
        })}
        {!list.length && <p className="pane-empty">{ready ? "Nothing on this day." : "Reading that month."}</p>}
      </div>
    </aside>
  );
}

// ---- Connecting one ---------------------------------------------------------
function LinkForm({ onAdd }: { onAdd: (link: string) => Promise<string | null> }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const submit = async () => {
    if (!link.trim()) { field.current?.focus(); return; }
    if (busy) return;
    setBusy(true); setErr(null);
    const why = await onAdd(link.trim());
    if (!here.current) return;
    setBusy(false); setErr(why);
    if (why) field.current?.focus(); else setLink("");
  };
  return (
    <form className="cal-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <ol>
        <li>On your iPhone, open Calendar and tap Calendars.</li>
        <li>Tap the i in the circle beside one, and turn on Public Calendar.</li>
        <li>Tap Share Link, copy it, and paste it here.</li>
      </ol>
      <label htmlFor="cal-link">Share link</label>
      <div className="pair">
        <input
          ref={field} id="cal-link" className="field" value={link} inputMode="url" autoComplete="off" spellCheck={false}
          aria-invalid={!!err} aria-describedby={err ? "cal-err" : undefined}
          onChange={(e) => { setLink(e.target.value); setErr(null); }}
        />
        <button type="submit" className="btn btn--primary" aria-busy={busy} disabled={busy}>{busy ? "Connecting" : "Connect"}</button>
      </div>
      {err && <p id="cal-err" className="err" role="alert">{err}</p>}
      <p className="fine">A Google calendar works too: on the web, open its settings and copy “Secret address in iCal format”. Whoever has a link like this can read that calendar, so it is kept on this device only.</p>
    </form>
  );
}

const troubleOf = (c: Cal) => (c.state === "off" ? `“${c.name}” isn’t shared any more.` : `“${c.name}” did not answer. It is tried again every few minutes.`);

function Sources({ cal }: { cal: ReturnType<typeof useCalendar> }) {
  const [asking, setAsking] = useState<string | null>(null); // the one he is about to take off
  const [err, setErr] = useState(false);
  return (
    <aside className="cal-side" aria-label="Your calendars">
      <header className="cal-date"><span className="dow">On this device</span><h3>Your calendars</h3></header>
      <div className="pane-body">
        {cal.calendars.map(c => (
          <div key={c.id} className="cal-source">
            <p><span className="t">{c.name}</span>{c.state !== "ok" && <span className="sub">{troubleOf(c)}</span>}</p>
            {asking === c.id ? (
              <div className="pair">
                <button type="button" className="btn btn--danger" autoFocus onClick={async () => { setAsking(null); setErr(!(await cal.remove(c.id))); }}>Take it off</button>
                <button type="button" className="btn" onClick={() => setAsking(null)}>Keep it</button>
              </div>
            ) : (
              <button type="button" className="icon-btn icon-btn--bare" aria-label={`Take “${c.name}” off the board`} title="Take it off the board" onClick={() => { setErr(false); setAsking(c.id); }}><Icon name="close" size={12} /></button>
            )}
          </div>
        ))}
        {err && <p className="pane-empty" role="alert">That did not go through. Try again.</p>}
        <h4 className="cal-when">Add another</h4>
        <LinkForm onAdd={cal.add} />
      </div>
    </aside>
  );
}

// On the board, what is next, as tall as what is in it. Opened, a month with the
// chosen day beside it.
export function CalendarPane({ open, onToggle, cal, onMakeTask }: {
  open: boolean; onToggle: () => void;
  cal: ReturnType<typeof useCalendar>; onMakeTask: (e: CalEvent) => void;
}) {
  const now = useNow();
  const today = keyOf(now);
  const [picked, setPicked] = useState<string | null>(null); // nothing picked follows today, past midnight too
  const [listing, setListing] = useState(false);
  const day = picked ?? today;
  const { state, events, calendars, known, want } = cal;
  useEffect(() => { if (open) want(day); else { setPicked(null); setListing(false); } }, [open, day, want]);

  const ends = { from: firstOf(today, -12 * YEARS), to: firstOf(today, 12 * YEARS + 1) };
  const pick = (k: string) => { if (k >= ends.from && k < ends.to) setPicked(k === today ? null : k); };
  const leaf = (n: number) => { const k = firstOf(day, n); pick(k === firstOf(today) ? today : k); };
  const next = useMemo(() => ahead(events, now), [events, now]);
  const trouble = calendars.filter(c => c.state !== "ok");
  const ready = firstOf(day, -1) >= known.from && firstOf(day, 2) <= known.to;

  return (
    <section className={open ? "pane is-open" : "pane"} data-pane="calendar" aria-label="Calendar">
      <header className="pane-head">
        <h2>Calendar</h2>
        {open && state === "in" && <span className="cal-month">{monthName(day)}</span>}
        <div className="side">
          {open && state === "in" && (
            <>
              <button type="button" className="icon-btn icon-btn--bare" onClick={() => leaf(-1)} disabled={firstOf(day, -1) < ends.from} aria-label="The month before" title="The month before (Page Up)"><Icon name="left" size={14} /></button>
              <button type="button" className="btn" onClick={() => { setPicked(null); setListing(false); }}>Today</button>
              <button type="button" className="icon-btn icon-btn--bare" onClick={() => leaf(1)} disabled={firstOf(day, 1) >= ends.to} aria-label="The month after" title="The month after (Page Down)"><Icon name="right" size={14} /></button>
              <button type="button" className="btn" aria-pressed={listing} onClick={() => setListing(l => !l)}>Calendars</button>
            </>
          )}
          <ExpandButton name="the calendar" open={open} onToggle={onToggle} />
        </div>
      </header>

      {state === "loading" ? (
        <div className="pane-body" aria-busy="true"><div className="cal-row skeleton" aria-hidden /></div>
      ) : state === "down" ? (
        <div className="pane-body"><p className="pane-empty">Your calendar did not answer. It is tried again every few minutes.</p></div>
      ) : state === "out" ? (
        open ? (
          <div className="pane-body cal-start"><h3>Connect your calendar</h3><LinkForm onAdd={cal.add} /></div>
        ) : (
          <div className="pane-body pane-connect">
            <p className="pane-empty">Not connected. What is on your Apple calendar shows here.</p>
            <button type="button" className="btn" onClick={onToggle}>Connect a calendar</button>
          </div>
        )
      ) : open ? (
        <div className="cal">
          <Month day={day} today={today} now={now.getTime()} events={events} onPick={pick} />
          {listing
            ? <Sources cal={cal} />
            : <Day day={day} today={today} now={now.getTime()} events={events} calendars={calendars} ready={ready} onMakeTask={onMakeTask} />}
        </div>
      ) : (
        <div className="pane-body">
          {next.map((x, i) => (
            <Fragment key={x.e.cal + x.e.id}>
              {x.day !== next[i - 1]?.day && <h3 className="cal-when">{dayName(x.day, today)}</h3>}
              <BoxRow x={x} onOpen={(k) => { pick(k); onToggle(); }} onMakeTask={onMakeTask} />
            </Fragment>
          ))}
          {!next.length && !trouble.length && <p className="pane-empty">Nothing coming up.</p>}
          {trouble.map(c => <p key={c.id} className="pane-empty">{troubleOf(c)}</p>)}
        </div>
      )}
    </section>
  );
}
