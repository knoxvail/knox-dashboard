"use client";

// The deck around the clock. At its left, the date and a few readings: the
// rates, the Health Center census, the weather where he is, and the time in
// Nashville and Boise. At its right, the add field (which also does deal
// math), the desktop app's tools, and the keys that were there before. The
// focus timer hangs off the clock's top right, the way AM or PM hangs off its
// foot. The clock itself is DeckClock in clock.tsx, untouched.
//
// Everything here only reads: the rates and the census from this site, the
// weather from Open-Meteo. The add field writes through the board's own add.

import "../deck.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import { useNow } from "./clock";
import { keyClick } from "./sound";
import { dealMath } from "./dealmath";
import { localIso } from "./kit";
import { IslandTools } from "./island-tools";

const MIN = 60_000;
const HOUR = 60 * MIN;

// measures before paint in the browser; the server render has nothing to measure
const useMeasure = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Runs fn now and then every `ms` while the page is showing. A page that comes
// back after longer than that away runs it at once.
function useEvery(fn: () => void, ms: number) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    let last = 0;
    const run = () => { last = Date.now(); latest.current(); };
    run();
    const timer = setInterval(() => { if (!document.hidden) run(); }, ms);
    const onShow = () => { if (!document.hidden && Date.now() - last > ms) run(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [ms]);
}

// "2026-12-24" -> "December 24", read as a calendar day, not a moment in UTC
function dayName(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

// ISO 8601 week: weeks start on Monday, and week 1 holds the year's first Thursday
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

// Closes a popover on Escape or a press outside it. Escape goes no further,
// so the board does not also close the page that is open.
function useDismiss(open: boolean, box: RefObject<HTMLElement>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("pointerdown", onDown, true); window.removeEventListener("keydown", onKey, true); };
  }, [open, box, close]);
}

// ---- Left: the date and the readings ------------------------------------------

function Cell({ area, label, title, children }: { area: string; label?: ReactNode; title?: string; children?: ReactNode }) {
  const empty = children == null;
  return (
    <div className={`dk-cell dk-${area}`} title={empty ? undefined : title} data-empty={empty || undefined}>
      {!empty && <span className="dk-label">{label}</span>}
      {!empty && <span className="dk-value">{children}</span>}
    </div>
  );
}

type Rate = { value: number; asOf: string } | null;
const rateOf = (x: unknown): Rate => {
  const r = x as { value?: unknown; asOf?: unknown } | null;
  return r && typeof r.value === "number" && Number.isFinite(r.value) && typeof r.asOf === "string" ? { value: r.value, asOf: r.asOf } : null;
};

function useRates() {
  const [rates, setRates] = useState<{ tenYear: Rate; sofr: Rate }>({ tenYear: null, sofr: null });
  useEvery(() => {
    fetch("/api/rates")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setRates({ tenYear: rateOf(d.tenYear), sofr: rateOf(d.sofr) }); })
      .catch(() => {});
  }, HOUR);
  return rates;
}

type CensusDay = { date: string; total: number };

// The latest two logged days. Totals only: the census route carries no names.
function useCensus() {
  const [days, setDays] = useState<CensusDay[]>([]);
  useEvery(() => {
    const from = localIso(new Date(Date.now() - 45 * 24 * HOUR));
    fetch(`/api/census?from=${from}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || !Array.isArray(d.days)) return;
        const list = (d.days as unknown[]).filter((x): x is CensusDay => {
          const day = x as Partial<CensusDay> | null;
          return !!day && typeof day.date === "string" && typeof day.total === "number";
        });
        setDays(list.slice(-2));
      })
      .catch(() => {});
  }, 30 * MIN);
  return days;
}

function RateCell({ area, label, what, rate }: { area: string; label: string; what: string; rate: Rate }) {
  return (
    <Cell area={area} label={label} title={rate ? `${what}, ${rate.value.toFixed(2)}% on ${dayName(rate.asOf)}` : undefined}>
      {rate ? <b className="dk-fig">{rate.value.toFixed(2)}%</b> : null}
    </Cell>
  );
}

function CensusCell({ days }: { days: CensusDay[] }) {
  const last = days[days.length - 1];
  const prev = days.length > 1 ? days[days.length - 2] : undefined;
  if (!last) return <Cell area="cen" />;
  const change = prev ? last.total - prev.total : null;
  const said = change === null ? "" : change === 0 ? `, the same as ${dayName(prev!.date)}` : `, ${change > 0 ? "up" : "down"} ${Math.abs(change)} from ${dayName(prev!.date)}`;
  return (
    <Cell area="cen" label="Census" title={`Billed census, ${dayName(last.date)}: ${last.total}${said}`}>
      <b className="dk-fig">{last.total}</b>
      {change ? <span className="dk-change">{change > 0 ? `+${change}` : `\u2212${-change}`}</span> : null}
    </Cell>
  );
}

// Another city's time, its figures in the figure face like the clock's
function Away({ area, place, zone, now }: { area: string; place: string; zone: string; now: Date }) {
  const text = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);
  const [hm, ampm = ""] = text.split(/\s+/);
  return (
    <Cell area={area} label={place} title={`${place}, ${text}`}>
      <b className="dk-fig">{hm}</b>
      <span className="dk-unit">{ampm}</span>
    </Cell>
  );
}

// ---- The weather ------------------------------------------------------------------
// The place is kept on this device only, in localStorage. It is never in the
// code: the first time, the cell says "Set city", and a click there asks.

type City = { name: string; lat: number; lon: number };
type Place = City & { where: string };
const CITY_KEY = "knox_weather_city";
const SNOW = new Set([71, 73, 75, 77, 85, 86]);

function readCity(): City | null {
  try {
    const c = JSON.parse(localStorage.getItem(CITY_KEY) || "null") as Partial<City> | null;
    return c && typeof c.name === "string" && typeof c.lat === "number" && typeof c.lon === "number" ? { name: c.name, lat: c.lat, lon: c.lon } : null;
  } catch {
    return null;
  }
}

// "2026-12-28T15:00" -> "3pm"
function hourName(t: string): string {
  const h = Number(t.slice(11, 13));
  return `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
}

type Sky = { temp: number; next: string };

async function readSky(c: City): Promise<Sky | null> {
  const q = new URLSearchParams({
    latitude: String(c.lat), longitude: String(c.lon), current: "temperature_2m",
    hourly: "precipitation_probability,precipitation,weather_code", temperature_unit: "fahrenheit",
    timezone: "auto", forecast_days: "1",
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!r.ok) return null;
  const d = await r.json();
  const temp = d?.current?.temperature_2m;
  const now = typeof d?.current?.time === "string" ? d.current.time.slice(0, 13) : "";
  const times: string[] = Array.isArray(d?.hourly?.time) ? d.hourly.time : [];
  if (typeof temp !== "number" || !now) return null;
  // the rest of today, in the place's own time, from this hour on
  let next = "dry today";
  const start = times.findIndex((t) => t.slice(0, 13) >= now);
  for (let i = Math.max(start, 0); start >= 0 && i < times.length; i += 1) {
    const chance = Number(d.hourly.precipitation_probability?.[i] ?? 0);
    const mm = Number(d.hourly.precipitation?.[i] ?? 0);
    if (chance >= 50 || mm >= 0.5) {
      const what = SNOW.has(Number(d.hourly.weather_code?.[i])) ? "snow" : "rain";
      next = i === start ? `${what} now` : `${what} by ${hourName(times[i])}`;
      break;
    }
  }
  return { temp: Math.round(temp), next };
}

function CityPicker({ onPick, onClose }: { onPick: (c: City) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);

  const look = () => {
    const name = q.trim();
    if (!name || busy) return;
    setBusy(true);
    setNote("");
    const p = new URLSearchParams({ name, count: "5", language: "en", format: "json" });
    fetch(`https://geocoding-api.open-meteo.com/v1/search?${p}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => {
        const list: Place[] = (Array.isArray(d?.results) ? d.results : [])
          .filter((x: { latitude?: unknown; longitude?: unknown; name?: unknown }) => typeof x.latitude === "number" && typeof x.longitude === "number" && typeof x.name === "string")
          .map((x: { name: string; latitude: number; longitude: number; admin1?: string; country?: string }) => ({
            name: x.name, lat: x.latitude, lon: x.longitude, where: [x.admin1, x.country].filter(Boolean).join(", "),
          }));
        setFound(list);
        if (!list.length) setNote("No place by that name. Try the city alone, without the state.");
      })
      .catch(() => setNote("Couldn\u2019t search just now. Try again."))
      .finally(() => setBusy(false));
  };

  return (
    <div className="dk-pop dk-city" role="dialog" aria-label="Weather city" data-tauri-drag-region="false">
      <form className="dk-city-ask" onSubmit={(e) => { e.preventDefault(); look(); }}>
        <label htmlFor="dk-city-name">City for the weather</label>
        <div className="dk-city-row">
          <input id="dk-city-name" ref={field} className="field" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} />
          <button type="submit" className="btn" disabled={busy} aria-busy={busy || undefined}>Find</button>
        </div>
      </form>
      {note && <p className="dk-note">{note}</p>}
      {found && found.length > 0 && (
        <ul className="dk-city-list">
          {found.map((p) => (
            <li key={`${p.lat},${p.lon}`}>
              <button type="button" onClick={() => onPick(p)}>
                <span className="t">{p.name}</span>
                {p.where && <span className="sub">{p.where}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn btn--bare dk-pop-x" onClick={onClose}>Close</button>
    </div>
  );
}

function WeatherCell() {
  const [city, setCity] = useState<City | null>(null);
  const [ready, setReady] = useState(false);
  const [sky, setSky] = useState<Sky | null>(null);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);

  useEffect(() => { setCity(readCity()); setReady(true); }, []);
  const load = useCallback(() => {
    if (!city) return;
    readSky(city).then(setSky, () => setSky(null));
  }, [city]);
  useEvery(load, 30 * MIN);
  useEffect(() => { setSky(null); load(); }, [load]);

  const close = useCallback(() => { setAsking(false); key.current?.focus(); }, []);
  useDismiss(asking, box, close);

  const pick = (c: City) => {
    try { localStorage.setItem(CITY_KEY, JSON.stringify({ name: c.name, lat: c.lat, lon: c.lon })); } catch {}
    setCity({ name: c.name, lat: c.lat, lon: c.lon });
    close();
  };

  const title = city
    ? sky ? `${city.name}: ${sky.temp}\u00b0F now, ${sky.next}. Click to change the city` : `${city.name}. Click to change the city`
    : "Choose the city for the weather";
  return (
    <div className="dk-cell dk-wx" ref={box}>
      <button type="button" ref={key} className="dk-wx-key" onClick={() => setAsking((a) => !a)} aria-expanded={asking} aria-haspopup="dialog" title={ready ? title : undefined}>
        {ready && <span className="dk-label">{city ? city.name : "Weather"}</span>}
        {ready && (
          <span className="dk-value">
            {!city && <span className="dk-set">Set city</span>}
            {city && sky && (
              <>
                <b className="dk-fig">{sky.temp}&deg;</b>
                <span className="dk-words">, {sky.next}</span>
              </>
            )}
          </span>
        )}
      </button>
      {asking && <CityPicker onPick={pick} onClose={close} />}
    </div>
  );
}

function DateBlock({ now }: { now: Date }) {
  return (
    <time className="dk-date" dateTime={localIso(now)}>
      <span className="dk-weekday">{now.toLocaleDateString("en-US", { weekday: "long" })}</span>
      <span className="dk-day">{now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</span>
      <span className="dk-week">Week {isoWeek(now)}, Q{Math.floor(now.getMonth() / 3) + 1}</span>
    </time>
  );
}

export function DeckLeft() {
  const now = useNow();
  const { tenYear, sofr } = useRates();
  const census = useCensus();
  return (
    <div className="dk-left">
      <DateBlock now={now} />
      <RateCell area="tenyr" label="10-yr" what="10-year Treasury yield" rate={tenYear} />
      <RateCell area="sofr" label="SOFR" what="SOFR" rate={sofr} />
      <CensusCell days={census} />
      <WeatherCell />
      <Away area="nash" place="Nashville" zone="America/Chicago" now={now} />
      <Away area="boise" place="Boise" zone="America/Boise" now={now} />
    </div>
  );
}

// ---- The focus timer ------------------------------------------------------------
// 25 or 50 minutes. The end time is kept on this device, so a reload keeps it.
// The key shows the minutes left while it runs, and a click then stops it.

const FOCUS_KEY = "knox_focus";
const LENGTHS = [25, 50] as const;

function FocusKey() {
  const [end, setEnd] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [menu, setMenu] = useState(false);
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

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

  // "Done" for a few seconds, then back to "Focus"
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 4000);
    return () => clearTimeout(t);
  }, [done]);

  const close = useCallback(() => { setMenu(false); key.current?.focus(); }, []);
  useDismiss(menu, box, close);
  useEffect(() => { if (menu) items.current[0]?.focus(); }, [menu]);

  const start = (minutes: number) => {
    const at = Date.now() + minutes * MIN;
    try { localStorage.setItem(FOCUS_KEY, JSON.stringify({ end: at, minutes })); } catch {}
    setDone(false);
    setEnd(at);
    close();
  };
  const stop = () => {
    try { localStorage.removeItem(FOCUS_KEY); } catch {}
    setEnd(null);
  };
  const press = () => {
    if (end) stop();
    else setMenu((m) => !m);
  };
  const onMenuKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = items.current.findIndex((b) => b === document.activeElement);
    const next = (i + (e.key === "ArrowDown" ? 1 : -1) + LENGTHS.length) % LENGTHS.length;
    items.current[next]?.focus();
  };

  const left = end ? Math.max(1, Math.ceil((end - Date.now()) / MIN)) : 0;
  const label = end ? `Stop the focus timer, ${left} ${left === 1 ? "minute" : "minutes"} left` : done ? "Focus time is up" : "Start a focus timer";
  return (
    <div className="dk-focus" ref={box}>
      <button
        type="button" ref={key} className="dk-focus-key" onClick={press}
        aria-pressed={!!end} aria-expanded={end ? undefined : menu} aria-haspopup={end ? undefined : "menu"}
        aria-label={label} title={label}
      >
        {end ? <><b className="dk-fig">{left}</b> min</> : done ? "Done" : "Focus"}
      </button>
      {menu && (
        <div className="dk-pop dk-menu" role="menu" aria-label="Focus for" data-tauri-drag-region="false" onKeyDown={onMenuKey}>
          {LENGTHS.map((m, i) => (
            <button key={m} type="button" role="menuitem" ref={(b) => { items.current[i] = b; }} onClick={() => start(m)}>
              <b className="dk-fig">{m}</b> minutes
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- The add field --------------------------------------------------------------
// Enter adds what is typed to the queue, the same way the queue's own field
// does. When what is typed is math, the answer shows at the field's end as it
// is typed, and Enter copies it instead, adding nothing. Esc clears and leaves.

// Copies the way the board's windows do: the clipboard, or the older way where
// a webview turns the clipboard down. Says whether it took.
async function copyText(text: string, back: HTMLElement | null): Promise<boolean> {
  const ok = await navigator.clipboard?.writeText(text).then(() => true, () => false);
  if (ok) return true;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let took = false;
  try { took = document.execCommand("copy"); } catch {}
  ta.remove();
  back?.focus();
  return took;
}

function AddField({ onAdd }: { onAdd: (title: string) => Promise<string | null> }) {
  const [text, setText] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [room, setRoom] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const said = useRef<HTMLOutputElement>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>();
  const math = useMemo(() => dealMath(text), [text]);

  const say = (words: string) => {
    setFlash(words);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1600);
  };
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  // what is typed stops short of the answer, however long the answer is
  useMeasure(() => {
    setRoom(said.current ? said.current.offsetWidth : 0);
  }, [math, flash]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setText("");
      field.current?.blur();
      return;
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (math) {
      if (math.copy) copyText(math.copy, field.current).then((ok) => say(ok ? "Copied" : "Couldn\u2019t copy"));
      return;
    }
    const title = text.trim();
    if (!title) return;
    setText("");
    onAdd(title).then((id) => {
      if (id) say("Added to the queue");
      else setText((now) => now || title); // the board has said it failed; give the words back
    });
  };

  return (
    <div className="dk-add">
      <label className="vh" htmlFor="dk-add-field">Add to the queue, or do math</label>
      <input
        id="dk-add-field" ref={field} type="text" value={text} placeholder="Add to the queue, or do math"
        autoComplete="off" spellCheck={false} enterKeyHint="done" maxLength={500}
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
        style={room ? { paddingRight: `calc(${room}px + var(--space-sm) * 2)` } : undefined}
      />
      <output ref={said} htmlFor="dk-add-field" aria-live="polite" className="dk-said" data-flash={flash ? "" : undefined}>
        {flash ?? (math && (
          <>
            {math.figure && <b className="dk-fig">{math.figure}</b>}
            {math.words && <span>{math.words}</span>}
          </>
        ))}
      </output>
    </div>
  );
}

// The right of the deck. `children` are the keys that were on the deck before
// (the sound keys, the colourway and Refresh); they keep working as they did.
export function DeckRight({ onAdd, children }: { onAdd: (title: string) => Promise<string | null>; children: ReactNode }) {
  return (
    <>
      <FocusKey />
      <div className="dk-right">
        <div className="dk-island"><IslandTools /></div>
        <AddField onAdd={onAdd} />
        <div className="dk-room">{children}</div>
      </div>
    </>
  );
}
