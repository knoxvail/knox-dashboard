import { NextResponse } from "next/server";
import { isFilesHolder } from "../blake/shared";

export const revalidate = 0;
export const maxDuration = 60; // a mark can cover the whole map, and Notion takes the rows a few at a time

// Notion takes at most 2,000 characters in one piece of text, so longer text is
// sent in pieces (never split inside an emoji). The reads below join them again.
const textOf = (prop: any): string => (prop?.rich_text || []).map((t: any) => t.plain_text).join("");
// Where Knox has put a row himself: the line of its Scratch that reads
// "Goal: its name", or "Goal: none". Inside a project it reads "Goal: its name
// #its id", since projects get renamed. Whatever else he wrote there is left alone.
const GOAL_LINE = /^goal:[ \t]*(.*\S)[ \t]*$/i;
const placedUnder = (scratch: string) => scratch.split("\n").map(line => GOAL_LINE.exec(line)?.[1]).find(Boolean) || "";
const unplaced = (scratch: string) => scratch.split("\n").filter(line => !GOAL_LINE.test(line)).join("\n").trim();
const inPieces = (text: string) =>
  (text.match(/[\s\S]{1,2000}(?![\uDC00-\uDFFF])/g) || []).map((content) => ({ type: "text", text: { content } }));

// One step of a project, as Notion keeps it. High priority is its colour, orange,
// which is how it reads there too, and one coloured orange there is one here.
const toDo = (text: string, checked = false, priority = false) =>
  ({ type: "to_do", to_do: { rich_text: inPieces(text), checked, ...(priority ? { color: "orange" } : {}) } });

// A project's checklist items are stored as to_do blocks inside its Notion page.
// Notion pages don't expose a child count, so we fetch each project's children to
// show item counts and the hover preview. Errors are swallowed to [] so one bad
// project never fails the whole tasks GET.
async function fetchChecklist(token: string, pageId: string): Promise<{ id: string; text: string; checked: boolean; priority: boolean }[]> {
  const headers = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" };
  const items: { id: string; text: string; checked: boolean; priority: boolean }[] = [];
  try {
    let cursor: string | undefined;
    // page through ALL children (a page may hold >100 blocks) accumulating to_dos
    do {
      const url = new URL(`https://api.notion.com/v1/blocks/${pageId}/children`);
      url.searchParams.set("page_size", "100");
      if (cursor) url.searchParams.set("start_cursor", cursor);

      let r = await fetch(url, { headers, cache: "no-store" });
      // one polite retry if rate-limited, so a burst doesn't blank a checklist
      if (r.status === 429) {
        const wait = (Number(r.headers.get("retry-after")) || 1) * 1000;
        await new Promise((res) => setTimeout(res, Math.min(wait, 3000)));
        r = await fetch(url, { headers, cache: "no-store" });
      }
      if (!r.ok) {
        // log the failure instead of masking a permission/rate error as "empty"
        console.error(`fetchChecklist ${pageId} -> ${r.status}`);
        return items;
      }
      const d = await r.json();
      for (const b of (d.results || [])) {
        if (b.type === "to_do") {
          items.push({
            id: b.id,
            text: (b.to_do?.rich_text || []).map((t: any) => t.plain_text).join(""),
            checked: !!b.to_do?.checked,
            priority: /^orange/.test(b.to_do?.color || ""),
          });
        }
      }
      cursor = d.has_more ? d.next_cursor : undefined;
    } while (cursor);
    return items;
  } catch (e) {
    console.error(`fetchChecklist ${pageId} error`, e);
    return items;
  }
}

// Read an action item's page BODY as its plan. Cowork writes a normal Notion
// page (headings, paragraphs, bullets, to-dos) and we flatten it to the same
// "# heading / * bullet / text" shape the dashboard's notes renderer speaks, so
// the plan reads well both here and in Notion.
async function fetchPlan(token: string, pageId: string): Promise<string> {
  const headers = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" };
  const lines: string[] = [];
  try {
    let cursor: string | undefined;
    do {
      const url = new URL(`https://api.notion.com/v1/blocks/${pageId}/children`);
      url.searchParams.set("page_size", "100");
      if (cursor) url.searchParams.set("start_cursor", cursor);
      const r = await fetch(url, { headers, cache: "no-store" });
      if (!r.ok) return lines.join("\n");
      const d = await r.json();
      for (const b of (d.results || [])) {
        const rich = b[b.type]?.rich_text;
        const text = Array.isArray(rich) ? rich.map((t: any) => t.plain_text).join("") : "";
        if (!text.trim()) continue;
        if (b.type.startsWith("heading_")) lines.push(`# ${text}`);
        else if (b.type === "bulleted_list_item" || b.type === "numbered_list_item" || b.type === "to_do") lines.push(`* ${text}`);
        else if (b.type === "paragraph" || b.type === "quote" || b.type === "callout") lines.push(text);
      }
      cursor = d.has_more ? d.next_cursor : undefined;
    } while (cursor);
  } catch {}
  return lines.join("\n");
}

export async function GET() {
  const token = process.env.NOTION_TOKEN;
  const dbId = process.env.NOTION_DB_ID;
  if (!token || !dbId) return NextResponse.json({ shortTerm: [], longTerm: [], clients: [] });

  try {
    // Paginate the whole database. A single page_size:50 read sorted
    // oldest-first meant that once the DB passed 50 live rows, the NEWEST rows
    // silently vanished from the board — fresh tasks looked like they were
    // never created.
    const allResults: any[] = [];
    let startCursor: string | undefined;
    do {
      const res = await fetch(`https://api.notion.com/v1/databases/${dbId}/query`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sorts: [{ timestamp: "created_time", direction: "ascending" }],
          page_size: 100,
          ...(startCursor ? { start_cursor: startCursor } : {}),
        }),
        cache: "no-store",
      });
      const page = await res.json();
      // A failed read has to say so. Answering with empty lists wiped the board,
      // and now the copy the board keeps on the device, until the next read.
      if (!res.ok) return NextResponse.json({ error: "Notion did not answer", status: res.status }, { status: 502 });
      allResults.push(...(page.results || []));
      startCursor = page.has_more ? page.next_cursor : undefined;
    } while (startCursor);
    const data = { results: allResults };

    const shortTerm: { id: string; title: string; priority: boolean; order: number | null; notes: string; links: string; under: string }[] = [];
    const longTerm: { id: string; title: string; priority: boolean; order: number | null; notes: string; links: string; under: string }[] = [];
    const clients: { id: string; title: string; order: number | null; notes: string; rating: number | null }[] = [];
    // today's action items, written by the Cowork routine (Type = "Action").
    // `status` is carried so a finished item can be un-finished back to where it
    // was, and `done` is what makes it render crossed off instead of disappearing.
    const actionPages: { id: string; title: string; order: number | null; notes: string; links: string; scratch: string; status: string; done: boolean; under: string; priority: boolean }[] = [];
    // big goals (Type = "Goal"): Notes is the morning routine's word on how each
    // is going, and Scratch is Knox's own line for what finished means
    const goals: { id: string; title: string; order: number | null; notes: string; finish: string; under: string; priority: boolean }[] = [];
    // the daily one-liner on how everything fits together (Type = "Brief"),
    // rewritten by the morning routine; the banner renders it verbatim
    let brief = "";

    (data.results || []).forEach((page: any) => {
      const titleProp = Object.values(page.properties).find((p: any) => p.type === "title") as any;
      const title = titleProp?.title?.map((t: any) => t.plain_text).join("") || "";
      if (!title) return;

      // the bucket Knox shares with Blake (Dashboard = "Blake") has its own
      // route, /api/blake; its rows, and the old files holder page, never
      // land in Knox's own buckets whatever their Status or Type
      if ((page.properties as any)["Dashboard"]?.select?.name === "Blake" || isFilesHolder(page)) return;

      // manual-reorder position (null until the user drags something) + notes
      const order = (page.properties as any)["Order"]?.number ?? null;
      const notes = ((page.properties as any)["Notes"]?.rich_text || []).map((t: any) => t.plain_text).join("");
      // saved reference links, one per line as "label|url"
      const links = ((page.properties as any)["Links"]?.rich_text || []).map((t: any) => t.plain_text).join("");

      const priority = !!(page.properties as any)["Priority"]?.checkbox;

      // Clients are tagged with the Type select (status options can't be
      // created via the API, but select options can)
      const typeProp = (page.properties as any)["Type"];
      if (typeProp?.select?.name === "Client") {
        const rating = (page.properties as any)["Rating"]?.number ?? null;
        clients.push({ id: page.id, title, order, notes, rating });
        return;
      }
      if (typeProp?.select?.name === "Action") {
        // Action rows are selected by Type alone, so a Complete one still comes
        // back here — that's what lets a finished item stay on the board.
        // `links` rides along so the Today cards can render link chips.
        const actionStatus =
          (Object.values(page.properties).find((p: any) => p.type === "status") as any)?.status?.name || "";
        // scratch = Knox's own notes on the item; Notes stays the routine's why-line
        const scratch = textOf((page.properties as any)["Scratch"]);
        actionPages.push({ id: page.id, title, order, notes, links, scratch, status: actionStatus, done: actionStatus === "Complete", under: placedUnder(scratch), priority });
        return;
      }
      if (typeProp?.select?.name === "Goal") {
        const scratch = textOf((page.properties as any)["Scratch"]);
        goals.push({ id: page.id, title, order, notes, finish: unplaced(scratch), under: placedUnder(scratch), priority });
        return;
      }
      if (typeProp?.select?.name === "Brief") {
        if (!brief) brief = notes; // one Brief row; first wins if there are strays
        return;
      }

      const statusProp = Object.values(page.properties).find((p: any) => p.type === "status") as any;
      const status = statusProp?.status?.name || "";

      const under = placedUnder(textOf((page.properties as any)["Scratch"]));
      if (status === "Short Term") shortTerm.push({ id: page.id, title, priority, order, notes, links, under });
      else if (status === "Long Term") longTerm.push({ id: page.id, title, priority, order, notes, links, under });
    });

    // enrich Short Term and Long Term with their checklists (child to_do blocks)
    // so items persist when a task moves between the two lists. Promise.all keeps
    // wall-time to ~one round trip for a handful of tasks.
    const [longTermFull, shortTermFull, actions] = await Promise.all([
      Promise.all(longTerm.map(async (p) => ({ ...p, items: await fetchChecklist(token, p.id) }))),
      Promise.all(shortTerm.map(async (t) => ({ ...t, items: await fetchChecklist(token, t.id) }))),
      // the plan lives in each action's page body (written by the Cowork routine)
      Promise.all(actionPages.map(async (a) => ({ ...a, plan: await fetchPlan(token, a.id) }))),
    ]);


    return NextResponse.json({ shortTerm: shortTermFull, longTerm: longTermFull, clients, actions, goals: goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity)), brief });
  } catch {
    return NextResponse.json({ error: "Could not read the board" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const token = process.env.NOTION_TOKEN;
  if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });

  try {
    const body = await request.json();
    const { id, title, status, action } = body;

    // Handle moving a task between Short Term and Long Term (status change)
    if (action === "move") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });
      if (status !== "Short Term" && status !== "Long Term") {
        return NextResponse.json({ error: "Invalid status" }, { status: 400 });
      }

      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          properties: { Status: { status: { name: status } } },
        }),
      });

      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }

      return NextResponse.json({ success: true });
    }

    // Tag or un-tag a row as a Today action item. Tagging pulls a task onto the
    // Today board (Type = "Action"); un-tagging drops it back to wherever its
    // Status already points. Order positions it in the three slots.
    if (action === "setActionTag") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });
      const props: Record<string, unknown> = {
        Type: { select: body.tagged ? { name: "Action" } : null },
      };
      if (typeof body.order === "number") props.Order = { number: body.order };
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ properties: props }),
      });
      if (!notionRes.ok) {
        return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      }
      return NextResponse.json({ success: true });
    }

    // Finish (or un-finish) a Today action item. Deliberately NOT an archive:
    // archiving drops the row out of the GET, and these have to stay on the board
    // crossed off but still readable. Type stays "Action" so it keeps rendering;
    // the morning routine is what clears Type and rotates the list.
    if (action === "setActionDone") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });
      // undo restores whatever status the row had before it was finished
      const next = body.done ? "Complete" : (status === "Long Term" ? "Long Term" : "Short Term");
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ properties: { Status: { status: { name: next } } } }),
      });
      if (!notionRes.ok) {
        return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      }
      return NextResponse.json({ success: true, status: next });
    }

    // Handle task completion (archive)
    if (action === "complete") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });

      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ archived: true }),
      });

      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }

      return NextResponse.json({ success: true });
    }

    // Restore (un-archive) a page — used by Undo
    if (action === "restore") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ archived: false }),
      });
      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }
      return NextResponse.json({ success: true });
    }

    // Handle task update (edit)
    if (action === "update") {
      if (!id || !title) {
        return NextResponse.json({ error: "Missing id or title" }, { status: 400 });
      }

      if (typeof title !== "string" || title.trim().length === 0) {
        return NextResponse.json({ error: "Invalid title" }, { status: 400 });
      }

      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          properties: {
            Name: {
              title: [{ text: { content: title.trim() } }],
            },
          },
        }),
      });

      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }

      return NextResponse.json({ success: true });
    }

    // ----- Checklist items (to_do blocks inside a project's page) -----

    // Add a checklist item to a project (projectId = Notion PAGE id)
    if (action === "addChecklistItem") {
      const { projectId, text } = body;
      if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
      if (typeof text !== "string" || text.trim().length === 0) {
        return NextResponse.json({ error: "Invalid text" }, { status: 400 });
      }

      const notionRes = await fetch(`https://api.notion.com/v1/blocks/${projectId}/children`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ children: [toDo(text.trim(), !!body.checked, !!body.priority)] }),
      });

      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }

      // return the real block id so the client can swap out its temp id
      const j = await notionRes.json();
      const blockId = j.results?.[0]?.id;
      return NextResponse.json({ success: true, item: { id: blockId, text: text.trim(), checked: false } });
    }

    // Delete (archive) a checklist item (itemId = Notion BLOCK id)
    if (action === "deleteChecklistItem") {
      const { itemId } = body;
      if (!itemId) return NextResponse.json({ error: "Missing itemId" }, { status: 400 });

      const notionRes = await fetch(`https://api.notion.com/v1/blocks/${itemId}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
        },
      });

      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }

      return NextResponse.json({ success: true, id: itemId });
    }

    // Rename and/or check off a checklist item (itemId = Notion BLOCK id).
    // Checking keeps the block in place — progress is checked/total, so the
    // denominator has to survive completion (deleting was the old "done").
    if (action === "updateChecklistItem") {
      const { itemId, text } = body;
      if (!itemId) return NextResponse.json({ error: "Missing itemId" }, { status: 400 });
      const hasText = typeof text === "string" && text.trim().length > 0;
      const hasChecked = typeof body.checked === "boolean";
      if (!hasText && !hasChecked) {
        return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
      }
      const todo: Record<string, unknown> = {};
      if (hasText) todo.rich_text = inPieces(text.trim());
      if (hasChecked) todo.checked = body.checked;
      const notionRes = await fetch(`https://api.notion.com/v1/blocks/${itemId}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ to_do: todo }),
      });
      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }
      return NextResponse.json({ success: true, item: { id: itemId, ...(hasText ? { text: text.trim() } : {}), ...(hasChecked ? { checked: body.checked } : {}) } });
    }

    // Flag/unflag a task as high priority (Priority checkbox on the page)
    if (action === "setPriority") {
      if (!id) return NextResponse.json({ error: "Missing task id" }, { status: 400 });
      if (typeof body.priority !== "boolean") {
        return NextResponse.json({ error: "Invalid priority" }, { status: 400 });
      }
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ properties: { Priority: { checkbox: body.priority } } }),
      });
      if (!notionRes.ok) {
        const err = await notionRes.json();
        return NextResponse.json({ error: err }, { status: notionRes.status });
      }
      return NextResponse.json({ success: true });
    }

    // Mark rows and steps high priority, or take the mark off. One press on the map
    // covers a dot and all it holds, so they come together: three at a time, which is
    // the pace Notion asks for, and the ones that did not take are named.
    if (action === "setMarks") {
      const { pages = [], steps = [], on } = body;
      const ids = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && /^[\w-]{1,64}$/.test(x));
      if (typeof on !== "boolean" || !ids(pages) || !ids(steps)) return NextResponse.json({ error: "Invalid marks" }, { status: 400 });
      const jobs = [
        ...pages.map((pid) => ({ id: pid, at: `pages/${pid}`, body: { properties: { Priority: { checkbox: on } } } })),
        ...steps.map((bid) => ({ id: bid, at: `blocks/${bid}`, body: { to_do: { color: on ? "orange" : "default" } } })),
      ];
      const failed: string[] = [];
      const send = async (job: (typeof jobs)[number]) => {
        for (let turn = 0; turn < 3; turn++) {
          const r = await fetch(`https://api.notion.com/v1/${job.at}`, {
            method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" }, body: JSON.stringify(job.body),
          }).catch(() => null);
          if (r?.ok) return true;
          if (r && ![409, 429].includes(r.status) && r.status < 500) return false; // refused: asking again won't change that
          if (turn < 2) await new Promise((res) => setTimeout(res, Math.min((Number(r?.headers.get("retry-after")) || 1) * 1000, 3000)));
        }
        return false;
      };
      await Promise.all([0, 1, 2].map(async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) if (!(await send(job))) failed.push(job.id);
      }));
      return NextResponse.json({ success: !failed.length, failed });
    }

    // Merge one task/project INTO another: append the source's title (and its
    // checklist items) as to_do blocks in the target page, then archive the source.
    if (action === "mergeInto") {
      const { targetId, sourceId, title, items } = body;
      if (!targetId || !sourceId) {
        return NextResponse.json({ error: "Missing targetId or sourceId" }, { status: 400 });
      }

      const children = [
        toDo(String(title || "Untitled"), false, !!body.priority),
        ...(Array.isArray(items) ? items : []).map((it: any) => toDo(String(it?.text || ""), !!it?.checked, !!it?.priority)),
      ];

      const appendRes = await fetch(`https://api.notion.com/v1/blocks/${targetId}/children`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ children }),
      });
      if (!appendRes.ok) {
        const err = await appendRes.json();
        return NextResponse.json({ error: err }, { status: appendRes.status });
      }
      const appendJson = await appendRes.json();
      const appendedIds = (appendJson.results || []).map((b: any) => b.id);

      // archive the now-merged source page
      const archiveRes = await fetch(`https://api.notion.com/v1/pages/${sourceId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true }),
      });
      if (!archiveRes.ok) {
        const err = await archiveRes.json();
        return NextResponse.json({ error: err, appended: true }, { status: archiveRes.status });
      }

      // return the appended block ids so an Undo can remove them again
      return NextResponse.json({ success: true, appendedIds });
    }

    // Undo a merge: restore the archived source page and delete the blocks that
    // were appended to the target.
    if (action === "unmerge") {
      const { sourceId, blockIds } = body;
      if (!sourceId) return NextResponse.json({ error: "Missing sourceId" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      await fetch(`https://api.notion.com/v1/pages/${sourceId}`, {
        method: "PATCH", headers: H, body: JSON.stringify({ archived: false }),
      }).catch(() => {});
      if (Array.isArray(blockIds)) {
        await Promise.all(blockIds.map((bid: string) =>
          fetch(`https://api.notion.com/v1/blocks/${bid}`, {
            method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" },
          }).catch(() => {})
        ));
      }
      return NextResponse.json({ success: true });
    }

    // Ensure the tasks DB has the "Order" number property (persists manual
    // reordering), the "Notes" rich-text property (per-client notes), and the
    // "Rating" number property (client 1–5 priority). Idempotent.
    if (action === "ensureOrderField") {
      const dbId = process.env.NOTION_DB_ID;
      if (!dbId) return NextResponse.json({ error: "No db" }, { status: 500 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const dbRes = await fetch(`https://api.notion.com/v1/databases/${dbId}`, { headers: H, cache: "no-store" });
      if (!dbRes.ok) return NextResponse.json({ error: await dbRes.json() }, { status: dbRes.status });
      const db = await dbRes.json();
      const missing: Record<string, unknown> = {};
      if (!db.properties?.Order) missing.Order = { number: {} };
      if (!db.properties?.Notes) missing.Notes = { rich_text: {} };
      if (!db.properties?.Rating) missing.Rating = { number: {} };
      if (!db.properties?.Links) missing.Links = { rich_text: {} };
      if (!db.properties?.Scratch) missing.Scratch = { rich_text: {} }; // personal notes on Today items, separate from the routine's why-line
      if (Object.keys(missing).length === 0) return NextResponse.json({ success: true, existed: true });
      const patch = await fetch(`https://api.notion.com/v1/databases/${dbId}`, {
        method: "PATCH", headers: H, body: JSON.stringify({ properties: missing }),
      });
      if (!patch.ok) return NextResponse.json({ error: await patch.json() }, { status: patch.status });
      return NextResponse.json({ success: true, created: Object.keys(missing) });
    }

    // Persist a manual reorder: write Order = index for each page id in `ids`.
    if (action === "reorderTasks") {
      const { ids } = body;
      if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: "Missing ids" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const results = await Promise.all(ids.map((pid: string, i: number) =>
        fetch(`https://api.notion.com/v1/pages/${pid}`, {
          method: "PATCH", headers: H, body: JSON.stringify({ properties: { Order: { number: i } } }),
        }).then((r) => r.ok).catch(() => false)
      ));
      return NextResponse.json({ success: results.every(Boolean), written: results.filter(Boolean).length });
    }

    // Persist a checklist reorder. Notion has no block-move API, so recreate the
    // to_do blocks in the new order: append the new sequence FIRST, then delete
    // the old blocks (append-first so a failure duplicates rather than loses data).
    if (action === "reorderChecklist") {
      const { projectId, items, oldIds } = body;
      if (!projectId || !Array.isArray(items)) return NextResponse.json({ error: "Missing projectId or items" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const children = items.map((it: any) => toDo(String(it?.text || ""), !!it?.checked, !!it?.priority));
      const appendRes = await fetch(`https://api.notion.com/v1/blocks/${projectId}/children`, {
        method: "PATCH", headers: H, body: JSON.stringify({ children }),
      });
      if (!appendRes.ok) return NextResponse.json({ error: await appendRes.json() }, { status: appendRes.status });
      const appendJson = await appendRes.json();
      const newItems = (appendJson.results || []).map((b: any, i: number) => ({ id: b.id, text: items[i]?.text || "", checked: !!items[i]?.checked, priority: !!items[i]?.priority }));
      if (Array.isArray(oldIds)) {
        await Promise.all(oldIds.map((bid: string) =>
          fetch(`https://api.notion.com/v1/blocks/${bid}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" } }).catch(() => {})
        ));
      }
      return NextResponse.json({ success: true, items: newItems });
    }

    // Put a step back where it was in a project's list: after the one it followed.
    // Notion can't put a block first, so a step that led the list goes in after the
    // one that leads it now, with that one written again behind it.
    if (action === "restoreItem") {
      const { projectId, after, text } = body;
      if (!projectId || typeof text !== "string") return NextResponse.json({ error: "Missing fields" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const list = `https://api.notion.com/v1/blocks/${projectId}/children`;
      const add = (children: unknown[], behind?: string) => fetch(list, { method: "PATCH", headers: H, body: JSON.stringify({ children, ...(behind ? { after: behind } : {}) }) });
      const step = toDo(text, !!body.checked, !!body.priority);
      const lead = after ? null : (await fetchChecklist(token, projectId))[0];
      let r = await add(lead ? [step, toDo(lead.text, lead.checked, lead.priority)] : [step], after || lead?.id);
      if (!r.ok && after) r = await add([step]); // the one it followed is gone: the end will do
      if (!r.ok) return NextResponse.json({ error: await r.json() }, { status: r.status });
      if (lead) await fetch(`https://api.notion.com/v1/blocks/${lead.id}`, { method: "DELETE", headers: H }).catch(() => {});
      return NextResponse.json({ success: true });
    }

    // Pull a checklist item out of a project into its own Short Term task:
    // create the task, then delete the item's block from the project.
    if (action === "extractItem") {
      // a task in the queue, or with `under` a project on the map, placed there
      const { projectId, itemId, text, under } = body;
      const dbId = process.env.NOTION_DB_ID;
      if (!dbId || !projectId || !itemId || typeof text !== "string") return NextResponse.json({ error: "Missing fields" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const createRes = await fetch("https://api.notion.com/v1/pages", {
        method: "POST", headers: H,
        body: JSON.stringify({ parent: { database_id: dbId }, properties: {
          Name: { title: inPieces(text.trim() || "Untitled") },
          Status: { status: { name: typeof under === "string" ? "Long Term" : "Short Term" } },
          ...(typeof under === "string" ? { Scratch: { rich_text: inPieces(`Goal: ${under.trim().replace(/\s+/g, " ") || "none"}`) } } : {}),
          ...(body.priority ? { Priority: { checkbox: true } } : {}),
        } }),
      });
      if (!createRes.ok) return NextResponse.json({ error: await createRes.json() }, { status: createRes.status });
      const created = await createRes.json();
      await fetch(`https://api.notion.com/v1/blocks/${itemId}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" } }).catch(() => {});
      return NextResponse.json({ success: true, id: created.id });
    }

    // Set a client's 1–5 priority into the "Notes"... err, "Rating" number
    // property (0 clears it).
    if (action === "setClientRating") {
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      const r = Number(body.rating);
      if (!Number.isFinite(r) || r < 0 || r > 5) return NextResponse.json({ error: "Invalid rating" }, { status: 400 });
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { Rating: { number: r > 0 ? Math.round(r) : null } } }),
      });
      if (!notionRes.ok) return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      return NextResponse.json({ success: true });
    }

    // Save a client's note into the "Notes" rich-text property (empty clears it).
    // Save a project's reference links into the "Links" rich-text property
    // (one per line as "label|url"; empty clears it).
    if (action === "setLinks") {
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      if (typeof body.links !== "string") return NextResponse.json({ error: "Invalid links" }, { status: 400 });
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { Links: { rich_text: inPieces(body.links) } } }),
      });
      if (!notionRes.ok) return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      return NextResponse.json({ success: true });
    }

    // Knox's own words on a row, in the Scratch property: his notes on a Today
    // item, or what finished means for a goal. The routine's Notes stay as they are.
    if (action === "setScratch") {
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      if (typeof body.scratch !== "string") return NextResponse.json({ error: "Invalid scratch" }, { status: 400 });
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { Scratch: { rich_text: inPieces(body.scratch) } } }),
      });
      if (!notionRes.ok) return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      return NextResponse.json({ success: true });
    }

    // Put a row inside a goal or a project by hand, in none, or (an empty name)
    // back to the map's guess. Only that one line of its Scratch changes. And the
    // other way round: setFinish changes a goal's words and leaves that line.
    if (action === "placeUnder" || action === "setFinish") {
      const placing = action === "placeUnder";
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      if (typeof (placing ? body.goal : body.finish) !== "string") return NextResponse.json({ error: "Invalid goal" }, { status: 400 });
      const H = { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
      const was = await fetch(`https://api.notion.com/v1/pages/${id}`, { headers: H, cache: "no-store" });
      if (!was.ok) return NextResponse.json({ error: await was.json() }, { status: was.status });
      const had = textOf((await was.json()).properties?.Scratch);
      const rest = placing ? unplaced(had) : unplaced(body.finish);
      const goal = placing ? body.goal.trim().replace(/\s+/g, " ") : placedUnder(had);
      const scratch = [goal && `Goal: ${goal}`, rest].filter(Boolean).join("\n");
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH", headers: H, body: JSON.stringify({ properties: { Scratch: { rich_text: inPieces(scratch) } } }),
      });
      if (!notionRes.ok) return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      return NextResponse.json({ success: true, scratch });
    }

    if (action === "setClientNotes") {
      if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
      if (typeof body.notes !== "string") return NextResponse.json({ error: "Invalid notes" }, { status: 400 });
      const notionRes = await fetch(`https://api.notion.com/v1/pages/${id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { Notes: { rich_text: inPieces(body.notes) } } }),
      });
      if (!notionRes.ok) return NextResponse.json({ error: await notionRes.json() }, { status: notionRes.status });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("POST /api/notion error:", error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const token = process.env.NOTION_TOKEN;
  const dbId = process.env.NOTION_DB_ID;
  if (!token || !dbId) return NextResponse.json({ error: "No token" }, { status: 401 });

  try {
    const { title, status, under } = await request.json();

    if (!title || !status) {
      return NextResponse.json({ error: "Missing title or status" }, { status: 400 });
    }

    if (typeof title !== "string" || title.trim().length === 0) {
      return NextResponse.json({ error: "Invalid title" }, { status: 400 });
    }

    if (status !== "Short Term" && status !== "Long Term" && status !== "Clients") {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    // Clients are tagged with the Type select property instead of Status
    // (the API can't create status options, but select options it can)
    const properties: Record<string, unknown> = {
      Name: { title: [{ text: { content: title.trim() } }] },
    };
    if (status === "Clients") {
      properties.Type = { select: { name: "Client" } };
    } else {
      properties.Status = { status: { name: status } };
      if (typeof under === "string" && under.trim()) properties.Scratch = { rich_text: inPieces(`Goal: ${under.trim().replace(/\s+/g, " ")}`) };
    }

    const notionRes = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        parent: { database_id: dbId },
        properties,
      }),
    });

    if (!notionRes.ok) {
      const err = await notionRes.json();
      return NextResponse.json({ error: err }, { status: notionRes.status });
    }

    // return the new page id so the client can swap its temp id in place
    const created = await notionRes.json();
    return NextResponse.json({ success: true, id: created.id });
  } catch (error) {
    console.error("PUT /api/notion error:", error);
    return NextResponse.json({ error: "Failed to create task" }, { status: 500 });
  }
}