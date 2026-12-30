// A file on its way over the window, for the two boxes that take one: the
// shelf, in the dock, and the bucket. Both light up as soon as it comes in from
// anywhere on the computer, so there is something big to aim for.
//
//   "outside"  a file from another window
//   "shelf"    one of the shelf's own files, on its way out: the bucket may
//              still want it, the shelf has it already
//   "bucket"   one of the bucket's, on its way out: neither asks for it, and the
//              shelf still takes it
//
// A drag that began on the page (a row, a picture) is neither.
//
// While this is in use a file let go anywhere else on the page does nothing.
// Left alone, the browser would open it in place of the board.

import { useRef, useSyncExternalStore } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export type FileDrag = "outside" | "shelf" | "bucket" | null;

const SHELF_MS = 30_000; // a drag off the shelf is over by then, whatever was heard
const BACK_MS = 3_000; // once it has left the window, how long it may take to turn round

let now: FileDrag = null;
let ours = false; // the drag began on this page
let shelfUntil = 0;
let source: "shelf" | "bucket" = "shelf"; // where the file on its way out came from
const readers = new Set<() => void>();

const set = (next: FileDrag) => {
  if (next === now) return;
  now = next;
  readers.forEach((tell) => tell());
};

export const hasFiles = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes("Files");

/** The app has started a real drag of a file on the shelf, or in the bucket. The page is not told when it ends. */
export const shelfFileOut = (from: typeof source = "shelf") => { source = from; shelfUntil = performance.now() + SHELF_MS; };
/** ...or it could not be started after all. */
export const shelfFileBack = () => { shelfUntil = 0; };

const onOver = (e: DragEvent) => {
  if (!ours && hasFiles(e.dataTransfer)) set(performance.now() < shelfUntil ? source : "outside");
};
// Nothing is entered in its place: it left the window, or was called off. What
// comes in some time after a shelf file left is another file.
const onLeave = (e: DragEvent) => {
  if (e.relatedTarget) return;
  if (now && now !== "outside") shelfUntil = Math.min(shelfUntil, performance.now() + BACK_MS);
  set(null);
};
// after the box it was let go on has had it
const onDrop = () => { setTimeout(() => { shelfUntil = 0; set(null); }, 0); };
const onStart = () => { ours = true; };
const onEnd = () => { ours = false; };
// The page hears nothing of the pointer during a drag, so the first it hears
// with no button held means the drag is over.
const onPointer = (e: PointerEvent) => {
  if (e.type === "pointermove" && e.buttons) return;
  ours = false;
  shelfUntil = 0;
  set(null);
};
const refuse = (e: DragEvent) => {
  if (e.defaultPrevented || !hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  if (e.type === "dragover") e.dataTransfer!.dropEffect = "none";
};

function listen(on: boolean) {
  const turn = on ? window.addEventListener : window.removeEventListener;
  const each = turn.bind(window) as (type: string, fn: (e: never) => void, capture?: boolean) => void;
  each("dragenter", onOver, true);
  each("dragover", onOver, true);
  each("dragleave", onLeave, true);
  each("drop", onDrop, true);
  each("dragstart", onStart, true);
  each("dragend", onEnd, true);
  each("pointermove", onPointer, true);
  each("pointerdown", onPointer, true);
  each("dragover", refuse);
  each("drop", refuse);
}

function subscribe(tell: () => void) {
  if (!readers.size) listen(true);
  readers.add(tell);
  return () => {
    readers.delete(tell);
    if (!readers.size) listen(false);
  };
}

export const useFileDrag = (): FileDrag => useSyncExternalStore(subscribe, () => now, () => null);

// Dragging out: a press and about 4px of travel with the button still down hands
// the thing to the app, which starts a real Windows drag of it as a file.
export function useLift<T>(ready: boolean, start: (it: T) => void, down?: (it: T) => void) {
  const press = useRef<{ it: T; x: number; y: number } | null>(null);
  const went = useRef(false); // the press became a drag, so it is no click
  return {
    went,
    of: (it: T) => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
        went.current = false;
        if (e.button !== 0) return;
        press.current = { it, x: e.clientX, y: e.clientY };
        if (ready) down?.(it);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the press still counts */ }
      },
      onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
        const p = press.current;
        if (!p || !ready) return;
        if (!(e.buttons & 1)) { press.current = null; return; }
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
        press.current = null;
        went.current = true;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
        start(p.it);
      },
      onPointerUp: () => { press.current = null; },
      onPointerCancel: () => { press.current = null; },
    }),
  };
}
