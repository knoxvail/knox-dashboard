import {
  NOTION, STANDIN, json, preflight, notionHeaders, richText, bucketPages, pageFiles, itemFromPage,
  isBucketPage, readAdd, rowTitle, isImageType, linkName, type BucketItem,
} from "./shared";
import { isStandinUrl, standinAdd, standinList, standinReset, standinSetTrashed } from "./standin";

// The bucket, for Knox's board and Blake's page (kmvtesting.vercel.app/blake/
// calls it cross-origin, so every answer carries CORS headers).
//   GET                                   -> { items }  newest first
//   POST { action: "add", by, note?, files?, links? } -> { item }
//   POST { action: "remove", id }         -> { ok }  to Notion's trash
//   POST { action: "restore", id }        -> { ok }  back out of the trash
// Files are uploaded straight to the Blob store first (see ./blob), then
// named here by their Blob URL. /version is the cheap poll.

export const revalidate = 0;

export async function OPTIONS(req: Request) {
  return preflight(req);
}

export async function GET(req: Request) {
  if (STANDIN) return json(req, { items: await standinList(new URL(req.url).origin), standin: true });
  const token = process.env.NOTION_TOKEN;
  const dbId = process.env.NOTION_DB_ID;
  if (!token || !dbId) return json(req, { error: "not configured" }, 500);
  try {
    const pages = await bucketPages(token, dbId);
    // a failed block listing leaves that item without its files rather than
    // failing the whole bucket
    const items = await Promise.all(pages.map(async (p) => {
      let files: BucketItem["files"] = [];
      try { files = await pageFiles(token, p.id); } catch {}
      return itemFromPage(p, files);
    }));
    return json(req, { items: items.filter(Boolean) });
  } catch (e) {
    console.error("bucket GET", e);
    return json(req, { error: "notion" }, 502);
  }
}

export async function POST(req: Request) {
  let body: any;
  try { body = await req.json(); } catch { return json(req, { error: "bad json" }, 400); }
  const action = body?.action;
  const base = new URL(req.url).origin;

  if (action === "add") {
    const input = readAdd(body, (u) => STANDIN && isStandinUrl(u));
    if (typeof input === "string") return json(req, { error: input }, 400);
    if (STANDIN) return json(req, { item: await standinAdd(input, base) });

    const token = process.env.NOTION_TOKEN;
    const dbId = process.env.NOTION_DB_ID;
    if (!token || !dbId) return json(req, { error: "not configured" }, 500);
    const names = [...input.files.map((f) => f.name), ...input.links.map(linkName)];
    const children = [
      ...input.files.map((f) => isImageType(f.contentType)
        ? { object: "block", type: "image", image: { type: "external", external: { url: f.url }, caption: richText(f.name) } }
        : { object: "block", type: "file", file: { type: "external", external: { url: f.url }, caption: richText(f.name) } }),
      ...input.links.map((l) => ({ object: "block", type: "bookmark", bookmark: { url: l } })),
    ];
    try {
      const r = await fetch(`${NOTION}/pages`, {
        method: "POST",
        headers: notionHeaders(token),
        body: JSON.stringify({
          parent: { database_id: dbId },
          properties: {
            Name: { title: [{ text: { content: rowTitle(input.note, names) } }] },
            Dashboard: { select: { name: "Blake" } },
            Side: { select: { name: input.by } },
            Status: { status: { name: "Short Term" } },
            ...(input.note ? { Notes: { rich_text: richText(input.note) } } : {}),
          },
          children,
        }),
      });
      const page = await r.json();
      if (!r.ok) return json(req, { error: page?.message || "notion" }, r.status);
      // read the blocks back so the ids and names match what a GET returns
      let files: BucketItem["files"] = [];
      try { files = await pageFiles(token, page.id); } catch {}
      return json(req, { item: itemFromPage(page, files) });
    } catch (e) {
      console.error("bucket add", e);
      return json(req, { error: "add failed" }, 502);
    }
  }

  if (action === "remove" || action === "restore") {
    const id = String(body?.id || "");
    if (!/^[0-9a-f-]{32,36}$/i.test(id)) return json(req, { error: "id required" }, 400);
    const trashed = action === "remove";
    if (STANDIN) {
      return (await standinSetTrashed(id, trashed)) ? json(req, { ok: true }) : json(req, { error: "not in the bucket" }, 404);
    }
    const token = process.env.NOTION_TOKEN;
    if (!token) return json(req, { error: "not configured" }, 500);
    try {
      // only a bucket row can be moved, never any other page in the database
      const look = await fetch(`${NOTION}/pages/${id}`, { headers: notionHeaders(token), cache: "no-store" });
      const page = await look.json();
      if (!look.ok || !isBucketPage(page)) return json(req, { error: "not in the bucket" }, 404);
      const r = await fetch(`${NOTION}/pages/${id}`, {
        method: "PATCH",
        headers: notionHeaders(token),
        body: JSON.stringify({ archived: trashed }),
      });
      if (!r.ok) return json(req, { error: (await r.json())?.message || "notion" }, r.status);
      return json(req, { ok: true });
    } catch (e) {
      console.error("bucket move", e);
      return json(req, { error: "notion" }, 502);
    }
  }

  // local testing only: back to the sample items
  if (action === "standin-reset" && STANDIN) {
    await standinReset();
    return json(req, { ok: true });
  }

  return json(req, { error: "unknown action" }, 400);
}
