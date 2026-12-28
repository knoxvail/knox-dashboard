// Reads a published calendar, the .ics file a share link hands back, and lays
// out what falls in a span of days, with every repeat written out.
import ICAL from "ical.js";

export type CalEvent = {
  id: string;
  title: string;
  allDay: boolean;
  start: string; // timed: an instant. All day: a date, 2026-12-22
  end: string; // timed: an instant. All day: the day after its last
  place?: string;
  notes?: string;
  link?: string;
};

const DAY = 86_400_000;
const TURNS = 100_000; // the most steps all the repeats in one file get between them
const MOST = 20_000; // and the most events that go back to the page

const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// A clock in one zone: what it reads at an instant, written as if it were UTC.
function clockIn(zone: string): ((at: number) => number) | null {
  try {
    const f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
    return (at) => {
      const p: Record<string, number> = {};
      for (const { type, value } of f.formatToParts(at)) p[type] = Number(value);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    };
  } catch { return null; }
}

export const knownZone = (zone: string) => !!clockIn(zone);

// The instant when that clock reads a given time. A time the spring change skips
// is read by the hour from before it, and a time the autumn change repeats is
// the first of the two, which is how the calendar standard has it.
function whenItReads(wall: number, clock: (at: number) => number) {
  const before = clock(wall - DAY) - (wall - DAY);
  const after = clock(wall + DAY) - (wall + DAY);
  const first = wall - before;
  if (before === after || clock(first) === wall) return first;
  const second = wall - after;
  return clock(second) === wall ? second : first;
}

// The file with its folded lines joined, less any line that is not one of the
// standard's: one bad line would otherwise lose the whole calendar.
const tidy = (text: string) =>
  text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter(l => /^[A-Za-z0-9-]+[;:]/.test(l)).join("\r\n");

// `from` is the first day and `to` the day after the last. `home` is the zone of
// whoever is looking: it says when those days begin, and it reads the events
// that carry no zone of their own.
export function layOut(text: string, from: string, to: string, home: string): { name: string; events: CalEvent[] } {
  const parsed = ICAL.parse(tidy(text)) as any[];
  const files: any[][] = typeof parsed[0] === "string" ? [parsed] : parsed;
  if (!files.length) throw new Error("not a calendar"); // a web page has not one line of the standard's in it

  const clocks = new Map<string, ((at: number) => number) | null>();
  const clock = (zone: string) => {
    if (!clocks.has(zone)) clocks.set(zone, clockIn(zone));
    return clocks.get(zone)!;
  };
  const here = clock(home);
  if (!here) throw new Error("zone");
  const midnight = (day: string) => whenItReads(Date.parse(`${day}T00:00:00Z`), here);
  const since = midnight(from), until = midnight(to);

  const found: { at: number; event: CalEvent }[] = [];
  let name = "", turns = 0;

  for (const file of files) {
    const cal = new ICAL.Component(file as any);
    if (cal.name !== "vcalendar") throw new Error("not a calendar");
    name = name || String(cal.getFirstPropertyValue("x-wr-calname") || "").trim();

    const zoneOf = (p: ICAL.Property | null) => { const z = p?.getParameter("tzid"); return typeof z === "string" ? z : ""; };
    const wallOf = (t: ICAL.Time) => Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
    const dayOf = (t: ICAL.Time) => dateOf(Date.UTC(t.year, t.month - 1, t.day));
    const instant = (t: ICAL.Time, zone: string) => {
      if (t.zone === ICAL.Timezone.utcTimezone) return wallOf(t);
      const c = zone ? clock(zone) : null;
      if (c) return whenItReads(wallOf(t), c);
      // a zone only this file knows ("GMT-0500"), by the rules written in it
      if (zone && t.zone && t.zone !== ICAL.Timezone.localTimezone) return t.toUnixTime() * 1000;
      return whenItReads(wallOf(t), here);
    };
    // One date in a series, marked both ways a file may name it.
    const marks = (t: ICAL.Time, zone: string) => (t.isDate ? [`day ${dayOf(t)}`] : [`at ${instant(t, zone)}`]);

    const events = cal.getAllSubcomponents("vevent");
    // The dates in a series that were changed on their own: each of those is an
    // event with its own time, so the series steps over it.
    const changed = new Map<string, Set<string>>();
    for (const v of events) {
      const p = v.getFirstProperty("recurrence-id");
      if (!p) continue;
      const uid = String(v.getFirstPropertyValue("uid") || "");
      const set = changed.get(uid) || new Set<string>();
      try { marks(p.getFirstValue() as ICAL.Time, zoneOf(p)).forEach(m => set.add(m)); } catch {}
      changed.set(uid, set);
    }

    for (const v of events) {
      try {
        if (String(v.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED") continue;
        const startsAt = v.getFirstProperty("dtstart");
        if (!startsAt) continue;
        const one = new ICAL.Event(v, { exceptions: [] } as any);
        const start = startsAt.getFirstValue() as ICAL.Time;
        const zone = zoneOf(startsAt);
        const uid = String(v.getFirstPropertyValue("uid") || "");
        const endsAt = v.getFirstProperty("dtend");
        const length = start.isDate
          ? Math.max(DAY, Math.round((wallOf(one.endDate) - wallOf(start)) / DAY) * DAY)
          : Math.max(0, instant(one.endDate, endsAt ? zoneOf(endsAt) : zone) - instant(start, zone));

        const say = (key: string, most: number) => {
          const s = v.getFirstPropertyValue(key);
          return typeof s === "string" ? s.replace(/\r/g, "").trim().slice(0, most) : "";
        };
        const link = say("url", 2000);
        const words = {
          title: say("summary", 300) || "Untitled",
          place: say("location", 500) || undefined,
          notes: say("description", 4000) || undefined,
          link: /^https?:\/\//i.test(link) ? link : undefined,
        };
        const put = (t: ICAL.Time) => {
          if (start.isDate) {
            const day = wallOf(t), a = dateOf(day), b = dateOf(day + length);
            if (a < to && b > from) found.push({ at: midnight(a), event: { id: `${uid} ${a}`, allDay: true, start: a, end: b, ...words } });
          } else {
            const a = instant(t, zone), b = a + length;
            if (a < until && (b > since || (b === a && a >= since))) {
              found.push({ at: a, event: { id: `${uid} ${a}`, allDay: false, start: new Date(a).toISOString(), end: new Date(b).toISOString(), ...words } });
            }
          }
        };

        if (v.hasProperty("recurrence-id") || !one.isRecurring()) { put(start); continue; }

        const skip = new Set(changed.get(uid));
        for (const p of v.getAllProperties("exdate")) {
          for (const t of p.getValues() as ICAL.Time[]) marks(t, zoneOf(p)).forEach(m => skip.add(m));
        }
        const skipped = (t: ICAL.Time) => skip.has(`day ${dayOf(t)}`) || (!t.isDate && skip.has(`at ${instant(t, zone)}`));
        // A rule's last date is written in UTC. Put on the same clock as the event,
        // it stops the series on the right day in every zone.
        const rule = v.getFirstPropertyValue("rrule") as ICAL.Recur | null;
        const last = rule?.until;
        if (rule && last && !start.isDate) {
          const c = clock(zone || home);
          const wall = last.isDate ? wallOf(last) + DAY - 1000 : last.zone === ICAL.Timezone.utcTimezone && start.zone !== last.zone && c ? c(wallOf(last)) : null;
          if (wall !== null) {
            const d = new Date(wall);
            rule.until = new ICAL.Time({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), isDate: false }, start.zone);
          }
        }
        const past = until + 2 * DAY;
        // A daily or weekly series from years ago is taken up just before the span,
        // a whole number of its own turns on, so its rhythm holds. One that counts
        // its dates has to be walked from the start.
        let begin: ICAL.Time | undefined;
        const stride = rule && !rule.count && (rule.freq === "DAILY" ? 1 : rule.freq === "WEEKLY" ? 7 : 0) * (rule.interval || 1);
        if (stride) {
          const turnsOver = Math.floor((since - length - 3 * DAY - wallOf(start)) / (stride * DAY));
          if (turnsOver > 0) { begin = start.clone(); begin.adjust(turnsOver * stride, 0, 0, 0); }
        }
        const each = one.iterator(begin);
        let first = !begin;
        for (let t = each.next(); t && turns < TURNS; t = each.next()) {
          turns++;
          // the day a series starts on is in it, whether or not its own rule says so
          if (first && t.compare(start) > 0 && !skipped(start)) put(start);
          first = false;
          if (wallOf(t) > past) break;
          if (!skipped(t)) put(t);
        }
      } catch { /* one event that makes no sense does not lose the rest */ }
    }
  }

  found.sort((a, b) => a.at - b.at || Number(b.event.allDay) - Number(a.event.allDay) || a.event.title.localeCompare(b.event.title));
  return { name, events: found.slice(-MOST).map(f => f.event) };
}
