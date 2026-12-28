import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { knownZone, layOut } from "./ics";
import type { CalEvent } from "./ics";

export const dynamic = "force-dynamic";

// Calendars shared by link: Apple's Public Calendar, and the same thing from
// Google and Outlook. A link is the whole of the key to its calendar, so it is
// kept the way the mail and music sign-ins are: in a cookie on the device that
// connected it, which no script on the page can read. It is stored nowhere else.
// The page is told a calendar's name, and a short mark to take it off by.
//
//   GET    ?from=&to=&tz=   what is on between two days
//   POST   { link }         connect one
//   DELETE ?id=             take one off

const COOKIE = "calendar_links";
const MOST = 6;
const MOST_DAYS = 4200;
const MOST_BYTES = 8_000_000;

type Kept = { link: string; name: string };
type Got = { text: string } | { state: "off" | "down" };

const mark = (link: string) => createHash("sha256").update(link).digest("hex").slice(0, 10);

function kept(req: NextRequest): Kept[] {
  try {
    const list = JSON.parse(req.cookies.get(COOKIE)?.value || "[]");
    return (Array.isArray(list) ? list : [])
      .map((k): Kept | null => {
        const link = publishedLink(String(k?.link || ""));
        return link ? { link, name: String(k?.name || "").slice(0, 80) } : null;
      })
      .filter((k): k is Kept => !!k)
      .slice(0, MOST);
  } catch { return []; }
}

function keep(res: NextResponse, list: Kept[]) {
  res.cookies.set({
    name: COOKIE,
    value: list.length ? JSON.stringify(list) : "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: list.length ? 60 * 60 * 24 * 400 : 0, // as long as a browser allows; the page renews it each time it opens
  });
  return res;
}

const say = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

// The addresses calendars are published at. The server opens nothing else, so
// nobody can use this route to reach anywhere they like.
function publishedLink(raw: string): string | null {
  const typed = raw.trim().replace(/^(webcals?|http):\/\//i, "https://");
  let u: URL;
  try { u = new URL(/^https:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { return null; }
  if (u.port || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const known =
    /^([a-z0-9-]+\.)?icloud\.com$/.test(host) ? /^\/(published|holidays)\/./.test(u.pathname)
    : host === "calendar.google.com" ? /^\/calendar\/ical\/.+\.ics$/.test(u.pathname)
    : /^(outlook\.live\.com|outlook\.office365\.com|outlook\.office\.com)$/.test(host) ? /^\/owa\/calendar\/.+\.ics$/.test(u.pathname)
    : false;
  return known ? `https://${host}${u.pathname}${u.search}` : null;
}

async function open(link: string): Promise<Got> {
  let at = link;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(at, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000), headers: { Accept: "text/calendar" } });
      if (res.status >= 300 && res.status < 400) {
        const next = publishedLink(new URL(res.headers.get("location") || "", at).href);
        if (!next) return { state: "off" };
        at = next;
        continue;
      }
      // what they answer once a calendar is no longer shared
      if ([400, 401, 403, 404, 410].includes(res.status)) return { state: "off" };
      if (!res.ok || !res.body) return { state: "down" };
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MOST_BYTES) { reader.cancel().catch(() => {}); return { state: "down" }; }
        parts.push(value);
      }
      return { text: Buffer.concat(parts).toString("utf8") };
    }
  } catch { /* it did not answer in time */ }
  return { state: "down" };
}

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`));

export async function GET(req: NextRequest) {
  const list = kept(req);
  if (!list.length) return say({ connected: false, calendars: [], events: [] });

  const q = req.nextUrl.searchParams;
  const from = q.get("from") || "", to = q.get("to") || "", tz = q.get("tz") || "";
  if (!isDay(from) || !isDay(to)) return say({ error: "span" }, 400);
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days <= 0 || days > MOST_DAYS) return say({ error: "span" }, 400);
  const home = tz && knownZone(tz) ? tz : "America/Los_Angeles";

  const read = await Promise.all(list.map(async ({ link, name }) => {
    const id = mark(link);
    const got = await open(link);
    if (!("text" in got)) return { calendar: { id, name: name || "This calendar", state: got.state }, events: [] as CalEvent[] };
    try {
      const { name: now, events } = layOut(got.text, from, to, home);
      return { calendar: { id, name: now || name || "Calendar", state: "ok" as const }, events: events.map(e => ({ ...e, cal: id })) };
    } catch {
      return { calendar: { id, name: name || "This calendar", state: "down" as const }, events: [] as CalEvent[] };
    }
  }));

  const res = say({ connected: true, calendars: read.map(r => r.calendar), events: read.flatMap(r => r.events) });
  // The page asks for this once, as it opens, so a calendar in use never runs out.
  return q.get("renew") ? keep(res, list) : res;
}

export async function POST(req: NextRequest) {
  // a form on another site can post here, but it cannot call what it sends JSON
  if (!(req.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return say({ error: "link" }, 415);
  const body = await req.json().catch(() => null);
  const link = publishedLink(String(body?.link || ""));
  if (!link) return say({ error: "link" }, 400);

  const list = kept(req);
  const already = list.find(k => k.link === link);
  if (!already && list.length >= MOST) return say({ error: "full" }, 409);

  const got = await open(link);
  if (!("text" in got)) return say({ error: got.state }, got.state === "off" ? 404 : 502);
  let name = "";
  try {
    const today = new Date().toISOString().slice(0, 10);
    name = layOut(got.text, today, new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), "UTC").name.slice(0, 80);
  } catch { return say({ error: "link" }, 422); }

  return keep(say({ id: mark(link), name: name || "Calendar" }), already ? list.map(k => (k === already ? { link, name } : k)) : [...list, { link, name }]);
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  const list = kept(req);
  return keep(say({ ok: true }), list.filter(k => mark(k.link) !== id));
}
