"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ExpandButton, Icon, Star, canvasInk, inkAlpha, noteUrl } from "./kit";
import type { ActionItem, CanvasInk, Goal, Project } from "./kit";

// The map: what sits inside what. Goals and projects hang off the centre or off
// each other, steps off their project. One rule moves everything: let a thing go
// on another and it goes inside it, with all it holds; Detach takes it out again.
// Where Knox hasn't said, the map guesses from shared words and dashes the line.
// Queue rows are dropped onto it, and its nodes are dragged back.

// one thing on the map, for the board to act on. owner is the project a step is in
export type MapRef = { kind: "goal" | "project" | "action" | "item"; id: string; owner?: string };

type MapNode = {
  id: string; kind: "root" | "goal" | "project" | "action" | "item";
  label: string; r: number; x: number; y: number; vx: number; vy: number;
  done?: boolean; parentId?: string; refId?: string; // refId = the row it stands for
  guess?: boolean; // hung there by the words it shares, not by hand
  glow?: boolean;  // high priority, by his mark
};
const refOf = (n: MapNode): MapRef | null =>
  n.kind === "root" ? null : n.kind === "item" ? { kind: "item", id: n.id.slice(4), owner: n.refId } : { kind: n.kind, id: n.refId! };
type MapEdge = { a: number; b: number; rest: number; guess: boolean };
type Graph = { nodes: MapNode[]; edges: MapEdge[] };

const MAP_STOP = new Set(["the", "and", "for", "with", "site", "out", "get", "all", "new", "own"]);
// the words worth matching on, a plural read as its singular
const mapTokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .map(w => (w.length > 3 ? w.replace(/([^s])s$/, "$1") : w)).filter(w => w.length > 2 && !MAP_STOP.has(w));
const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

function buildGraph(goals: Goal[], projects: Project[], actions: ActionItem[]): Graph {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const idx = new Map<string, number>();
  const add = (n: MapNode) => { idx.set(n.id, nodes.length); nodes.push(n); return nodes.length - 1; };
  const link = (aId: string, bId: string, rest: number, guess = false) => {
    const a = idx.get(aId), b = idx.get(bId);
    if (a !== undefined && b !== undefined) edges.push({ a, b, rest, guess });
  };

  add({ id: "root", kind: "root", label: "Knox", r: 11, x: 0, y: 0, vx: 0, vy: 0 });
  const names = goals.map(g => new Set(mapTokens(g.title))), notes = goals.map(g => new Set(mapTokens(g.notes || "")));
  // Where a thing hangs. His own word on it comes first. Failing that the map
  // guesses: a word shared with a goal's name is enough, or two shared with the
  // note on it, since one word in a long note is chance. The rest hang off the centre,
  // and so does what was inside a project that has left the map.
  const said = (under: string | undefined) => {
    if (!under) return undefined;
    if (plain(under) === "none") return "root";
    const goal = goals.find(g => plain(g.title) === plain(under));
    if (goal) return goal.id;
    const id = / #(\S+)$/.exec(under)?.[1];
    return id && (projects.some(p => p.id === id) ? `prj-${id}` : "root");
  };
  const home = (under: string | undefined, text: string): { id: string; guess: boolean } => {
    const put = said(under);
    if (put) return { id: put, guess: false };
    const words = [...new Set(mapTokens(text))];
    let best = "root", top = 1;
    goals.forEach((g, i) => {
      const score = words.reduce((sum, w) => sum + (names[i].has(w) ? 2 : notes[i].has(w) ? 1 : 0), 0);
      if (score > top) { top = score; best = g.id; }
    });
    return { id: best, guess: true };
  };
  const at = new Map<string, { id: string; guess: boolean }>();
  goals.forEach(g => at.set(g.id, { id: said(g.under) ?? "root", guess: false }));
  projects.forEach(p => at.set(`prj-${p.id}`, home(p.under, p.title + " " + p.items.map(it => it.text).join(" "))));
  // two things each inside the other (moved in two windows at once) would hang off nothing
  at.forEach((_, id) => {
    const seen = new Set<string>();
    for (let x = id; x !== "root"; x = at.get(x)?.id ?? "root") {
      if (seen.has(x)) { at.set(id, { id: "root", guess: false }); break; }
      seen.add(x);
    }
  });
  const inside = new Map<string, number>();
  at.forEach(({ id }) => inside.set(id, (inside.get(id) ?? 0) + 1));
  const rings = goals.filter(g => at.get(g.id)!.id === "root").length;
  let ringed = 0;
  const addGoal = (g: Goal) => {
    const parent = at.get(g.id)!.id, from = nodes[idx.get(parent)!], top = parent === "root";
    const ang = ((top ? ringed++ : idx.size) / Math.max(rings, 1)) * Math.PI * 2 - Math.PI / 2, far = top ? 150 : 90;
    add({ id: g.id, kind: "goal", label: g.title, r: top ? 8 : 7, x: from.x + Math.cos(ang) * far, y: from.y + Math.sin(ang) * far, vx: 0, vy: 0, parentId: parent, refId: g.id, glow: g.priority });
    link(parent, g.id, top ? 160 : 110);
  };
  const addProject = (p: Project, i: number) => {
    const id = `prj-${p.id}`, { id: parent, guess } = at.get(id)!, from = nodes[idx.get(parent)!], px = from.x, py = from.y;
    add({
      id, kind: "project", label: p.title, r: 5.5 + Math.min(p.items.length + (inside.get(id) ?? 0), 8) * 0.4,
      x: px + Math.cos(i * 2.1) * 80, y: py + Math.sin(i * 2.1) * 80, vx: 0, vy: 0, parentId: parent, refId: p.id, guess, glow: p.priority,
    });
    link(parent, id, parent === "root" ? 200 : from.kind === "goal" ? 95 : 78, guess);
    p.items.forEach((it, j) => {
      add({ id: `itm-${it.id}`, kind: "item", label: it.text || "Untitled", r: 2.6, done: it.checked, x: px + Math.cos(j) * 120, y: py + Math.sin(j) * 120, vx: 0, vy: 0, parentId: id, refId: p.id, glow: it.priority });
      link(id, `itm-${it.id}`, 42);
    });
  };
  // from the centre outwards, so whatever holds a thing is there before it
  for (let left = at.size, was = -1; left && left !== was;) {
    was = left;
    goals.forEach(g => { if (!idx.has(g.id) && idx.has(at.get(g.id)!.id)) { addGoal(g); left--; } });
    projects.forEach((p, i) => { if (!idx.has(`prj-${p.id}`) && idx.has(at.get(`prj-${p.id}`)!.id)) { addProject(p, i); left--; } });
  }
  actions.forEach((a, i) => {
    const { id: parent, guess } = home(a.under, a.title);
    add({ id: `act-${a.id}`, kind: "action", label: a.title, r: 4.5, done: a.done, x: Math.cos(i * 2.4) * 220, y: Math.sin(i * 2.4) * 220, vx: 0, vy: 0, parentId: parent, refId: a.id, glow: a.priority });
    link(parent, `act-${a.id}`, parent === "root" ? 210 : 105, guess);
  });
  nodes[0].glow = nodes.length > 1 && nodes.every((n, i) => !i || n.glow); // the centre glows when everything does
  return { nodes, edges };
}
// A dot and everything that hangs off it, however deep. A line is always listed
// after the one that leads to it, so one pass finds them all.
const holds = ({ nodes, edges }: Graph, id: string) => {
  const set = new Set([id]);
  for (const e of edges) if (set.has(nodes[e.a].id)) set.add(nodes[e.b].id);
  return set;
};

// How hard each kind of node pushes the others away. Goals push hardest, so
// two goals never settle on top of each other; steps push least, so they stay
// close to their project.
const CHARGE: Record<MapNode["kind"], number> = { root: 2, goal: 2.4, project: 1.2, action: 1, item: 0.6 };

// One step of the layout: every pair pushes apart, every link pulls to its
// length. `heat` scales the forces, so a cooled graph holds still.
function step(g: Graph, heat: number) {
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
    n.vx *= 0.82; n.vy *= 0.82;
    const sp = Math.hypot(n.vx, n.vy);
    if (sp > 5) { n.vx = (n.vx / sp) * 5; n.vy = (n.vy / sp) * 5; }
    n.x += n.vx; n.y += n.vy;
  }
}
// Run the layout to rest before anything is drawn, so the map arrives settled.
function settle(g: Graph, rounds: number, from = 1) {
  let heat = from;
  for (let i = 0; i < rounds; i++) { step(g, heat); heat *= 0.992; }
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

// ---- The light --------------------------------------------------------------
// A high priority dot burns like a filament, and the lines between it and the
// centre carry its current. Every few seconds a pulse leaves the centre and runs
// out along them, and each lit dot flares as it gets there. Pressing a dot starts
// the light at that dot: it runs on to all it holds, and home to the centre.
type Lamp = { on: boolean; at: number; from: number };                 // a dot: when it changes, and how bright it was
type Wire = { on: boolean; at: number; takes: number; back: boolean }; // a line: when the light sets out along it, for how long, and from which end
const BEAT = 4600;                          // ms from one pulse to the next
const PACE = 0.24, TAIL = 46;               // how fast a pulse runs, in the map's own units a ms, and how long its tail is
const CATCH = 760, COOL = 600, RING = 1300; // ms for a filament to catch, for it to cool, and for a ring to spread
const CATCHES = [[0, 0], [0.09, 0.9], [0.2, 0.3], [0.42, 1.35], [1, 1]]; // it flickers first: when, and how bright
const REACH: Record<MapNode["kind"], number> = { root: 26, goal: 36, project: 28, action: 22, item: 12 }; // how far its ring spreads
const part = (x: number) => Math.max(0, Math.min(1, x));
function brightness(l: Lamp | undefined, t: number, still: boolean) {
  if (!l || still) return l?.on ? 1 : 0;
  const p = t - l.at;
  if (p <= 0) return l.from;
  if (!l.on) return l.from * part(1 - p / COOL) ** 2;
  const x = part(p / CATCH), i = CATCHES.findIndex(c => x <= c[0]);
  const [x0, y0] = CATCHES[i - 1], [x1, y1] = CATCHES[i];
  return Math.max(l.from * (1 - x), y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
}

// What finished means for a goal. Only Knox fills this in, and until he does it
// says nothing. Enter or leaving the box saves it; Escape puts the old words back.
const unsaved = new Map<string, string>(); // by goal: words that didn't save, back in the box when it is next opened
function DoneWhen({ goal, onSave }: { goal: Goal; onSave: (id: string, text: string) => Promise<boolean> }) {
  const saved = goal.finish || "";
  const [text, setText] = useState(unsaved.get(goal.id) ?? saved);
  const box = useRef<HTMLTextAreaElement>(null);
  // new words from Notion come in, unless this box is being typed in
  const shown = useRef(saved);
  useEffect(() => {
    if (shown.current === saved) return;
    shown.current = saved;
    if (document.activeElement !== box.current) setText(saved);
  }, [saved]);
  const sent = useRef<string | null>(null);
  const save = () => {
    const line = text.trim();
    if (line === saved || line === sent.current) return;
    sent.current = line;
    onSave(goal.id, line).then(ok => { sent.current = null; if (ok) unsaved.delete(goal.id); else unsaved.set(goal.id, line); });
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
          if (e.key === "Escape") { e.stopPropagation(); unsaved.delete(goal.id); setText(saved); }
        }}
      />
    </label>
  );
}

export function MapStage({
  open, onToggle, goals, projects, actions, loading, vault,
  onOpenProject, onOpenAction, onSaveFinish, onMove, onFlag, onAdd, onFile, onToQueue, onExtract, undoNext, onUndo,
}: {
  open: boolean; onToggle: () => void;
  goals: Goal[]; projects: Project[]; actions: ActionItem[];
  loading: boolean;
  vault: string; // the Obsidian vault's name, or "" where there is no vault to link to
  onOpenProject: (id: string) => void;
  onOpenAction: (id: string) => void;
  onSaveFinish: (id: string, text: string) => Promise<boolean>; // his line for what finished means
  onMove: (what: MapRef, into: MapRef | null) => void;           // a thing put inside another, or taken out to the centre
  onFlag: (ids: string[], on: boolean, name: string) => void;    // a dot and all it holds marked high priority, or not
  onAdd: (title: string, into: MapRef | null) => Promise<unknown>; // something new, inside this or at the centre
  onFile: (taskId: string, into: MapRef | null) => void;  // a queue row dropped on something, or on open ground
  onToQueue: (projectId: string) => void;                 // a project sent back to the queue
  onExtract: (projectId: string, itemId: string) => void; // a step pulled out into the queue
  undoNext: string | null; onUndo: () => void;            // what Undo would take back, on the map or off it
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The engine registers its listeners once and reads the latest callbacks,
  // the selection and the graph through refs, so a redraw of the board around
  // it never tears it down.
  const opsRef = useRef({ onOpenProject, onOpenAction, onToQueue, onExtract, onMove, onFlag });
  useEffect(() => { opsRef.current = { onOpenProject, onOpenAction, onToQueue, onExtract, onMove, onFlag }; });

  const built = useMemo(() => buildGraph(goals, projects, actions), [goals, projects, actions]);
  const graphRef = useRef<Graph>(built);
  const membersRef = useRef("");
  const heatRef = useRef(0);
  const fitRef = useRef(true); // the view frames the whole graph until it is panned or zoomed
  const selRef = useRef<string | null>(null);
  const engine = useRef<{ wake: () => void; relight: () => void; mark: (id: string) => void; aim: (cx: number | null, cy?: number) => MapNode | null } | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fitted, setFitted] = useState(true);
  const [over, setOver] = useState(false);
  const [overRow, setOverRow] = useState<string | null>(null); // the row of the list that something is held over
  const [carry, setCarry] = useState<{ id: string; into: string | null } | null>(null); // what is being carried, and what it would go into
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // New rows keep the places the old ones had; the layout is run to rest
  // again only when something joined, left or moved to another goal.
  useEffect(() => {
    const prev = new Map(graphRef.current.nodes.map(n => [n.id, n]));
    built.nodes.forEach(n => { const o = prev.get(n.id); if (o && o !== n) { n.x = o.x; n.y = o.y; } });
    const members = built.nodes.map(n => `${n.id}>${n.parentId ?? ""}`).join("|");
    if (members !== membersRef.current) {
      settle(built, membersRef.current ? 160 : 460, membersRef.current ? 0.5 : 1);
      membersRef.current = members;
    }
    graphRef.current = built;
    engine.current?.relight();
    engine.current?.wake();
  }, [built]);

  useEffect(() => { selRef.current = selectedId; engine.current?.wake(); }, [selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0, nap = 0, last = 0, asked = false;
    const view = {
      x: 0, y: 0, scale: 1, targetScale: 1,
      anchor: null as null | { sx: number; sy: number; wx: number; wy: number },
    };
    let hoverId: string | null = null;
    let drag: { node?: MapNode; panning?: boolean; sx: number; sy: number; ox: number; oy: number; with?: { n: MapNode; dx: number; dy: number }[] } | null = null;
    let aimed: MapNode | null = null; // what the thing being carried would go into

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
    const nodeAt = (cx: number, cy: number, slack = 0) => {
      const p = toWorld(cx, cy);
      let best: MapNode | null = null, bestD = Infinity;
      for (const n of graphRef.current.nodes) {
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        // generous targets: the nearest node within reach wins, so a click
        // beside a small node still lands on it
        if (d < Math.max(n.r + 9, 15) / Math.min(view.scale, 1) + slack && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    // What a carried thing would go into: the nearest dot that can hold it, never
    // one of its own. A step has to be hit square on, since they sit so close
    // round their project.
    const takerAt = (cx: number, cy: number, own: Set<MapNode>) => {
      const p = toWorld(cx, cy);
      let best: MapNode | null = null, bestD = Infinity;
      for (const n of graphRef.current.nodes) {
        if (own.has(n) || n.kind === "action") continue;
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        if (d < (n.kind === "item" ? 9 : 34) / Math.min(view.scale, 1) && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    // these dots, and all the ones between them and the centre
    const home = (set: Set<string>) => {
      const { nodes, edges } = graphRef.current;
      for (let i = edges.length - 1; i >= 0; i--) if (set.has(nodes[edges[i].b].id)) set.add(nodes[edges[i].a].id);
      return set;
    };

    // The light, kept apart from the graph so that a refresh leaves it burning.
    const lamps = new Map<string, Lamp>(), wires = new Map<string, Wire>(); // a line goes by the dot at its far end
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let pulses: number[] = [], nextPulse = 0;             // when each pulse on its way left the centre, and when the next will
    let struck: { id: string; at: number } | null = null; // the dot last pressed
    let burning = false, busy = false;                    // is anything lit, and is the light on the move
    let halo: { of: CanvasInk; img: HTMLCanvasElement } | null = null;
    // one soft light, painted once and stamped wherever it is wanted
    const light = (C: CanvasInk) => {
      if (halo?.of === C) return halo.img;
      const img = document.createElement("canvas");
      img.width = img.height = 128;
      const x = img.getContext("2d")!, g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, inkAlpha(C.hot, 0.9)); g.addColorStop(0.1, inkAlpha(C.glow, 0.78)); g.addColorStop(0.3, inkAlpha(C.glow, 0.3));
      g.addColorStop(0.6, inkAlpha(C.deep, 0.1)); g.addColorStop(1, inkAlpha(C.deep, 0));
      x.fillStyle = g; x.fillRect(0, 0, 128, 128);
      halo = { of: C, img };
      return img;
    };

    // The marks changed: work out when the light gets to each dot and along each
    // line. It sets out from the dot that was pressed, on to all it holds and home
    // to the centre. A change from anywhere else sets out from the centre.
    const relight = () => {
      const { nodes, edges } = graphRef.current, now = performance.now();
      const live = home(new Set(nodes.filter(n => n.glow).map(n => n.id))); // what is lit, and what the current passes on its way there
      const from = struck && now - struck.at < 1500 && nodes.some(n => n.id === struck!.id) ? struck.id : "root";
      const over = new Map(edges.map(e => [nodes[e.b].id, e] as const)); // the line each dot hangs by
      const due = new Map([[from, now]]), runs = new Map<string, { at: number; takes: number; back: boolean }>();
      const takes = ({ a, b }: MapEdge) => Math.max(140, Math.min(480, Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y) / 0.45));
      for (let id = from, e = over.get(id); e; e = over.get(id)) {
        runs.set(id, { at: due.get(id)!, takes: takes(e), back: true });
        due.set(nodes[e.a].id, due.get(id)! + takes(e));
        id = nodes[e.a].id;
      }
      for (const e of edges) {
        const a = nodes[e.a].id, b = nodes[e.b].id;
        if (due.has(b)) continue;
        runs.set(b, { at: due.get(a)!, takes: takes(e), back: false });
        due.set(b, due.get(a)! + takes(e));
      }
      let lit = false;
      for (const n of nodes) {
        const l = lamps.get(n.id), on = !!n.glow;
        if (l ? l.on === on : !on) continue;
        lamps.set(n.id, { on, at: due.get(n.id)!, from: brightness(l, now, false) });
        if (on) lit = true;
      }
      for (const e of edges) {
        const id = nodes[e.b].id, wire = wires.get(id), on = live.has(id);
        if (wire ? wire.on !== on : on) wires.set(id, { on, ...runs.get(id)! });
      }
      const here = new Set(nodes.map(n => n.id));
      for (const m of [lamps, wires]) for (const id of Array.from(m.keys())) if (!here.has(id)) m.delete(id);
      // once the light is home, the centre answers with a pulse
      if (lit) nextPulse = from === "root" ? now + 1600 : due.get("root")! + 120;
    };

    const draw = (t = performance.now()) => {
      burning = busy = false;
      if (w < 2 || h < 2) return;
      const { nodes, edges } = graphRef.current, still = calm.matches;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * (w / 2 + view.x), dpr * (h / 2 + view.y));
      const C = canvasInk();
      const selected = selRef.current;
      const lit = hoverId ?? selected;
      const hood = lit ? home(holds(graphRef.current, lit)) : null; // a dot, all it holds, and its way back to the centre
      const carrying = !!drag?.with; // whatever could take it stays lit, to be aimed at
      const alpha = (n: MapNode) => (!hood || hood.has(n.id) || (carrying && n.kind !== "action") ? 1 : 0.22);
      const root2 = Math.sqrt(view.scale);
      const names: { n: MapNode; r: number; hot: boolean; a: number }[] = [];
      const stamp = (x: number, y: number, r: number) => ctx.drawImage(light(C), x - r, y - r, r * 2, r * 2);

      if (still || !Array.from(lamps.values()).some(l => l.on)) { pulses = []; nextPulse = 0; }
      else {
        nextPulse ||= t + 1600;
        if (t >= nextPulse) { pulses.push(t); nextPulse = t + BEAT; }
        pulses = pulses.filter(p => t - p < BEAT);
      }

      const far = new Map([["root", 0]]); // the way out to each dot from the centre, which is when a pulse gets there
      for (const e of edges) {
        const b = nodes[e.b], moving = !!aimed && b === drag?.node;
        const a = moving ? aimed! : nodes[e.a]; // over something that takes it, its line has already gone there
        const on = !!hood && (a.id === lit || b.id === lit), dim = Math.min(alpha(a), alpha(b));
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, start = far.get(a.id) ?? 0;
        far.set(b.id, start + len);
        // a stretch of this line, from one distance along it to another
        const stretch = (d0: number, d1: number) => {
          const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
          ctx.lineDashOffset = d0; // the dashes stay where they are, however much of the line is drawn
          ctx.beginPath(); ctx.moveTo(a.x + ux * d0, a.y + uy * d0); ctx.lineTo(a.x + ux * d1, a.y + uy * d1); ctx.stroke();
        };
        const along = (d: number) => [a.x + ((b.x - a.x) * d) / len, a.y + ((b.y - a.y) * d) / len] as const;
        ctx.strokeStyle = on ? inkAlpha(C.ink, 0.5) : inkAlpha(C.ink, (e.guess ? 0.24 : 0.16) * dim);
        ctx.lineWidth = (on ? 1.1 : 0.7) / view.scale;
        ctx.setLineDash(e.guess && !moving ? [4 / view.scale, 4 / view.scale] : []);
        stretch(0, len);

        // the current in it, as far along as the light has got
        const wire = wires.get(b.id);
        if (!wire) continue;
        const gone = t - wire.at, run = still || !wire.on ? 1 : part(gone / wire.takes);
        const warm = wire.on ? 1 : still ? 0 : part(1 - gone / COOL);
        if (!warm) { wires.delete(b.id); continue; }
        if (run < 1 || !wire.on) busy = true;
        if (!run) continue;
        const d0 = wire.back ? len * (1 - run) : 0, d1 = wire.back ? len : len * run;
        ctx.strokeStyle = C.glow; ctx.globalAlpha = warm * dim * (on ? 0.9 : 0.6); ctx.lineWidth = 1 / view.scale;
        stretch(d0, d1);
        ctx.setLineDash([]); ctx.globalAlpha = warm * dim * 0.1; ctx.lineWidth = 6 / view.scale;
        stretch(d0, d1);
        ctx.globalAlpha = dim;
        if (run < 1) stamp(...along(wire.back ? d0 : d1), 12 / view.scale);
        else if (wire.on) for (const p of pulses) {
          const head = (t - p) * PACE - start; // how far down this line the pulse is, its tail sinking into the dot at the end
          if (head <= 0 || head >= len + TAIL) continue;
          const g = ctx.createLinearGradient(...along(head - TAIL), ...along(head));
          g.addColorStop(0, inkAlpha(C.glow, 0)); g.addColorStop(1, C.hot);
          ctx.strokeStyle = g; ctx.lineWidth = 2 / view.scale;
          stretch(Math.max(0, head - TAIL), Math.min(head, len));
          if (head < len) stamp(...along(head), 11 / view.scale);
        }
        ctx.globalAlpha = 1;
      }
      ctx.setLineDash([]); ctx.lineDashOffset = 0;

      // the light round each lit dot, under every dot and name
      const flares = new Map<string, number>();
      let furthest = 0;
      nodes.forEach((n, i) => {
        const lamp = lamps.get(n.id), way = far.get(n.id) ?? 0;
        if (!lamp && !(n.kind === "root" && pulses.length)) return;
        const since = lamp ? t - lamp.at : Infinity, b = brightness(lamp, t, still);
        if (lamp && !lamp.on && (still || since > COOL)) { lamps.delete(n.id); return; }
        if (lamp?.on) furthest = Math.max(furthest, way);
        if (lamp && since < (lamp.on ? RING : COOL)) busy = true;
        const hit = Math.min(Infinity, ...pulses.map(p => t - p - way / PACE).filter(x => x > 0)); // since the last pulse got here
        const flare = hit < 90 ? hit / 90 : Math.exp((90 - hit) / 380);
        flares.set(n.id, flare);
        const dim = alpha(n) * (n.done ? 0.55 : 1);
        const breath = still ? 0.72 : 0.68 + 0.08 * Math.sin(t / 640 + i * 2.4) + 0.05 * Math.sin(t / 233 + i);
        ctx.globalAlpha = dim * part(lamp ? (breath + 0.4 * flare) * b : 0.4 * flare);
        stamp(n.x, n.y, (n.r * 3.2 + 15) * (1 + 0.3 * flare));
        const ring = (age: number, reach: number, strength: number) => {
          const p = age / RING;
          if (still || p <= 0 || p >= 1) return;
          ctx.globalAlpha = dim * strength * (1 - p) ** 2; ctx.strokeStyle = C.glow; ctx.lineWidth = (0.6 + 1.2 * (1 - p)) / view.scale;
          ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 3 + (1 - (1 - p) ** 3) * reach, 0, Math.PI * 2); ctx.stroke();
        };
        if (!lamp || lamp.on) ring(hit, REACH[n.kind], 0.5);
        const pressed = !!lamp && struck?.id === n.id && lamp.at - struck.at < 1500;
        if (lamp?.on) ring(since, REACH[n.kind] * (pressed ? 1.9 : 0.9), pressed ? 0.95 : 0.7);
        // the spark where the contact closed
        const p = since / 420;
        if (!still && pressed && lamp!.on && p > 0 && p < 1) {
          ctx.globalAlpha = dim * (1 - p); ctx.strokeStyle = C.hot; ctx.lineWidth = 1.2 / view.scale;
          for (let k = 0; k < 11; k++) {
            const ang = k * 2.4 + struck!.at, out = n.r + 4 + (1 - (1 - p) ** 3) * (16 + ((k * 7) % 18)), end = out + (1 - p) * 7;
            ctx.beginPath(); ctx.moveTo(n.x + Math.cos(ang) * out, n.y + Math.sin(ang) * out); ctx.lineTo(n.x + Math.cos(ang) * end, n.y + Math.sin(ang) * end); ctx.stroke();
          }
        }
      });
      ctx.globalAlpha = 1;
      if (pulses.some(p => t - p < furthest / PACE + RING)) busy = true;
      burning = lamps.size > 0 || wires.size > 0;

      for (const n of nodes) {
        const hot = n.id === hoverId || n.id === selected || n === aimed;
        const r = n.r * (hot ? 1.25 : 1), lamp = lamps.get(n.id), b = part(brightness(lamp, t, still));
        const dot = (fill: string | CanvasGradient, size = r) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(n.x, n.y, size, 0, Math.PI * 2); ctx.fill(); };
        const ring = (color: string, width: number) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2); ctx.stroke(); };
        ctx.globalAlpha = alpha(n);
        if (n.kind === "goal") {
          // a goal is a ringed dot. The ring measures nothing
          ring(C.muted, 1.2 / root2);
          dot(hot ? C.ink : C.ink2);
        } else {
          const fills: Record<MapNode["kind"], string> = { root: C.ink, goal: C.ink2, project: C.muted, action: n.done ? C.rule3 : C.ink2, item: n.done ? C.rule : C.muted2 };
          // the node under the pointer, and the chosen one, take the signal colour
          dot(hot && !lamp?.on ? C.accent : fills[n.kind]);
          if (n.kind === "root") ring(C.rule3, 1 / view.scale);
        }
        if (b) {
          // lit: a filament is hotter in the middle than at its edge
          const size = r * (1 + 0.14 * (flares.get(n.id) ?? 0)), a = alpha(n) * b * (n.done ? 0.6 : 1);
          const filament = (middle: string, edge: string) => {
            const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r);
            g.addColorStop(0, middle); g.addColorStop(1, edge); dot(g, size);
          };
          ctx.globalAlpha = a;
          if (n.kind === "goal" || n.kind === "root") ring(C.glow, 1.2 / root2);
          if (!lamp!.on) { filament(C.glow, C.deep); ctx.globalAlpha = a * b ** 3; } // it cools through red
          filament(C.hot, C.glow);
        }
        // names: always for the centre, goals and projects; steps and today's
        // items when lit or zoomed in. They are drawn after every node, below.
        if (n.kind === "root" || n.kind === "goal" || n.kind === "project" || hot || view.scale > 1.5) names.push({ n, r, hot, a: alpha(n) });
        ctx.globalAlpha = 1;
      }
      // The names, most important first: the lit one, the centre, goals, then
      // projects, the high priority ones ahead of the rest. One that would land on
      // a name already drawn waits for a closer zoom or the pointer.
      names.sort((p, q) => Number(q.hot) - Number(p.hot) || RANK[p.n.kind] - RANK[q.n.kind] || Number(!!q.n.glow) - Number(!!p.n.glow));
      const taken: number[][] = [];
      ctx.textAlign = "center";
      for (const { n, r, hot, a } of names) {
        const fs = (n.kind === "item" ? 12 : 13) / root2;
        ctx.font = `${fs}px ${C.body}`;
        const text = clip(n.label, 26);
        const half = ctx.measureText(text).width / 2 + 3 / root2;
        // held over another dot, the carried one's name moves above it, clear of the other's own
        const over = aimed && n === drag?.node ? aimed : null;
        const x = over ? over.x : n.x;
        const y = over ? Math.min(n.y - r, over.y - over.r * 1.25 - 4) - 7 / root2 : n.y + r + 13 / root2;
        const box = [x - half, y - fs * 0.9, x + half, y + fs * 0.3];
        if (!hot && taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
        taken.push(box);
        ctx.globalAlpha = a;
        ctx.fillStyle = hot || n.glow ? C.ink : n.kind === "item" ? C.muted : C.ink2;
        ctx.fillText(text, x, y);
      }
      ctx.globalAlpha = 1;
    };

    // The loop runs only while something is changing: the layout is warm, a zoom is
    // easing, or an event asked for one more frame. With a light burning it also
    // runs for that, every frame while the light is on the move and twenty times a
    // second between pulses. With nothing lit, a map at rest costs nothing.
    const next = () => { window.clearTimeout(nap); if (!raf) raf = requestAnimationFrame(frame); };
    const wake = () => { asked = true; next(); };
    const frame = (now: number) => {
      raf = 0;
      const wanted = asked || heatRef.current >= COLD || !!view.anchor;
      if (!wanted && now - last < 10.5) { next(); return; } // on a fast screen the light keeps to about sixty
      last = now; asked = false;
      const warm = heatRef.current >= COLD && !drag?.with; // the map holds still while something is carried over it
      if (warm) { step(graphRef.current, heatRef.current); heatRef.current *= 0.985; }
      if (fitRef.current) frameAll();
      const easing = fitRef.current ? false : easeView();
      draw();
      if (warm || easing || asked) next();
      else if (burning && !calm.matches) { if (busy) next(); else nap = window.setTimeout(next, 45); }
    };
    // One press marks a dot and all it holds, or takes the mark off them.
    const mark = (id: string) => {
      const g = graphRef.current, n = g.nodes.find(x => x.id === id), all = holds(g, id);
      if (!n) return;
      struck = { id, at: performance.now() };
      const rows = g.nodes.filter(x => all.has(x.id) && x.kind !== "root").map(x => (x.kind === "item" ? x.id.slice(4) : x.refId!));
      opsRef.current.onFlag(rows, !n.glow, n.kind === "root" ? "" : n.label);
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      // paint at once, so a resize never shows an empty frame
      if (fitRef.current) frameAll();
      draw();
      if (burning) next();
    };
    relight();
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    // a new colourway needs one fresh frame
    const mo = new MutationObserver(wake);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    calm.addEventListener("change", wake);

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
          const node = drag.node, wp = toWorld(p.x, p.y), g = graphRef.current;
          if (!drag.with) {
            const own = holds(g, node.id); // all it holds comes along
            drag.with = g.nodes.filter(n => own.has(n.id)).map(n => ({ n, dx: n.x - node.x, dy: n.y - node.y }));
            leaveFit(); // the frame holds still while a node is carried
            setSelectedId(null); setCarry({ id: node.id, into: null });
          }
          for (const { n, dx, dy } of drag.with) { n.x = wp.x + dx; n.y = wp.y + dy; }
          // a project or a step carried over the queue can be let go there
          const outside = p.x < 0 || p.y < 0 || p.x > w || p.y > h;
          markQueue(outside && (drag.node.kind === "project" || drag.node.kind === "item") ? queueUnder(e) : null);
          // and one let go on another dot goes inside it
          const was = aimed;
          aimed = outside ? null : takerAt(p.x, p.y, new Set(drag.with.map(x => x.n)));
          if (aimed !== was) setCarry({ id: node.id, into: aimed?.id ?? null });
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
      const held = drag, into = e.type === "pointerup" ? aimed : null;
      drag = null; aimed = null;
      if (held?.with) { setCarry(null); heatRef.current = 0.6; } // what is let go settles in
      markQueue(null);
      if (!held) return;
      const moved = Math.hypot(p.x - held.ox, p.y - held.oy);
      const node = held.node ?? null;
      if (node && !held.with) {
        // a click chooses a node, a second click lets it go; with Shift it marks it
        if (e.shiftKey) { if (e.type === "pointerup") mark(node.id); }
        else setSelectedId(cur => (cur === node.id || node.kind === "root" ? null : node.id));
      } else if (node && node.refId) {
        const outside = p.x < 0 || p.y < 0 || p.x > w || p.y > h;
        if (outside && queueUnder(e)) {
          if (node.kind === "project") opsRef.current.onToQueue(node.refId);
          if (node.kind === "item") opsRef.current.onExtract(node.refId, node.id.slice(4));
        } else if (into && into.id !== (node.guess ? null : node.parentId)) opsRef.current.onMove(refOf(node)!, refOf(into));
      } else if (held.panning && moved < 6) {
        setSelectedId(null);
      }
      wake();
    };
    const onPointerLeave = () => { if (!drag && hoverId) { hoverId = null; wake(); } };
    const onDblClick = (e: MouseEvent) => {
      if (e.shiftKey) return; // two marks, not a double click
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
      wake, relight, mark,
      // while a queue row is carried over the map, light what it would go into
      aim: (cx, cy) => {
        const n = cx === null ? null : (() => { const r = canvas.getBoundingClientRect(); return takerAt(cx - r.left, (cy ?? 0) - r.top, new Set(graphRef.current.nodes.filter(x => x.kind === "item" || x.kind === "root"))); })();
        if ((n?.id ?? null) !== hoverId) { hoverId = n?.id ?? null; wake(); }
        return n;
      },
    };
    return () => {
      engine.current = null;
      cancelAnimationFrame(raf); window.clearTimeout(nap); calm.removeEventListener("change", wake); ro.disconnect(); mo.disconnect(); markQueue(null);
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

  // a press anywhere off the card lets go of the chosen thing; the map itself
  // tells a press on open ground from a drag, and its rows choose for themselves
  useEffect(() => {
    if (!selectedId) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(".stage-card, .stage-canvas, .stage-tools, .stage-index, .toast, .scrim")) setSelectedId(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [selectedId]);

  const refit = () => { fitRef.current = true; setFitted(true); engine.current?.wake(); };
  // a new thing goes inside what is chosen, or hangs off the centre
  const into = selectedId ? refOf(built.nodes.find(n => n.id === selectedId) ?? built.nodes[0]) : null, room = into?.kind === "action" ? null : into;
  const submit = async () => {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    try { await onAdd(title, room); } finally { setBusy(false); }
    setDraft("");
    if (!room) setAdding(false); // inside something, the box stays for the next one
  };

  // what the chosen node stands for
  const sel = selectedId ? built.nodes.find(n => n.id === selectedId) ?? null : null;
  const selGoal = sel?.kind === "goal" ? goals.find(g => g.id === sel.refId) ?? null : null;
  const selProject = sel && (sel.kind === "project" || sel.kind === "item") ? projects.find(p => p.id === sel.refId) ?? null : null;
  const selStep = sel?.kind === "item" ? selProject?.items.find(it => `itm-${it.id}` === sel.id) ?? null : null;
  const selAction = sel?.kind === "action" ? actions.find(a => a.id === sel.refId) ?? null : null;
  const nodeOf = (id: string | null | undefined) => built.nodes.find(n => n.id === id) ?? null;
  const kids = (id: string) => built.nodes.filter(n => n.parentId === id && (n.kind === "goal" || n.kind === "project"));
  const countLine = (id: string) => { const n = kids(id).length; return n ? `${n} ${n === 1 ? "thing" : "things"} inside` : "Nothing inside yet"; };
  // one thing let go on another, by the names of their dots. Never into itself or its own
  const put = (id: string, to: string) => {
    const n = nodeOf(id), t = nodeOf(to), what = n && refOf(n);
    if (!n || !t || !what || t.kind === "action" || holds(built, id).has(to) || (n.parentId === to && !n.guess)) return;
    onMove(what, refOf(t));
  };
  const close = (
    <button type="button" className="icon-btn icon-btn--bare x" aria-label="Close" onClick={() => setSelectedId(null)}><Icon name="close" size={12} /></button>
  );
  // where the chosen thing sits: moved from here without dragging, or taken out
  const parent = nodeOf(sel?.parentId), own = sel ? holds(built, sel.id) : null;
  const place = sel && parent && (
    <div className="inside">
      <label>
        <span className="meta">Inside</span>
        <select className="field" value={parent.id} onChange={(e) => { setSelectedId(null); put(sel.id, e.target.value); }}>
          <option value="root">Nothing, it stands on its own</option>
          {built.nodes.filter(n => (n.kind === "goal" || n.kind === "project") && !own!.has(n.id)).map(n => <option key={n.id} value={n.id}>{clip(n.label, 60)}</option>)}
        </select>
      </label>
      {parent.kind !== "root" && (
        <button type="button" className="btn" onClick={() => { setSelectedId(null); put(sel.id, "root"); }} title={`Take it out of ${parent.label}. Everything inside it stays inside it`}>Detach</button>
      )}
      {sel.guess && parent.kind !== "root" && (
        <p className="meta">A guess, from shared words. <button type="button" className="btn btn--bare" onClick={() => put(sel.id, parent.id)}>Keep it here</button></p>
      )}
    </div>
  );
  const addBox = (
    <input
      autoFocus className="field" value={draft} disabled={busy}
      onChange={(e) => setDraft(e.target.value)}
      // a press elsewhere closes it; words not saved yet wait in it for the next time
      onBlur={(e) => { if (!busy && !e.currentTarget.disabled && !(e.relatedTarget as Element | null)?.closest("[aria-expanded]")) setAdding(false); }}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); submit(); }
        if (e.key === "Escape") { e.stopPropagation(); setAdding(false); setDraft(""); }
      }}
      placeholder={room ? "Name it, then Enter" : "New project, then Enter"}
      aria-label={room ? `Something new inside ${sel!.label}` : "New project name"}
    />
  );
  const addKey = adding ? addBox : <button type="button" className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={12} />Add inside</button>;
  const flagKey = sel && (
    <div className="acts flag">
      {sel.kind !== "action" && addKey}
      <button
        type="button" className="btn" aria-pressed={!!sel.glow} onClick={() => engine.current?.mark(sel.id)}
        title={`${sel.glow ? "Take the mark off it" : "Mark it"}, and everything under it. Shift-click on its dot does the same`}
      ><Icon name="star" size={12} />High priority</button>
    </div>
  );
  const empty = !loading && goals.length === 0 && projects.length === 0;
  // The list beside the open map: the same things in the same order of what holds
  // what, each a row that can be dragged onto another.
  const branch = (n: MapNode): React.ReactNode => {
    const inner = kids(n.id), p = n.kind === "project" ? projects.find(x => x.id === n.refId) : null, finish = n.kind === "goal" ? goals.find(g => g.id === n.refId)?.finish : "";
    return (
      <li key={n.id}>
        <button
          type="button" className={overRow === n.id ? "index-row is-over" : "index-row"} data-kind={n.kind} aria-pressed={selectedId === n.id}
          onClick={(e) => (e.shiftKey ? engine.current?.mark(n.id) : setSelectedId(cur => (cur === n.id ? null : n.id)))}
          onDoubleClick={() => { if (p) onOpenProject(p.id); }}
          title={n.kind === "project" ? "Drag it onto anything to put it inside. Double-click to open it" : "Drag it onto anything to put it inside"}
          draggable={!n.refId!.startsWith("temp-")}
          onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData("text/plain", n.id); e.dataTransfer.setData("x-map/thing", ""); e.dataTransfer.effectAllowed = "move"; setCarry({ id: n.id, into: null }); }}
          onDragEnd={() => { setCarry(null); setOverRow(null); }}
          {...takes(n.id)}
        >
          <span className="t">{n.label}</span>
          {n.glow && <Star />}
          {n.guess && n.parentId !== "root" && <span className="fig" title="Placed here by shared words">guess</span>}
          {p && p.items.length > 0 && <span className="fig" title="Steps checked">{p.items.filter(it => it.checked).length}/{p.items.length}</span>}
        </button>
        {finish && <p className="note">Done when {finish}</p>}
        {inner.length > 0 && <ul>{inner.map(branch)}</ul>}
      </li>
    );
  };
  const takes = (id: string) => {
    const can = () => !!carry && carry.id !== id && !holds(built, carry.id).has(id);
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes("x-map/thing")) return;
        e.stopPropagation();
        if (!can()) { setOverRow(null); return; }
        e.preventDefault(); e.dataTransfer.dropEffect = "move";
        if (overRow !== id) { setOverRow(id); setCarry(c => c && { ...c, into: id }); }
      },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setOverRow(cur => (cur === id ? null : cur)); setCarry(c => (c?.into === id ? { ...c, into: null } : c)); } },
      onDrop: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes("x-map/thing")) return;
        e.preventDefault(); e.stopPropagation(); setOverRow(null); setCarry(null);
        put(e.dataTransfer.getData("text/plain"), id);
      },
    };
  };
  const held = nodeOf(carry?.id), onto = nodeOf(carry?.into);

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
          const target = engine.current?.aim(e.clientX, e.clientY) ?? null, to = target && refOf(target);
          engine.current?.aim(null);
          setOver(false);
          if (!id) return;
          onFile(id, to);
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
          {adding && !room && addBox}
          <button
            type="button" className="btn btn--bare" disabled={!undoNext} onClick={onUndo}
            title={undoNext ? `Undo: ${undoNext} (Ctrl+Z)` : "Nothing to undo"}
          ><Icon name="undo" size={13} />Undo</button>
          {!fitted && <button type="button" className="btn btn--bare" onClick={refit} title="Frame the whole map again">Fit</button>}
          <button
            type="button" className="icon-btn icon-btn--bare"
            aria-label={adding ? "Cancel" : room ? `Add something inside ${sel!.label}` : "Add a project"} aria-expanded={adding}
            title={adding ? "Cancel" : room ? "Add something inside this" : "Add a project"}
            onClick={() => { if (adding) setDraft(""); setAdding(!adding); }}
          ><Icon name={adding ? "close" : "plus"} size={14} /></button>
          <ExpandButton name="the map" open={open} onToggle={onToggle} />
        </div>

        {over ? (
          <p className="stage-hint">Drop it on a goal or a project to put it inside, or on open ground to keep it as a project of its own.</p>
        ) : held ? (
          <p className="stage-hint" role="status">{!onto ? <>Drop <b>{clip(held.label, 40)}</b> on anything to put it inside</> : onto.kind === "root" ? <>Let go and <b>{clip(held.label, 40)}</b> stands on its own</> : <>Let go to put <b>{clip(held.label, 40)}</b> inside <b>{clip(onto.label, 40)}</b></>}</p>
        ) : empty ? (
          <p className="stage-hint">Nothing on the map yet. Add a project with the plus, or drop a queue row here.</p>
        ) : null}

        {selGoal && (
          <aside className="stage-card" aria-label={selGoal.title}>
            {close}
            <h3 className="name">{selGoal.title}</h3>
            <span className="meta">Goal. {countLine(selGoal.id)}</span>
            {place}
            {flagKey}
            <DoneWhen key={selGoal.id} goal={selGoal} onSave={onSaveFinish} />
            {selGoal.notes?.trim() ? <><span className="meta">From the morning routine</span><p className="note">{unscored(selGoal.notes)}</p></> : null}
            {vault ? <div className="acts"><a className="btn" href={noteUrl(vault, "Goals", selGoal.title)}>Open note</a></div> : null}
          </aside>
        )}
        {selProject && !selStep && (
          <aside className="stage-card" aria-label={selProject.title}>
            {close}
            <h3 className="name">{selProject.title}</h3>
            <span className="meta">Project{stepsLine(selProject)}</span>
            {place}
            {flagKey}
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
            {place}
            {flagKey}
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
            {place}
            {flagKey}
            {selAction.notes?.trim() ? <p className="note">{selAction.notes}</p> : null}
            <div className="acts">
              <button type="button" className="btn btn--primary" onClick={() => onOpenAction(selAction.id)}>Open the plan</button>
            </div>
          </aside>
        )}
      </div>

      {open && (
        <aside className="stage-index" aria-label="Goals and projects, and what is inside them">
          <header className="pane-head">
            <h3>What’s inside what</h3>
          </header>
          <div className="pane-body">
            <ul className="index-tree">{kids("root").map(branch)}</ul>
            {carry && held && held.parentId !== "root" && <p className={overRow === "root" ? "index-out is-over" : "index-out"} {...takes("root")}>Drop it here to take it out</p>}
            {goals.length === 0 && projects.length === 0 && <p className="pane-empty">No goals or projects yet.</p>}
          </div>
        </aside>
      )}
    </section>
  );
}
