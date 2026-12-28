import { STANDIN, corsHeaders, json, preflight } from "../shared";
import { standinReadUpload, standinSaveUpload } from "../standin";

// Local testing only (BUCKET_STANDIN=1): stands in for the Blob store.
//   POST ?name=<file name>  raw file bytes in the body -> { url, name, contentType }
//   GET  ?file=<id>         the file back
// Answers 404 everywhere else, including on Vercel.

export const revalidate = 0;
const MAX_BYTES = 50 * 1024 * 1024;

export async function OPTIONS(req: Request) {
  return preflight(req);
}

export async function POST(req: Request) {
  if (!STANDIN) return json(req, { error: "not found" }, 404);
  const name = new URL(req.url).searchParams.get("name") || "file";
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES) return json(req, { error: "too big for the stand-in" }, 413);
  const contentType = req.headers.get("content-type") || "application/octet-stream";
  return json(req, await standinSaveUpload(bytes, name, contentType, new URL(req.url).origin));
}

export async function GET(req: Request) {
  if (!STANDIN) return json(req, { error: "not found" }, 404);
  const got = await standinReadUpload(new URL(req.url).searchParams.get("file") || "");
  if (!got) return json(req, { error: "not found" }, 404);
  return new Response(new Uint8Array(got.bytes), {
    headers: {
      "Content-Type": got.up.contentType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(got.up.name)}`,
      ...corsHeaders(req),
    },
  });
}
