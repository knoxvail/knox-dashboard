"use client";

// The desktop app's own window keys: minimize, maximize (restore while the
// window fills the screen) and close. The app (desktop/) shows this page in a
// window that opens with the system title bar; the boot script in layout.tsx
// asks the window to drop it and then marks <html data-titlebar="own">. Only
// then do these keys show, flush in the top right corner where the system's
// were. In a browser, or in a window that kept its title bar, nothing renders.
//
// The keys call the window commands through Tauri's own bridge, the same one
// its drag script uses for the deck (data-tauri-drag-region). The app grants
// this page those window commands and nothing else
// (desktop/src-tauri/capabilities/default.json).

import { useEffect, useState } from "react";

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type FrameWindow = Window & { __TAURI_INTERNALS__?: { invoke?: Invoke } };

function bridge(): Invoke | null {
  const t = typeof window === "undefined" ? undefined : (window as FrameWindow).__TAURI_INTERNALS__;
  return t && typeof t.invoke === "function" ? t.invoke.bind(t) : null;
}

function windowCommand(cmd: string) {
  bridge()?.(`plugin:window|${cmd}`).catch(() => {});
}

// The system's own caption glyphs (Segoe Fluent Icons on Windows 11, Segoe
// MDL2 Assets on Windows 10), so the keys read exactly like the ones they
// replace.
const GLYPH = { minimize: "\uE921", maximize: "\uE922", restore: "\uE923", close: "\uE8BB" };

export function WindowKeys() {
  const [own, setOwn] = useState(false);
  const [maxed, setMaxed] = useState(false);

  // The mark lands when the window confirms, which can be just after the
  // first render, so watch for it.
  useEffect(() => {
    const root = document.documentElement;
    const check = () => setOwn(root.dataset.titlebar === "own" && bridge() !== null);
    check();
    const watch = new MutationObserver(check);
    watch.observe(root, { attributes: true, attributeFilter: ["data-titlebar"] });
    return () => watch.disconnect();
  }, []);

  // Maximize turns into restore while the window fills the screen. Snapping,
  // the keyboard (Win+Up) and a double click on the deck all resize the page,
  // so every resize asks the window again.
  useEffect(() => {
    if (!own) return;
    let alive = true;
    const read = () => {
      bridge()?.("plugin:window|is_maximized").then(
        (v) => { if (alive) setMaxed(v === true); },
        () => {},
      );
    };
    read();
    window.addEventListener("resize", read);
    return () => {
      alive = false;
      window.removeEventListener("resize", read);
    };
  }, [own]);

  if (!own) return null;

  return (
    <div className="winkeys" role="group" aria-label="Window">
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => windowCommand("minimize")}>
        <span aria-hidden>{GLYPH.minimize}</span>
      </button>
      <button
        type="button"
        aria-label={maxed ? "Restore" : "Maximize"}
        title={maxed ? "Restore" : "Maximize"}
        onClick={() => windowCommand("toggle_maximize")}
      >
        <span aria-hidden>{maxed ? GLYPH.restore : GLYPH.maximize}</span>
      </button>
      <button type="button" className="close" aria-label="Close" title="Close" onClick={() => windowCommand("close")}>
        <span aria-hidden>{GLYPH.close}</span>
      </button>
    </div>
  );
}
