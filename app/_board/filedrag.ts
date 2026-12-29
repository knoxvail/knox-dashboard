// A file on its way over the window, for the two boxes that take one: the
// shelf, in the dock, and the bucket. Both light up as soon as it comes in from
// anywhere on the computer, so there is something big to aim for.
//
//   "outside"  a file from another window
//   "shelf"    one of the shelf's own files, on its way out: the bucket may
//              still want it, the shelf has it already
//
// A drag that began on the page (a row, a picture) is neither.
//
// While this is in use a file let go anywhere else on the page does nothing.
// Left alone, the browser would open it in place of the board.

import { useSyncExternalStore } from "react";

export type FileDrag = "outside" | "shelf" | null;

const SHELF_MS = 30_000; // a drag off the shelf is over by then, whatever was heard
const BACK_MS = 3_000; // once it has left the window, how long it may take to turn round

let now: FileDrag = null;
let ours = false; // the drag began on this page
let shelfUntil = 0;
const readers = new Set<() => void>();

const set = (next: FileDrag) => {
  if (next === now) return;
  now = next;
  readers.forEach((tell) => tell());
};

export const hasFiles = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes("Files");

/** The app has started a real drag of a file on the shelf. The page is not told when it ends. */
export const shelfFileOut = () => { shelfUntil = performance.now() + SHELF_MS; };
/** ...or it could not be started after all. */
export const shelfFileBack = () => { shelfUntil = 0; };

const onOver = (e: DragEvent) => {
  if (!ours && hasFiles(e.dataTransfer)) set(performance.now() < shelfUntil ? "shelf" : "outside");
};
// Nothing is entered in its place: it left the window, or was called off. What
// comes in some time after a shelf file left is another file.
const onLeave = (e: DragEvent) => {
  if (e.relatedTarget) return;
  if (now === "shelf") shelfUntil = Math.min(shelfUntil, performance.now() + BACK_MS);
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
