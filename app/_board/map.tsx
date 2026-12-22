"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ExpandButton, Icon, canvasInk, inkAlpha, noteUrl } from "./kit";
import type { ActionItem, Goal, Project } from "./kit";

// The map: goals on a ring round the centre, each project hung off the goal
// whose words it shares, each step off its project. It is the one open box on
// the board. Queue rows are dropped onto it, and its nodes are dragged back.

type MapNode = {
  id: string; kind: "root" | "goal" | "project" | "action" | "item";
  label: string; r: number; x: number; y: number; vx: number; vy: number;
  done?: boolean; parentId?: string; refId?: string; // refId = the row it stands for
};
type MapEdge = { a: number; b: number; rest: number };
type Graph = { nodes: MapNode[]; edges: MapEdge[] };

const MAP_STOP = new Set(["the", "and", "for", "with", "site", "out", "get", "all", "new", "own"]);
const mapTokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length > 2 && !MAP_STOP.has(w));

function buildGraph(goals: Goal[], projects: Project[], actions: ActionItem[]): Graph {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const idx = new Map<string, number>();
  const add = (n: MapNode) => { idx.set(n.id, nodes.length); nodes.push(n); return nodes.length - 1; };
  const link = (aId: string, bId: string, rest: number) => {
    const a = idx.get(aId), b = idx.get(bId);
    if (a !== undefined && b !== undefined) edges.push({ a, b, rest });
  };

  add({ id: "root", kind: "root", label: "Knox", r: 11, x: 0, y: 0, vx: 0, vy: 0 });
  const goalTokens = goals.map(g => new Set([...mapTokens(g.title), ...mapTokens(g.notes || "")]));
  goals.forEach((g, i) => {
    const ang = (i / Math.max(goals.length, 1)) * Math.PI * 2 - Math.PI / 2;
    add({ id: g.id, kind: "goal", label: g.title, r: 8, x: Math.cos(ang) * 150, y: Math.sin(ang) * 150, vx: 0, vy: 0, refId: g.id });
    link("root", g.id, 160);
  });
  // a thing hangs off the goal whose vocabulary it shares; the rest hang off the centre
  const bestGoal = (title: string) => {
    const t = mapTokens(title);
    let best = -1, score = 0;
    goalTokens.forEach((gt, i) => {
      const s = t.reduce((n, w) => n + (gt.has(w) ? 1 : 0), 0);
      if (s > score) { score = s; best = i; }
    });
    return best >= 0 ? goals[best].id : "root";
  };
  projects.forEach((p, i) => {
    const parent = bestGoal(p.title + " " + p.items.map(it => it.text).join(" "));
    const pi = idx.get(parent) ?? 0;
    const px = nodes[pi].x, py = nodes[pi].y;
    add({
      id: `prj-${p.id}`, kind: "project", label: p.title, r: 5.5 + Math.min(p.items.length, 8) * 0.4,
      x: px + Math.cos(i * 2.1) * 80, y: py + Math.sin(i * 2.1) * 80, vx: 0, vy: 0, parentId: parent, refId: p.id,
    });
    link(parent, `prj-${p.id}`, parent === "root" ? 200 : 95);
    p.items.forEach((it, j) => {
      add({ id: `itm-${it.id}`, kind: "item", label: it.text || "Untitled", r: 2.6, done: it.checked, x: px + Math.cos(j) * 120, y: py + Math.sin(j) * 120, vx: 0, vy: 0, parentId: `prj-${p.id}`, refId: p.id });
      link(`prj-${p.id}`, `itm-${it.id}`, 42);
    });
  });
  actions.forEach((a, i) => {
    const parent = bestGoal(a.title + " " + (a.notes || ""));
    add({ id: `act-${a.id}`, kind: "action", label: a.title, r: 4.5, done: a.done, x: Math.cos(i * 2.4) * 220, y: Math.sin(i * 2.4) * 220, vx: 0, vy: 0, parentId: parent, refId: a.id });
    link(parent, `act-${a.id}`, parent === "root" ? 210 : 105);
  });
  return { nodes, edges };
}

// How hard each kind of node pushes the others away. Goals push hardest, so
// two goals never settle on top of each other; steps push least, so they stay
// close to their project.
const CHARGE: Record<MapNode["kind"], number> = { root: 2, goal: 2.4, project: 1.2, action: 1, item: 0.6 };

// One step of the layout: every pair pushes apart, every link pulls to its
// length. `heat` scales the forces, so a cooled graph holds still.
function step(g: Graph, heat: number, heldId: string | null) {
  const { nodes, edges } = g;
  const root = nodes[0];
  if (root) { root.x = 0; root.y = 0; root.vx = 0; root.vy = 0; }
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j];
    let dx = b.x - a.x, dy = b.y - a.y;
    let d2 = dx * dx + dy * dy;
    if (d2 < 1) { d2 = 1; dx = 1; dy = 0; }
    const d = Math.sqrt(d2);
    let f = Math.min((2600 * CHARGE[a.kind] * CHARGE[b.kind]) / d2, 8);
    // room for the labels, and more between two goals, whose names run long
    const minD = a.r + b.r + (a.kind === "goal" && b.kind === "goal" ? 96 : 22);
    if (d < minD) f += (minD - d) * 0.12;
    f *= heat;
    const fx = (dx / d) * f, fy = (dy / d) * f;
    a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
  }
  for (const e of edges) {
    const a = nodes[e.a], b = nodes[e.b];
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.max(Math.hypot(dx, dy), 0.01);
    const f = (d - e.rest) * 0.02 * heat;
    const fx = (dx / d) * f, fy = (dy / d) * f;
    a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
  }
  for (const n of nodes) {
    if (n.kind === "root") continue;
    if (n.id === heldId) { n.vx = 0; n.vy = 0; continue; }
    n.vx *= 0.82; n.vy *= 0.82;
    const sp = Math.hypot(n.vx, n.vy);
    if (sp > 5) { n.vx = (n.vx / sp) * 5; n.vy = (n.vy / sp) * 5; }
    n.x += n.vx; n.y += n.vy;
  }
}
// Run the layout to rest before anything is drawn, so the map arrives settled.
function settle(g: Graph, rounds: number, from = 1) {
  let heat = from;
  for (let i = 0; i < rounds; i++) { step(g, heat, null); heat *= 0.992; }
  for (const n of g.nodes) { n.vx = 0; n.vy = 0; }
}

// The routine still opens some notes with a score ("Holding at 99, which ...").
// That sentence is left out; the rest of the note is shown as it was written.
const unscored = (note: string) => note.trim().replace(/^(?:(?:Holding|Staying) at|(?:Moving|Moved)(?: from)? \d{1,3} to) \d{1,3}\b[^.\n]*\.\s+/, "");

const COLD = 0.02;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);
const stepsLine = (p: Project) =>
  p.items.length ? `, ${p.items.filter(it => it.checked).length} of ${p.items.length} ${p.items.length === 1 ? "step" : "steps"} checked` : "";

// the order names are drawn in, and the order they give way to each other
const RANK: Record<MapNode["kind"], number> = { root: 0, goal: 1, project: 2, action: 3, item: 4 };

// What finished means for a goal. Only Knox fills this in, and until he does it
// says nothing. Enter or leaving the box saves it; Escape puts the old words back.
function DoneWhen({ goal, onSave }: { goal: Goal; onSave: (id: string, text: string) => Promise<boolean> }) {
  const saved = goal.finish || "";
  const [text, setText] = useState(saved);
  const box = useRef<HTMLTextAreaElement>(null);
  // new words from Notion come in, unless this box is being typed in
  useEffect(() => { if (document.activeElement !== box.current) setText(saved); }, [saved]);
  const sent = useRef<string | null>(null);
  const save = () => {
    const line = text.trim();
    if (line === saved || line === sent.current) return;
    sent.current = line;
    onSave(goal.id, line).then(() => { sent.current = null; });
  };
  // a box closed mid-word (Alt and a number, a click on the map) saves what is in it
  const last = useRef(save);
  useEffect(() => { last.current = save; });
  useEffect(() => () => last.current(), []);
  return (
    <label className="done-when">
      <span className="meta">Done when</span>
      <textarea
        ref={box} className="field" rows={2} value={text}
        placeholder="Say what finished means"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === "Escape") { e.stopPropagation(); setText(saved); }
        }}
      />
    </label>
  );
}

export function MapStage({
  open, onToggle, goals, projects, actions, loading, vault,
  onOpenProject, onOpenAction, onSaveFinish, onAddProject, onFile, onStore, onToQueue, onExtract,
}: {
  open: boolean; onToggle: () => void;
  goals: Goal[]; projects: Project[]; actions: ActionItem[];
  loading: boolean;
  vault: string; // the Obsidian vault's name, or "" where there is no vault to link to
  onOpenProject: (id: string) => void;
  onOpenAction: (id: string) => void;
  onSaveFinish: (id: string, text: string) => Promise<boolean>; // his line for what finished means
  onAddProject: (title: string) => Promise<unknown>;
  onFile: (projectId: string, taskId: string) => void;   // a queue row dropped on a project
  onStore: (taskId: string) => void;                      // a queue row dropped on open ground
  onToQueue: (projectId: string) => void;                 // a project sent back to the queue
  onExtract: (projectId: string, itemId: string) => void; // a step pulled out into the queue
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The engine registers its listeners once and reads the latest callbacks,
  // the selection and the graph through refs, so a redraw of the board around
  // it never tears it down.
  const opsRef = useRef({ onOpenProject, onOpenAction, onToQueue, onExtract });
  useEffect(() => { opsRef.current = { onOpenProject, onOpenAction, onToQueue, onExtract }; });

  const built = useMemo(() => buildGraph(goals, projects, actions), [goals, projects, actions]);
  const graphRef = useRef<Graph>(built);
  const membersRef = useRef("");
  const heatRef = useRef(0);
  const fitRef = useRef(true); // the view frames the whole graph until it is panned or zoomed
  const selRef = useRef<string | null>(null);
  const engine = useRef<{ wake: () => void; aim: (cx: number | null, cy?: number) => MapNode | null } | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fitted, setFitted] = useState(true);
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // New rows keep the places the old ones had; the layout is run to rest
  // again only when something joined or left.
  useEffect(() => {
    const prev = new Map(graphRef.current.nodes.map(n => [n.id, n]));
    built.nodes.forEach(n => { const o = prev.get(n.id); if (o && o !== n) { n.x = o.x; n.y = o.y; } });
    const members = built.nodes.map(n => n.id).join("|");
    if (members !== membersRef.current) {
      settle(built, membersRef.current ? 160 : 460, membersRef.current ? 0.5 : 1);
      membersRef.current = members;
    }
    graphRef.current = built;
    engine.current?.wake();
  }, [built]);

  useEffect(() => { selRef.current = selectedId; engine.current?.wake(); }, [selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0, running = false, again = false;
    const view = {
      x: 0, y: 0, scale: 1, targetScale: 1,
      anchor: null as null | { sx: number; sy: number; wx: number; wy: number },
    };
    let hoverId: string | null = null;
    let drag: { node?: MapNode; panning?: boolean; sx: number; sy: number; ox: number; oy: number } | null = null;

    // frame the whole graph in the box, with room under it for the labels
    const frameAll = () => {
      const { nodes } = graphRef.current;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of nodes) {
        minX = Math.min(minX, n.x - n.r); maxX = Math.max(maxX, n.x + n.r);
        minY = Math.min(minY, n.y - n.r); maxY = Math.max(maxY, n.y + n.r);
      }
      if (!nodes.length) { minX = maxX = minY = maxY = 0; }
      const bw = Math.max(maxX - minX, 60), bh = Math.max(maxY - minY, 60);
      const scale = Math.max(0.2, Math.min((w - 170) / bw, (h - 86) / bh, 1.25));
      view.scale = view.targetScale = scale;
      view.anchor = null;
      view.x = -((minX + maxX) / 2) * scale;
      view.y = -((minY + maxY) / 2) * scale - 10;
    };
    // a wheel sets the target; the view eases to it, holding the point under the cursor
    const easeView = () => {
      const d = view.targetScale - view.scale;
      if (Math.abs(d) < 0.001) {
        if (view.anchor) { view.scale = view.targetScale; view.anchor = null; }
        return false;
      }
      view.scale += d * 0.3;
      if (view.anchor) {
        view.x = view.anchor.sx - w / 2 - view.anchor.wx * view.scale;
        view.y = view.anchor.sy - h / 2 - view.anchor.wy * view.scale;
      }
      return true;
    };

    const toWorld = (cx: number, cy: number) => ({ x: (cx - w / 2 - view.x) / view.scale, y: (cy - h / 2 - view.y) / view.scale });
    const nodeAt = (cx: number, cy: number, slack = 0, only?: MapNode["kind"]) => {
      const p = toWorld(cx, cy);
      let best: MapNode | null = null, bestD = Infinity;
      for (const n of graphRef.current.nodes) {
        if (only && n.kind !== only) continue;
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        // generous targets: the nearest node within reach wins, so a click
        // beside a small node still lands on it
        if (d < Math.max(n.r + 9, 15) / Math.min(view.scale, 1) + slack && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    const neighbors = (id: string) => {
      const { nodes, edges } = graphRef.current;
      const set = new Set([id]);
      for (const e of edges) {
        if (nodes[e.a].id === id) set.add(nodes[e.b].id);
        if (nodes[e.b].id === id) set.add(nodes[e.a].id);
      }
      return set;
    };

    const draw = () => {
      if (w < 2 || h < 2) return;
      const { nodes, edges } = graphRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * (w / 2 + view.x), dpr * (h / 2 + view.y));
      const C = canvasInk();
      const selected = selRef.current;
      const lit = hoverId ?? selected;
      const hood = lit ? neighbors(lit) : null;
      const alpha = (id: string) => (!hood ? 1 : hood.has(id) ? 1 : 0.22);
      const root2 = Math.sqrt(view.scale);
      const names: { n: MapNode; r: number; hot: boolean; a: number }[] = [];
      for (const e of edges) {
        const a = nodes[e.a], b = nodes[e.b];
        const on = !!hood && (a.id === lit || b.id === lit);
        ctx.strokeStyle = on ? inkAlpha(C.ink, 0.5) : inkAlpha(C.ink, 0.16 * Math.min(alpha(a.id), alpha(b.id)));
        ctx.lineWidth = (on ? 1.1 : 0.7) / view.scale;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      for (const n of nodes) {
        const hot = n.id === hoverId || n.id === selected;
        const r = n.r * (hot ? 1.25 : 1);
        ctx.globalAlpha = alpha(n.id);
        if (n.kind === "goal") {
          // a goal is a ringed dot. The ring measures nothing
          ctx.strokeStyle = C.muted; ctx.lineWidth = 1.2 / root2;
          ctx.beginPath(); ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = hot ? C.ink : C.ink2;
          ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
        } else {
          const fills: Record<MapNode["kind"], string> = { root: C.ink, goal: C.ink2, project: C.muted, action: n.done ? C.rule3 : C.ink2, item: n.done ? C.rule : C.muted2 };
          // the node under the pointer, and the chosen one, take the signal colour
          ctx.fillStyle = hot ? C.accent : fills[n.kind];
          ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
          if (n.kind === "root") { ctx.strokeStyle = C.rule3; ctx.lineWidth = 1 / view.scale; ctx.beginPath(); ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2); ctx.stroke(); }
        }
        // names: always for the centre, goals and projects; steps and today's
        // items when lit or zoomed in. They are drawn after every node, below.
        if (n.kind === "root" || n.kind === "goal" || n.kind === "project" || hot || view.scale > 1.5) names.push({ n, r, hot, a: alpha(n.id) });
        ctx.globalAlpha = 1;
      }
      // The names, most important first: the lit one, the centre, goals, then
      // projects. One that would land on a name already drawn waits for a
      // closer zoom or the pointer.
      names.sort((p, q) => Number(q.hot) - Number(p.hot) || RANK[p.n.kind] - RANK[q.n.kind]);
      const taken: number[][] = [];
      ctx.textAlign = "center";
      for (const { n, r, hot, a } of names) {
        const fs = (n.kind === "item" ? 12 : 13) / root2;
        ctx.font = `${fs}px ${C.body}`;
        const text = clip(n.label, 26);
        const half = ctx.measureText(text).width / 2 + 3 / root2;
        const y = n.y + r + 13 / root2;
        const box = [n.x - half, y - fs * 0.9, n.x + half, y + fs * 0.3];
        if (!hot && taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
        taken.push(box);
        ctx.globalAlpha = a;
        ctx.fillStyle = hot ? C.ink : n.kind === "item" ? C.muted : C.ink2;
        ctx.fillText(text, n.x, y);
      }
      ctx.globalAlpha = 1;
    };

    // The loop runs only while something is changing: the layout is warm, a
    // zoom is easing, or an event asked for one more frame. A map at rest
    // costs nothing.
    const frame = () => {
      again = false;
      const warm = heatRef.current >= COLD || !!drag?.node;
      if (warm) {
        step(graphRef.current, Math.max(heatRef.current, drag?.node ? 1 : 0), drag?.node?.id ?? null);
        heatRef.current = drag?.node ? 1 : heatRef.current * 0.985;
      }
      if (fitRef.current) frameAll();
      const easing = fitRef.current ? false : easeView();
      draw();
      if (warm || easing || again) raf = requestAnimationFrame(frame);
      else running = false;
    };
    const wake = () => { again = true; if (!running) { running = true; raf = requestAnimationFrame(frame); } };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      // paint at once, so a resize never shows an empty frame
      if (fitRef.current) frameAll();
      draw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    // a new colourway needs one fresh frame
    const mo = new MutationObserver(wake);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const leaveFit = () => { if (fitRef.current) { fitRef.current = false; setFitted(false); } };
    const pos = (e: { clientX: number; clientY: number }) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const queueUnder = (e: PointerEvent) => document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pane="queue"]') ?? null;
    let marked: HTMLElement | null = null;
    const markQueue = (el: HTMLElement | null) => {
      if (el === marked) return;
      if (marked) delete marked.dataset.take;
      marked = el;
      if (marked) marked.dataset.take = "1";
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = pos(e);
      const n = nodeAt(p.x, p.y);
      drag = n ? { node: n, sx: p.x, sy: p.y, ox: p.x, oy: p.y } : { panning: true, sx: p.x, sy: p.y, ox: p.x, oy: p.y };
      if (drag.panning) view.anchor = null; // a pan takes over from a zoom that is still easing
      canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      const p = pos(e);
      if (drag?.node) {
        if (drag.node.kind !== "root" && Math.hypot(p.x - drag.ox, p.y - drag.oy) > 5) {
          const wp = toWorld(p.x, p.y);
          drag.node.x = wp.x; drag.node.y = wp.y;
          heatRef.current = 1; // the neighbours follow
          leaveFit();          // the frame holds still while a node is carried
          // a project or a step carried over the queue can be let go there
          const outside = p.x < 0 || p.y < 0 || p.x > w || p.y > h;
          markQueue(outside && (drag.node.kind === "project" || drag.node.kind === "item") ? queueUnder(e) : null);
          wake();
        }
      } else if (drag?.panning) {
        if (Math.hypot(p.x - drag.ox, p.y - drag.oy) > 3) leaveFit();
        if (!fitRef.current) { view.x += p.x - drag.sx; view.y += p.y - drag.sy; wake(); }
        drag.sx = p.x; drag.sy = p.y;
      } else {
        // sticky hover: keep the current node while the cursor is near it
        const cur = hoverId ? graphRef.current.nodes.find(n => n.id === hoverId) : null;
        const wp = toWorld(p.x, p.y);
        const still = !!cur && Math.hypot(cur.x - wp.x, cur.y - wp.y) < (Math.max(cur.r + 9, 15) + 8) / Math.min(view.scale, 1);
        const n = still ? cur! : nodeAt(p.x, p.y);
        if ((n?.id ?? null) !== hoverId) { hoverId = n?.id ?? null; wake(); }
        canvas.style.cursor = n ? "pointer" : "grab";
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const p = pos(e);
      const held = drag;
      drag = null;
      markQueue(null);
      if (!held) return;
      const moved = Math.hypot(p.x - held.ox, p.y - held.oy);
      const node = held.node ?? null;
      if (node && moved < 6) {
        // a click chooses a node, a second click lets it go
        setSelectedId(cur => (cur === node.id || node.kind === "root" ? null : node.id));
      } else if (node && node.refId) {
        const outside = p.x < 0 || p.y < 0 || p.x > w || p.y > h;
        if (outside && queueUnder(e)) {
          if (node.kind === "project") opsRef.current.onToQueue(node.refId);
          if (node.kind === "item") opsRef.current.onExtract(node.refId, node.id.slice(4));
        }
      } else if (held.panning && moved < 6) {
        setSelectedId(null);
      }
      wake();
    };
    const onPointerLeave = () => { if (!drag && hoverId) { hoverId = null; wake(); } };
    const onDblClick = (e: MouseEvent) => {
      const p = pos(e);
      const n = nodeAt(p.x, p.y, 4);
      if (!n || !n.refId) return;
      if (n.kind === "project" || n.kind === "item") opsRef.current.onOpenProject(n.refId);
      if (n.kind === "action") opsRef.current.onOpenAction(n.refId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = pos(e);
      const before = toWorld(p.x, p.y);
      leaveFit();
      // each notch compounds the target, so fast wheeling adds up
      view.targetScale = Math.max(0.3, Math.min(3, view.targetScale * (e.deltaY < 0 ? 1.16 : 1 / 1.16)));
      view.anchor = { sx: p.x, sy: p.y, wx: before.x, wy: before.y };
      wake();
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    engine.current = {
      wake,
      // while a queue row is carried over the map, light the project under it
      aim: (cx, cy) => {
        const n = cx === null ? null : (() => { const r = canvas.getBoundingClientRect(); return nodeAt(cx - r.left, (cy ?? 0) - r.top, 10, "project"); })();
        if ((n?.id ?? null) !== hoverId) { hoverId = n?.id ?? null; wake(); }
        return n;
      },
    };
    return () => {
      engine.current = null;
      cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); markQueue(null);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("wheel", onWheel);
    };
    // Once. Everything it needs later reaches it through the refs above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refit = () => { fitRef.current = true; setFitted(true); engine.current?.wake(); };
  const submit = async () => {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    try { await onAddProject(title); } finally { setBusy(false); }
    setDraft(""); setAdding(false);
  };

  // what the chosen node stands for
  const sel = selectedId ? built.nodes.find(n => n.id === selectedId) ?? null : null;
  const selGoal = sel?.kind === "goal" ? goals.find(g => g.id === sel.refId) ?? null : null;
  const selProject = sel && (sel.kind === "project" || sel.kind === "item") ? projects.find(p => p.id === sel.refId) ?? null : null;
  const selStep = sel?.kind === "item" ? selProject?.items.find(it => `itm-${it.id}` === sel.id) ?? null : null;
  const selAction = sel?.kind === "action" ? actions.find(a => a.id === sel.refId) ?? null : null;
  const goalOf = (nodeId: string) => {
    const parent = built.nodes.find(n => n.id === nodeId)?.parentId;
    return parent ? goals.find(g => g.id === parent) ?? null : null;
  };
  const under = (goalId: string | null) =>
    projects.filter(p => { const parent = built.nodes.find(n => n.id === `prj-${p.id}`)?.parentId; return goalId ? parent === goalId : !goals.some(g => g.id === parent); });
  const close = (
    <button type="button" className="icon-btn icon-btn--bare x" aria-label="Close" onClick={() => setSelectedId(null)}><Icon name="close" size={12} /></button>
  );
  const empty = !loading && goals.length === 0 && projects.length === 0;

  return (
    <section className={open ? "cc-stage is-open" : "cc-stage"} data-pane="map" aria-label="Map">
      <div
        className={over ? "stage-field is-over" : "stage-field"}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("x-list/short")) return; // only queue rows land here
          e.preventDefault(); e.dataTransfer.dropEffect = "move";
          if (!over) setOver(true);
          engine.current?.aim(e.clientX, e.clientY);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setOver(false); engine.current?.aim(null); } }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("x-list/short")) return;
          e.preventDefault();
          const id = e.dataTransfer.getData("text/plain");
          const target = engine.current?.aim(e.clientX, e.clientY) ?? null;
          engine.current?.aim(null);
          setOver(false);
          if (!id) return;
          if (target?.refId) onFile(target.refId, id); else onStore(id);
        }}
      >
        <canvas
          ref={canvasRef}
          className="stage-canvas"
          role="img"
          aria-label={`Map of ${goals.length} goals and ${projects.length} projects. The same rows are listed when the queue or the map is opened.`}
        />
        <header className="stage-head">
          <h2>Map</h2>
          {!loading && <span className="count">{goals.length} {goals.length === 1 ? "goal" : "goals"}, {projects.length} {projects.length === 1 ? "project" : "projects"}</span>}
        </header>
        <div className="stage-tools">
          {adding && (
            <input
              autoFocus
              className="field"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); submit(); }
                if (e.key === "Escape") { e.stopPropagation(); setAdding(false); setDraft(""); }
              }}
              placeholder="New project, then Enter"
              aria-label="New project name"
            />
          )}
          {!fitted && <button type="button" className="btn btn--bare" onClick={refit} title="Frame the whole map again">Fit</button>}
          <button
            type="button" className="icon-btn icon-btn--bare"
            aria-label={adding ? "Cancel the new project" : "Add a project"} aria-expanded={adding}
            title={adding ? "Cancel" : "Add a project"}
            onClick={() => { setAdding(a => !a); setDraft(""); }}
          ><Icon name={adding ? "close" : "plus"} size={14} /></button>
          <ExpandButton name="the map" open={open} onToggle={onToggle} />
        </div>

        {over ? (
          <p className="stage-hint">Drop it on a project to file it there, or on open ground to keep it as a project of its own.</p>
        ) : empty ? (
          <p className="stage-hint">Nothing on the map yet. Add a project with the plus, or drop a queue row here.</p>
        ) : null}

        {selGoal && (
          <aside className="stage-card" aria-label={selGoal.title}>
            {close}
            <h3 className="name">{selGoal.title}</h3>
            <span className="meta">Goal, {under(selGoal.id).length} {under(selGoal.id).length === 1 ? "project" : "projects"} placed under it by shared words</span>
            <DoneWhen key={selGoal.id} goal={selGoal} onSave={onSaveFinish} />
            {selGoal.notes?.trim() ? <><span className="meta">From the morning routine</span><p className="note">{unscored(selGoal.notes)}</p></> : null}
            {vault ? <div className="acts"><a className="btn" href={noteUrl(vault, "Goals", selGoal.title)}>Open note</a></div> : null}
          </aside>
        )}
        {selProject && !selStep && (
          <aside className="stage-card" aria-label={selProject.title}>
            {close}
            <h3 className="name">{selProject.title}</h3>
            <span className="meta">Project{stepsLine(selProject)}{goalOf(`prj-${selProject.id}`) ? `, placed under ${goalOf(`prj-${selProject.id}`)!.title} by shared words` : ""}</span>
            {selProject.items.length > 0 && (
              <ul className="steps">
                {selProject.items.slice(0, 6).map(it => <li key={it.id} className={it.checked ? "is-done" : undefined}><span>{it.text || "Untitled"}</span></li>)}
                {selProject.items.length > 6 && <li className="more">and {selProject.items.length - 6} more</li>}
              </ul>
            )}
            <div className="acts">
              <button type="button" className="btn btn--primary" onClick={() => onOpenProject(selProject.id)}>Open</button>
              <button type="button" className="btn" onClick={() => { setSelectedId(null); onToQueue(selProject.id); }}>Send to the queue</button>
              {vault ? <a className="btn" href={noteUrl(vault, "Projects", selProject.title)}>Open note</a> : null}
            </div>
          </aside>
        )}
        {selProject && selStep && (
          <aside className="stage-card" aria-label={selStep.text}>
            {close}
            <h3 className="name">{selStep.text || "Untitled"}</h3>
            <span className="meta">{selStep.checked ? "A finished step" : "A step"} in {selProject.title}</span>
            <div className="acts">
              <button type="button" className="btn btn--primary" onClick={() => onOpenProject(selProject.id)}>Open the project</button>
              <button type="button" className="btn" onClick={() => { setSelectedId(null); onExtract(selProject.id, selStep.id); }}>Pull out to the queue</button>
            </div>
          </aside>
        )}
        {selAction && (
          <aside className="stage-card" aria-label={selAction.title}>
            {close}
            <h3 className="name">{selAction.title}</h3>
            <span className="meta">{selAction.done ? "On Today, done" : "On Today"}</span>
            {selAction.notes?.trim() ? <p className="note">{selAction.notes}</p> : null}
            <div className="acts">
              <button type="button" className="btn btn--primary" onClick={() => onOpenAction(selAction.id)}>Open the plan</button>
            </div>
          </aside>
        )}
      </div>

      {open && (
        <aside className="stage-index" aria-label="Goals and their projects">
          <header className="pane-head">
            <h3>Goals</h3>
            <div className="side"><span className="fig">{goals.length}</span></div>
          </header>
          <div className="pane-body">
            {goals.map(g => (
              <section key={g.id} className="index-goal">
                <button type="button" className="index-head" aria-pressed={selectedId === g.id} onClick={() => setSelectedId(cur => (cur === g.id ? null : g.id))}>
                  <span className="t">{g.title}</span><span className="fig">{under(g.id).length}</span>
                </button>
                {g.finish && <p className="note">Done when {g.finish}</p>}
                {under(g.id).map(p => (
                  <button type="button" key={p.id} className="index-row" onClick={() => onOpenProject(p.id)} title="Open this project">
                    <span className="t">{p.title}</span>
                    {p.items.length > 0 && <span className="fig">{p.items.filter(it => it.checked).length}/{p.items.length}</span>}
                  </button>
                ))}
              </section>
            ))}
            {under(null).length > 0 && (
              <section className="index-goal">
                <div className="index-head"><span className="t">Under no goal</span><span className="fig">{under(null).length}</span></div>
                {under(null).map(p => (
                  <button type="button" key={p.id} className="index-row" onClick={() => onOpenProject(p.id)} title="Open this project">
                    <span className="t">{p.title}</span>
                    {p.items.length > 0 && <span className="fig">{p.items.filter(it => it.checked).length}/{p.items.length}</span>}
                  </button>
                ))}
              </section>
            )}
            {goals.length === 0 && projects.length === 0 && <p className="pane-empty">No goals or projects yet.</p>}
          </div>
        </aside>
      )}
    </section>
  );
}
