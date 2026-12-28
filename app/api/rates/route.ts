import { NextResponse } from "next/server";

// Two numbers for the top bar: the 10-year Treasury (the Treasury's daily
// par yield curve) and SOFR (the New York Fed). Both are public and need no
// key. Each is a percent with the date it was set for; a source that fails
// comes back null and the page leaves that number out. Cached for an hour,
// since both move once a business day.

export const revalidate = 3600;

type Rate = { value: number; asOf: string } | null;

const UA = { "User-Agent": "Mozilla/5.0 (compatible; dashboard-rates)" };

// "12/24/2026" -> "2026-12-24"
function isoFromUs(d: string): string {
  const [m, day, y] = d.split("/");
  return `${y}-${m.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

async function treasuryCsv(year: number): Promise<Rate> {
  const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  const r = await fetch(url, { headers: UA, next: { revalidate }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const lines = (await r.text()).trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const head = lines[0].split(",").map((h) => h.replace(/"/g, "").trim());
  const col = head.indexOf("10 Yr");
  if (col < 0) return null;
  // newest first; take the first row that has a 10-year figure
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const value = Number(cells[col]);
    if (cells[0] && Number.isFinite(value) && cells[col] !== "") return { value, asOf: isoFromUs(cells[0].replace(/"/g, "")) };
  }
  return null;
}

async function tenYear(): Promise<Rate> {
  const year = new Date().getUTCFullYear();
  // the first days of January have no rows yet, so fall back a year
  return (await treasuryCsv(year)) ?? (await treasuryCsv(year - 1));
}

async function sofr(): Promise<Rate> {
  const r = await fetch("https://markets.newyorkfed.org/api/rates/secured/sofr/last/1.json", {
    headers: UA, next: { revalidate }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return null;
  const d = await r.json();
  const row = d?.refRates?.[0];
  const value = Number(row?.percentRate);
  return row?.effectiveDate && Number.isFinite(value) ? { value, asOf: String(row.effectiveDate) } : null;
}

export async function GET() {
  const [t, s] = await Promise.allSettled([tenYear(), sofr()]);
  return NextResponse.json({
    tenYear: t.status === "fulfilled" ? t.value : null,
    sofr: s.status === "fulfilled" ? s.value : null,
  });
}
