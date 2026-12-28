import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isImageType, linkName, type AddInput, type BucketItem } from "./shared";

// Local testing only (BUCKET_STANDIN=1 in .env.local, never on Vercel): the
// bucket reads and writes a small JSON store in the system temp folder
// instead of Notion, so nothing a test does can reach the real bucket or
// Blake's page. Uploads land in the same folder and are served back by
// /api/blake/standin. Every sample item is made up.

const DIR = path.join(os.tmpdir(), "knox-bucket-standin");
const STORE = path.join(DIR, "store.json");
const FILES = path.join(DIR, "files");

type Stored = BucketItem & { trashed?: boolean };
type Upload = { id: string; name: string; contentType: string };
type Store = { items: Stored[]; uploads: Upload[] };

// a plain grey picture, so the sample image has something to show
const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#8a8f98"/></svg>`;

async function load(): Promise<Store> {
  try {
    return JSON.parse(await fs.readFile(STORE, "utf8")) as Store;
  } catch {
    return seed();
  }
}

async function save(s: Store) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(STORE, JSON.stringify(s, null, 2));
}

async function seed(): Promise<Store> {
  await fs.mkdir(FILES, { recursive: true });
  const text: Upload = { id: randomUUID(), name: "Sample notes.txt", contentType: "text/plain" };
  const pic: Upload = { id: randomUUID(), name: "Sample picture.svg", contentType: "image/svg+xml" };
  await fs.writeFile(path.join(FILES, text.id), "Made-up sample file for testing the bucket.\n");
  await fs.writeFile(path.join(FILES, pic.id), SAMPLE_SVG);
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const s: Store = {
    uploads: [text, pic],
    items: [
      { id: randomUUID(), by: "B", note: "Here is the photo from the walk-through.", files: [{ id: randomUUID(), name: pic.name, url: `standin:${pic.id}`, kind: "image" }], created: ago(2) },
      { id: randomUUID(), by: "K", note: "", files: [{ id: randomUUID(), name: text.name, url: `standin:${text.id}`, kind: "file" }], created: ago(26) },
      { id: randomUUID(), by: "K", note: "Worth a read before Thursday.", files: [{ id: randomUUID(), name: "example.com/report", url: "https://example.com/report", kind: "link" }], created: ago(50) },
      { id: randomUUID(), by: "B", note: "Can you send me the latest numbers when you have them?", files: [], created: ago(75) },
    ],
  };
  await save(s);
  return s;
}

// stored file URLs are "standin:<id>"; callers get a real URL on this server
function publicItem(it: Stored, base: string): BucketItem {
  const { trashed, ...rest } = it;
  void trashed;
  return {
    ...rest,
    files: it.files.map((f) => (f.url.startsWith("standin:") ? { ...f, url: `${base}/api/blake/standin?file=${f.url.slice(8)}` } : f)),
  };
}

export function isStandinUrl(u: URL): boolean {
  return /^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.pathname === "/api/blake/standin" && !!u.searchParams.get("file");
}

export async function standinList(base: string): Promise<BucketItem[]> {
  const s = await load();
  return s.items
    .filter((i) => !i.trashed)
    .sort((a, b) => b.created.localeCompare(a.created))
    .map((i) => publicItem(i, base));
}

export async function standinVersion(): Promise<string> {
  const s = await load();
  const live = s.items.filter((i) => !i.trashed).map((i) => i.id).sort().join("|");
  let h = 2166136261;
  for (const ch of live) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return `standin-${h.toString(16)}`;
}

export async function standinAdd(input: AddInput, base: string): Promise<BucketItem> {
  const s = await load();
  const files = [
    ...input.files.map((f) => {
      const fileId = new URL(f.url).searchParams.get("file") || "";
      return { id: randomUUID(), name: f.name, url: `standin:${fileId}`, kind: (isImageType(f.contentType) ? "image" : "file") as "image" | "file" };
    }),
    ...input.links.map((l) => ({ id: randomUUID(), name: linkName(l), url: l, kind: "link" as const })),
  ];
  const item: Stored = { id: randomUUID(), by: input.by, note: input.note, files, created: new Date().toISOString() };
  s.items.push(item);
  await save(s);
  return publicItem(item, base);
}

export async function standinSetTrashed(id: string, trashed: boolean): Promise<boolean> {
  const s = await load();
  const it = s.items.find((i) => i.id === id);
  if (!it) return false;
  it.trashed = trashed;
  await save(s);
  return true;
}

export async function standinSaveUpload(bytes: Buffer, name: string, contentType: string, base: string) {
  const s = await load();
  const up: Upload = { id: randomUUID(), name: name.slice(0, 120) || "file", contentType: contentType || "application/octet-stream" };
  await fs.mkdir(FILES, { recursive: true });
  await fs.writeFile(path.join(FILES, up.id), bytes);
  s.uploads.push(up);
  await save(s);
  return { url: `${base}/api/blake/standin?file=${up.id}`, name: up.name, contentType: up.contentType };
}

export async function standinReadUpload(id: string): Promise<{ bytes: Buffer; up: Upload } | null> {
  const s = await load();
  const up = s.uploads.find((u) => u.id === id);
  if (!up) return null;
  try {
    return { bytes: await fs.readFile(path.join(FILES, up.id)), up };
  } catch {
    return null;
  }
}

// back to the made-up sample items, and every test upload deleted
export async function standinReset(): Promise<void> {
  await fs.rm(DIR, { recursive: true, force: true });
  await seed();
}
