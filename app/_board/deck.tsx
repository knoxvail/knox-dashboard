"use client";

// The deck, right of the dock (dock.tsx): a few readings on each side of the
// clock, and the date. At the clock's left, the weather where he is and the
// time in Nashville and Boise; at its right, the rates and the Health Center
// census. The clock itself, with the focus timer on it, is in clock.tsx.
//
// Everything here only reads: the rates and the census from this site, the
// weather from Open-Meteo.

import "../deck.css";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DeckClock, useNow } from "./clock";
import { localIso, useDismiss } from "./kit";

const MIN = 60_000;
const HOUR = 60 * MIN;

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

// ---- The readings ---------------------------------------------------------------

// One reading: a quiet label over its figure. With nothing to show yet it holds
// its place, empty.
function Reading({ area, label, title, children }: { area: string; label: ReactNode; title?: string; children?: ReactNode }) {
  if (children == null) return <div className={`dk-r dk-${area}`} data-empty="" />;
  return (
    <div className={`dk-r dk-${area}`} title={title}>
      <span className="k">{label}</span>
      <span className="v">{children}</span>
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

function RateReading({ area, label, what, rate }: { area: string; label: string; what: string; rate: Rate }) {
  return (
    <Reading area={area} label={label} title={rate ? `${what}, ${rate.value.toFixed(2)}% on ${dayName(rate.asOf)}` : undefined}>
      {rate ? `${rate.value.toFixed(2)}%` : null}
    </Reading>
  );
}

function CensusReading({ days }: { days: CensusDay[] }) {
  const last = days[days.length - 1];
  const prev = days.length > 1 ? days[days.length - 2] : undefined;
  if (!last) return <Reading area="cen" label="Census" />;
  const change = prev ? last.total - prev.total : 0;
  const said = !prev ? "" : change === 0 ? `, the same as ${dayName(prev.date)}` : `, ${change > 0 ? "up" : "down"} ${Math.abs(change)} from ${dayName(prev.date)}`;
  return (
    <Reading area="cen" label="Census" title={`Billed census, ${dayName(last.date)}: ${last.total}${said}`}>
      {last.total}
      {change !== 0 && <small>{change > 0 ? `+${change}` : `\u2212${-change}`}</small>}
    </Reading>
  );
}

// Another city's time
function Away({ area, place, zone, now }: { area: string; place: string; zone: string; now: Date }) {
  const text = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);
  const [hm, half = ""] = text.split(/\s+/);
  return <Reading area={area} label={place} title={`${place}, ${text}`}>{hm}<small>{half}</small></Reading>;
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
  let next = "Dry today";
  const start = times.findIndex((t) => t.slice(0, 13) >= now);
  for (let i = Math.max(start, 0); start >= 0 && i < times.length; i += 1) {
    const chance = Number(d.hourly.precipitation_probability?.[i] ?? 0);
    const mm = Number(d.hourly.precipitation?.[i] ?? 0);
    if (chance >= 50 || mm >= 0.5) {
      const what = SNOW.has(Number(d.hourly.weather_code?.[i])) ? "Snow" : "Rain";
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

// What is coming, over what it is now. The one reading that is also a key: it
// asks for the city.
function Weather() {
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

  const title = !city ? "Choose the city for the weather"
    : `${city.name}${sky ? `: ${sky.temp}\u00b0F now, ${sky.next.toLowerCase()}` : ""}. Click to change the city`;
  return (
    <div className="dk-wx" ref={box}>
      <button type="button" ref={key} className="dk-r" onClick={() => setAsking((a) => !a)} aria-expanded={asking} aria-haspopup="dialog" title={ready ? title : undefined}>
        {ready && <span className="k">{!city ? "Weather" : sky ? sky.next : city.name}</span>}
        {ready && !city && <span className="v set">Set city</span>}
        {sky && <span className="v">{sky.temp}&deg;</span>}
      </button>
      {asking && <CityPicker onPick={pick} onClose={close} />}
    </div>
  );
}

// ---- The deck -----------------------------------------------------------------------

export const DeckMiddle = memo(function DeckMiddle() {
  const now = useNow();
  const { tenYear, sofr } = useRates();
  const census = useCensus();
  return (
    <div className="dk-mid">
      <div className="dk-reads">
        <Weather />
        <Away area="nash" place="Nashville" zone="America/Chicago" now={now} />
        <Away area="boise" place="Boise" zone="America/Boise" now={now} />
      </div>
      <DeckClock />
      <div className="dk-reads">
        <RateReading area="tenyr" label="10-yr" what="10-year Treasury yield" rate={tenYear} />
        <RateReading area="sofr" label="SOFR" what="SOFR" rate={sofr} />
        <CensusReading days={census} />
      </div>
    </div>
  );
});

export const DeckDate = memo(function DeckDate() {
  const now = useNow();
  return (
    <time className="dk-date" dateTime={localIso(now)}>
      <span className="day">{now.toLocaleDateString("en-US", { weekday: "long" })}</span>
      <span className="rest">{now.toLocaleDateString("en-US", { month: "long", day: "numeric" })}, Week {isoWeek(now)}, Q{Math.floor(now.getMonth() / 3) + 1}</span>
    </time>
  );
});
