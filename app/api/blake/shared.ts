import { NextResponse } from "next/server";

// The bucket: one shared place where Knox and Blake leave files, links and
// short notes for each other. Every item is a row in the tasks database
// marked Dashboard = "Blake" (so it never lands in Knox's own queue); Side
// says who put it in (K = Knox, from his board; B = Blake, from his page at
// kmvtesting.vercel.app/blake/). The optional line lives in Notes, and the
// files and links are file, image and bookmark blocks in the page body.
// Items have no status: they stay until one of them removes it, which moves
// the row to Notion's trash. Older rows from the earlier ask-and-answer list
// read the same way: an ask with nothing attached becomes a note.

export const NOTION = "https://api.notion.com/v1";
export type Side = "B" | "K";

const ALLOWED_ORIGINS = new Set([
  "https://kmvtesting.vercel.app",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:3000",
]);

// local testing with the stand-in store (never on Vercel): any localhost page
export const STANDIN = process.env.BUCKET_STANDIN === "1" && !process.env.VERCEL;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const ok = ALLOWED_ORIGINS.has(origin) || (STANDIN && LOCAL_ORIGIN.test(origin));
  const allow = ok ? origin : "https://kmvtesting.vercel.app";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: corsHeaders(req) });
}

export function preflight(req: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

export function notionHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Notion-Version": "2022-06-28",
    "Content-Type": "application/json",
  };
}

// Notion caps a rich_text chunk at 2000 chars
export function richText(s: string) {
  const parts = s.match(/[\s\S]{1,2000}/g) || [];
  return parts.map((p) => ({ type: "text", text: { content: p } }));
}

const plain = (rt: any): string => (Array.isArray(rt) ? rt.map((t: any) => t.plain_text).join("") : "");

// the old "Files from Knox" holder page (Type = "Files"); it is not an item
export function isFilesHolder(page: any): boolean {
  return (page?.properties as any)?.["Type"]?.select?.name === "Files";
}

export function isBucketPage(page: any): boolean {
  return (page?.properties as any)?.["Dashboard"]?.select?.name === "Blake" && !isFilesHolder(page);
}

export type BucketFile = { id: string; name: string; url: string; kind: "image" | "file" | "link" };
export type BucketItem = { id: string; by: Side; note: string; files: BucketFile[]; created: string };

// a page's attachments: image and file blocks, plus bookmark blocks for links
function fileFromBlock(b: any): BucketFile | null {
  if (b.type === "bookmark" || b.type === "embed") {
    const href = b[b.type]?.url || "";
    if (!href) return null;
    let name = plain(b[b.type]?.caption) || "";
    if (!name) name = linkName(href);
    return { id: b.id, name: name.slice(0, 120), url: href, kind: "link" };
  }
  if (b.type !== "image" && b.type !== "file") return null;
  const inner = b[b.type] || {};
  const href = inner.file?.url || inner.external?.url || "";
  if (!href) return null;
  let name = plain(inner.caption) || inner.name || "";
  if (!name) {
    try { name = decodeURIComponent(new URL(href).pathname.split("/").pop() || ""); } catch { name = "file"; }
  }
  return { id: b.id, name, url: href, kind: b.type === "image" ? "image" : "file" };
}

export function linkName(href: string): string {
  try {
    const u = new URL(href);
    return (u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "") + (u.search || "")).slice(0, 120);
  } catch {
    return href.slice(0, 120);
  }
}

async function* childBlocks(token: string, pageId: string) {
  let cursor: string | undefined;
  do {
    const url = new URL(`${NOTION}/blocks/${pageId}/children`);
    url.searchParams.set("page_size", "100");
    if (cursor) url.searchParams.set("start_cursor", cursor);
    const r = await fetch(url, { headers: notionHeaders(token), cache: "no-store" });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.message || `notion ${r.status}`);
    for (const b of d.results || []) yield b;
    cursor = d.has_more ? d.next_cursor : undefined;
  } while (cursor);
}

export async function pageFiles(token: string, pageId: string): Promise<BucketFile[]> {
  const out: BucketFile[] = [];
  for await (const b of childBlocks(token, pageId)) {
    const f = fileFromBlock(b);
    if (f) out.push(f);
  }
  return out;
}

// The line shown with an item. A bucket row keeps the whole line in Notes
// and its first stretch as the title, so Notes alone is the line. An older
// ask kept a headline as the title and details in Notes: it reads as the
// headline, then the details. A row with no Notes and nothing attached
// shows its title, so it reads as a note from whoever wrote it.
export function itemFromPage(page: any, files: BucketFile[]): BucketItem | null {
  const titleProp = Object.values(page.properties || {}).find((p: any) => p.type === "title") as any;
  const title = plain(titleProp?.title).trim();
  const notes = plain((page.properties as any)?.["Notes"]?.rich_text).trim();
  // A bucket row keeps its whole line in Notes, so Notes starts with the
  // title. Rows from before the Bucket kept other text there (planning
  // notes that were never the item's own), so they show their title only.
  // A row of files with no line has a title made from the file names,
  // which is not shown as a note.
  const head = title.replace(/…$/, "");
  const named = rowTitle("", files.map((f) => f.name));
  const note = notes && notes.startsWith(head)
    ? notes
    : (files.length && !notes && title === named ? "" : title);
  if (!note && !files.length) return null;
  const by: Side = (page.properties as any)?.["Side"]?.select?.name === "K" ? "K" : "B";
  return { id: page.id, by, note, files, created: page.created_time || "" };
}

// every bucket row, newest first
export async function bucketPages(token: string, dbId: string): Promise<any[]> {
  const pages: any[] = [];
  let cursor: string | undefined;
  do {
    const r = await fetch(`${NOTION}/databases/${dbId}/query`, {
      method: "POST",
      headers: notionHeaders(token),
      body: JSON.stringify({
        filter: { property: "Dashboard", select: { equals: "Blake" } },
        sorts: [{ timestamp: "created_time", direction: "descending" }],
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
      cache: "no-store",
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.message || `notion ${r.status}`);
    for (const p of d.results || []) if (isBucketPage(p)) pages.push(p);
    cursor = d.has_more ? d.next_cursor : undefined;
  } while (cursor);
  return pages;
}

// The title Notion shows for a row: the line, or what was dropped
export function rowTitle(note: string, names: string[]): string {
  const line = note.split("\n")[0].trim();
  if (line) return line.length > 200 ? line.slice(0, 199) + "…" : line;
  if (!names.length) return "Note";
  const first = names[0].slice(0, 160);
  return names.length > 1 ? `${first} and ${names.length - 1} more` : first;
}

// what an add call carries, checked and trimmed
export type AddInput = { by: Side; note: string; files: { url: string; name: string; contentType: string }[]; links: string[] };
const BLOB_HOSTS = /\.(public\.blob\.vercel-storage\.com|vercel-storage\.com)$/i;
export const MAX_NOTE = 2000;
export const MAX_ATTACHMENTS = 20;

export function readAdd(body: any, isStandinUrl: (u: URL) => boolean): AddInput | string {
  const by: Side = body?.by === "K" ? "K" : body?.by === "B" ? "B" : ("" as Side);
  if (!by) return "by must be K or B";
  const note = String(body?.note || "").replace(/\r\n?/g, "\n").trim();
  if (note.length > MAX_NOTE) return `the note is over ${MAX_NOTE} characters`;
  const rawFiles = Array.isArray(body?.files) ? body.files : [];
  const rawLinks = Array.isArray(body?.links) ? body.links : [];
  if (rawFiles.length + rawLinks.length > MAX_ATTACHMENTS) return `at most ${MAX_ATTACHMENTS} files and links at once`;
  const files: AddInput["files"] = [];
  for (const f of rawFiles) {
    let u: URL | null = null;
    try { u = new URL(String(f?.url || "")); } catch {}
    if (!u || !(u.protocol === "https:" && BLOB_HOSTS.test(u.hostname)) && !isStandinUrl(u)) return "each file must be an uploaded Blob link";
    const name = String(f?.name || "").trim().slice(0, 120) || "file";
    files.push({ url: u.toString(), name, contentType: String(f?.contentType || "").slice(0, 100) });
  }
  const links: string[] = [];
  for (const l of rawLinks) {
    const s = String(l || "").trim();
    let ok = false;
    try { ok = /^https?:$/.test(new URL(s).protocol); } catch {}
    if (!ok) return "links must be http(s) addresses";
    links.push(s.slice(0, 2000));
  }
  if (!note && !files.length && !links.length) return "add a note, a file or a link";
  return { by, note, files, links };
}

export const isImageType = (t: string) => /^image\/(png|jpe?g|gif|webp|svg\+xml)$/i.test(t);
