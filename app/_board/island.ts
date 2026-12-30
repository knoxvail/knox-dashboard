// The bridge to the desktop app's own tools for the dock: the clipboard
// history, grab text and the shelf. Every native call the
// dock makes goes through here, over the same raw bridge frame.tsx uses
// (window.__TAURI_INTERNALS__.invoke), which only exists inside the app.
//
// getIsland() resolves to null in a normal browser tab, during the server
// render, or when the app does not answer island_hello, and the dock then
// leaves those tools out.
//
// For working on the page without the app: on localhost only, with
// localStorage "island_mock" set to "1", it resolves to a stand-in that keeps
// the same contract with made-up items (mockIsland below). Two more keys steer
// the stand-in: "island_mock_grab" set to no-text, failed or cancelled picks
// how a grab ends, and "island_mock_fail" set to a command name (or "all")
// makes that command fail, to see the error notes.

import { useCallback, useEffect, useRef, useState } from "react";

export type ClipItem = {
  id: string;
  kind: "text" | "image" | "files";
  /** text: the first 120 characters, spaces collapsed; files: the names; image: "" */
  preview: string;
  /** images only: a data:image/png URL at most 160px tall */
  thumb?: string;
  /** false when only the small picture of an image is kept, so it can't be copied or dragged */
  full?: boolean;
  /** when it was copied, in ms since 1970 */
  at: number;
  pinned: boolean;
};

export type ShelfItem = {
  id: string;
  name: string;
  size: number;
  at: number;
  source: "shelf" | "downloads";
  thumb?: string;
};

export type GrabOutcome = { seq: number; ok: boolean; lines?: number; reason?: "cancelled" | "no-text" | "failed" };

export type IslandRev = { clip: number; shelf: number; grab: GrabOutcome | null };

export type Island = {
  rev(): Promise<IslandRev>;
  clipList(): Promise<ClipItem[]>;
  clipCopy(id: string): Promise<void>;
  clipPin(id: string, pinned: boolean): Promise<void>;
  clipRemove(id: string): Promise<void>;
  /** starts a native drag of a copied picture as a PNG file of that name; call it while the button is still held */
  clipDrag(id: string, name: string): Promise<void>;
  /** opens the snip overlay; the outcome comes back in rev().grab with a new seq */
  grabText(): Promise<void>;
  /** shelf files newest first, then the three newest files in Downloads */
  shelfList(): Promise<ShelfItem[]>;
  shelfSave(bytes: Uint8Array, name: string): Promise<ShelfItem>;
  shelfOpen(id: string): Promise<void>;
  shelfShow(id: string): Promise<void>;
  /** shelf files only; they go to the Recycle Bin */
  shelfRemove(id: string): Promise<void>;
  /** starts a native drag of the file; call it while the button is still held */
  shelfDrag(id: string): Promise<void>;
  /** hands over one of the bucket's files, to be dragged out; not in an app older than version 3 */
  bucketPut?(id: string, name: string, bytes: Uint8Array): Promise<void>;
  /** starts a native drag of a file handed over; call it while the button is still held */
  bucketDrag?(id: string): Promise<void>;
};

type InvokeOptions = { headers?: Record<string, string> };
type Invoke = (cmd: string, args?: unknown, options?: InvokeOptions) => Promise<unknown>;
type IslandWindow = Window & { __TAURI_INTERNALS__?: { invoke?: Invoke } };

function bridge(): Invoke | null {
  const t = typeof window === "undefined" ? undefined : (window as IslandWindow).__TAURI_INTERNALS__;
  return t && typeof t.invoke === "function" ? t.invoke.bind(t) : null;
}

const isLocalHost = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);

function mockSetting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

// the stand-in is for this machine only, and only when asked for
function wantsMock(): boolean {
  return isLocalHost() && mockSetting("island_mock") === "1";
}

// Errors from the app are short plain sentences already. Anything else
// becomes one.
export function errorText(e: unknown): string {
  if (typeof e === "string" && e.trim()) return e.trim();
  if (e instanceof Error && e.message) return e.message;
  return "The app didn\u2019t answer.";
}

function wrap(invoke: Invoke, version: number): Island {
  const run = (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args).then(() => undefined);
  return {
    rev: () => invoke("island_rev") as Promise<IslandRev>,
    clipList: () => invoke("clip_list") as Promise<ClipItem[]>,
    clipCopy: (id) => run("clip_copy", { id }),
    clipPin: (id, pinned) => run("clip_pin", { id, pinned }),
    clipRemove: (id) => run("clip_remove", { id }),
    clipDrag: (id, name) => run("clip_drag", { id, name }),
    grabText: () => run("grab_text"),
    shelfList: () => invoke("shelf_list") as Promise<ShelfItem[]>,
    // the file goes over as raw bytes, its name in a header
    shelfSave: (bytes, name) => invoke("shelf_save", bytes, { headers: { "x-name": encodeURIComponent(name) } }) as Promise<ShelfItem>,
    shelfOpen: (id) => run("shelf_open", { id }),
    shelfShow: (id) => run("shelf_show", { id }),
    shelfRemove: (id) => run("shelf_remove", { id }),
    shelfDrag: (id) => run("shelf_drag", { id }),
    ...(version >= 3 && {
      bucketPut: (id: string, name: string, bytes: Uint8Array) => invoke("bucket_put", bytes, { headers: { "x-id": encodeURIComponent(id), "x-name": encodeURIComponent(name) } }).then(() => undefined),
      bucketDrag: (id: string) => run("bucket_drag", { id }),
    }),
  };
}

async function connect(): Promise<Island | null> {
  if (wantsMock()) return mockIsland();
  const invoke = bridge();
  if (!invoke) return null;
  let version = 0;
  try {
    // an app that never answers counts as one without the tools
    const hello = (await Promise.race([
      invoke("island_hello"),
      new Promise((_, no) => setTimeout(() => no(new Error("no answer")), 4000)),
    ])) as { version?: unknown } | null;
    if (!hello || typeof hello.version !== "number" || hello.version < 1) return null;
    version = hello.version;
  } catch {
    return null; // an app from before the tools, or one that turned them off
  }
  return wrap(invoke, version);
}

let asked: Promise<Island | null> | null = null;

/** The app's tools, or null where there are none. Asked once per page. */
export function getIsland(): Promise<Island | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!asked) asked = connect();
  return asked;
}

// ---- Hooks ------------------------------------------------------------------

/** The app's tools once known; null until then, and for good where there are none. */
export function useIsland(): Island | null {
  const [island, setIsland] = useState<Island | null>(null);
  useEffect(() => {
    let alive = true;
    getIsland().then((found) => {
      if (alive) setIsland(found);
    });
    return () => {
      alive = false;
    };
  }, []);
  return island;
}

const POLL_MS = 1000;

const sameRev = (a: IslandRev, b: IslandRev) =>
  a.clip === b.clip &&
  a.shelf === b.shelf &&
  (a.grab?.seq ?? null) === (b.grab?.seq ?? null) &&
  (a.grab?.ok ?? null) === (b.grab?.ok ?? null) &&
  (a.grab?.lines ?? null) === (b.grab?.lines ?? null) &&
  (a.grab?.reason ?? null) === (b.grab?.reason ?? null);

/**
 * The app's change counters, asked once a second while the page is showing
 * and not at all while it is hidden. The same object comes back until
 * something changes, so a quiet second renders nothing.
 */
export function useIslandRev(island: Island | null): IslandRev | null {
  const [rev, setRev] = useState<IslandRev | null>(null);
  useEffect(() => {
    if (!island) return;
    let alive = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const showing = () => document.visibilityState === "visible";
    const ask = async () => {
      timer = null;
      if (!alive || running || !showing()) return;
      running = true;
      try {
        const next = await island.rev();
        if (alive && next) setRev((prev) => (prev && sameRev(prev, next) ? prev : next));
      } catch {
        // keep the last answer; the next second asks again
      }
      running = false;
      if (alive && showing() && timer === null) timer = setTimeout(ask, POLL_MS);
    };
    const onVisibility = () => {
      if (!showing()) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      } else if (!running && timer === null) {
        void ask();
      }
    };
    void ask();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [island]);
  return rev;
}

export type IslandList<T> = {
  /** null until the first answer */
  items: T[] | null;
  error: string | null;
  /** ask again now */
  refresh: () => void;
  /** change the list on the page ahead of the app, for an edit that is on its way */
  edit: (change: (items: T[]) => T[]) => void;
};

function useIslandList<T>(island: Island | null, num: number | undefined, read: (island: Island) => Promise<T[]>): IslandList<T> {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const reader = useRef(read);
  reader.current = read;
  const refresh = useCallback(() => {
    if (!island) return;
    const mine = ++turn.current;
    reader.current(island).then(
      (list) => {
        if (turn.current !== mine) return;
        setItems(Array.isArray(list) ? list : []);
        setError(null);
      },
      (e) => {
        if (turn.current === mine) setError(errorText(e));
      },
    );
  }, [island]);
  // a new number from island_rev means the list changed
  useEffect(() => {
    if (num !== undefined) refresh();
  }, [num, refresh]);
  const edit = useCallback((change: (items: T[]) => T[]) => setItems((cur) => (cur ? change(cur) : cur)), []);
  return { items, error, refresh, edit };
}

const readClips = (island: Island) => island.clipList();
const readShelf = (island: Island) => island.shelfList();

/** clip_list, asked again whenever island_rev's clip number changes */
export function useClipList(island: Island | null, num: number | undefined): IslandList<ClipItem> {
  return useIslandList(island, num, readClips);
}

/** shelf_list, asked again whenever island_rev's shelf number changes */
export function useShelfList(island: Island | null, num: number | undefined): IslandList<ShelfItem> {
  return useIslandList(island, num, readShelf);
}

// ---- The stand-in -------------------------------------------------------------
// Keeps the contract: the same calls and shapes, the counters in rev() moving
// when a list changes, the clipboard newest first. Every item is made up.

const MIN = 60_000;

// a small flat picture, for a copied image and a photo on the shelf
function picture(w: number, h: number, ground: string, shape: string): string | undefined {
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    if (!g) return undefined;
    g.fillStyle = ground;
    g.fillRect(0, 0, w, h);
    g.fillStyle = shape;
    g.fillRect(w * 0.1, h * 0.58, w * 0.8, h * 0.28);
    g.fillRect(w * 0.64, h * 0.14, h * 0.26, h * 0.26);
    return c.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

function mockIsland(): Island {
  const now = Date.now();
  let made = 0;
  const id = () => `mock-${(made += 1)}`;
  let clipRev = 1;
  let shelfRev = 1;
  let grab: GrabOutcome | null = null;

  let clips: ClipItem[] = [
    { id: id(), kind: "text", preview: "Can we move the walkthrough to Thursday at 10? The east wing is still being painted this week.", at: now - 1 * MIN, pinned: false },
    { id: id(), kind: "image", preview: "", thumb: picture(256, 160, "#5b6470", "#a9b1ba"), at: now - 6 * MIN, pinned: false, full: true },
    { id: id(), kind: "image", preview: "", thumb: picture(240, 160, "#e9e4da", "#7c8f80"), at: now - 25 * MIN, pinned: false, full: true },
    { id: id(), kind: "image", preview: "", thumb: picture(120, 160, "#b9c4cc", "#6d5a48"), at: now - 70 * MIN, pinned: false, full: true },
    { id: id(), kind: "image", preview: "", thumb: picture(320, 90, "#6d6253", "#c9b79c"), at: now - 5 * 60 * MIN, pinned: true, full: true },
    { id: id(), kind: "image", preview: "", thumb: picture(256, 160, "#3f5147", "#cfd8cf"), at: now - 27 * 60 * MIN, pinned: false, full: true },
    { id: id(), kind: "files", preview: "site-plan.pdf, unit-photos.zip", at: now - 14 * MIN, pinned: false },
    { id: id(), kind: "text", preview: "https://example.com/forms/move-in-checklist", at: now - 40 * MIN, pinned: true },
    { id: id(), kind: "text", preview: "Thanks, the signed copy is attached.", at: now - 2 * 60 * MIN, pinned: false },
    { id: id(), kind: "text", preview: "Parking is behind the building, second gate on the left.", at: now - 26 * 60 * MIN, pinned: false },
  ];
  let files: ShelfItem[] = [
    { id: id(), name: "floor-plan.pdf", size: 2_400_000, at: now - 20 * MIN, source: "shelf" },
    { id: id(), name: "lobby-photo.png", size: 840_000, at: now - 3 * 60 * MIN, source: "shelf", thumb: picture(96, 96, "#6d6253", "#c9b79c") },
    { id: id(), name: "notes.txt", size: 3_100, at: now - 30 * 60 * MIN, source: "shelf" },
  ];
  const downloads: ShelfItem[] = [
    { id: id(), name: "export.csv", size: 52_000, at: now - 9 * MIN, source: "downloads" },
    { id: id(), name: "invoice-1042.pdf", size: 120_000, at: now - 5 * 60 * MIN, source: "downloads" },
  ];

  const later = <T,>(value: T, ms = 90) => new Promise<T>((done) => setTimeout(() => done(value), ms));
  // a command asked to fail, for seeing the error notes
  const failing = (cmd: string) => {
    const f = mockSetting("island_mock_fail");
    return f === "all" || f === cmd;
  };
  const act = <T,>(cmd: string, work: () => T | Promise<T>, ms?: number): Promise<T> => {
    if (failing(cmd)) return new Promise((_, no) => setTimeout(() => no("The app couldn\u2019t do that just now."), 90));
    try {
      const out = work();
      return out instanceof Promise ? out : later(out, ms);
    } catch (e) {
      return Promise.reject(e);
    }
  };
  const handed = new Map<string, string>();
  const listed = () => [...clips].sort((a, b) => b.at - a.at);
  const findFile = (key: string) => files.concat(downloads).find((f) => f.id === key);

  return {
    rev: () => later({ clip: clipRev, shelf: shelfRev, grab }, 15),
    clipList: () => act("clip_list", () => listed()),
    clipCopy: (key) =>
      act("clip_copy", () => {
        if (!clips.some((c) => c.id === key)) throw "That item isn\u2019t in the history anymore.";
        clips = clips.map((c) => (c.id === key ? { ...c, at: Date.now() } : c));
        clipRev += 1;
      }),
    clipPin: (key, pinned) =>
      act("clip_pin", () => {
        clips = clips.map((c) => (c.id === key ? { ...c, pinned } : c));
        clipRev += 1;
      }),
    clipRemove: (key) =>
      act("clip_remove", () => {
        clips = clips.filter((c) => c.id !== key);
        clipRev += 1;
      }),
    clipDrag: (key) =>
      act("clip_drag", () => {
        if (!clips.some((c) => c.id === key && c.kind === "image")) throw "That item isn\u2019t in the history anymore.";
      }),
    grabText: () =>
      act("grab_text", () => {
        // the snip, read two seconds later
        setTimeout(() => {
          const seq = (grab?.seq ?? 0) + 1;
          const how = mockSetting("island_mock_grab");
          if (how === "no-text" || how === "failed" || how === "cancelled") {
            grab = { seq, ok: false, reason: how };
            return;
          }
          grab = { seq, ok: true, lines: 3 };
          clips = [{ id: id(), kind: "text", preview: "Unit 214 Move-in Tuesday Keys at the front desk", at: Date.now(), pinned: false }, ...clips];
          clipRev += 1;
        }, 2000);
      }),
    shelfList: () => act("shelf_list", () => [...files].sort((a, b) => b.at - a.at).concat(downloads)),
    shelfSave: (bytes, name) =>
      act(
        "shelf_save",
        () => {
          const item: ShelfItem = { id: id(), name, size: bytes.byteLength, at: Date.now(), source: "shelf" };
          files = [item, ...files];
          shelfRev += 1;
          return item;
        },
        250,
      ),
    shelfOpen: (key) =>
      act("shelf_open", () => {
        if (!findFile(key)) throw "That file isn\u2019t there anymore.";
      }),
    shelfShow: (key) =>
      act("shelf_show", () => {
        if (!findFile(key)) throw "That file isn\u2019t there anymore.";
      }),
    shelfRemove: (key) =>
      act("shelf_remove", () => {
        if (!files.some((f) => f.id === key)) throw "Only shelf files can be removed.";
        files = files.filter((f) => f.id !== key);
        shelfRev += 1;
      }),
    shelfDrag: (key) =>
      act("shelf_drag", () => {
        if (!findFile(key)) throw "That file isn\u2019t there anymore.";
      }),
    bucketPut: (key, name) => act("bucket_put", () => { handed.set(key, name); }),
    bucketDrag: (key) =>
      act("bucket_drag", () => {
        if (!handed.has(key)) throw "That file isn\u2019t ready yet. Try again.";
      }),
  };
}
