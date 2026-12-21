"use client";

// Shared by the board's boxes: the rows the API hands back, the one icon set,
// and the few helpers more than one box needs.

export type Task = { id: string; title: string; order?: number | null; notes?: string; rating?: number | null };
export type ChecklistItem = { id: string; text: string; checked: boolean }; // id = Notion BLOCK id
export type Project = { id: string; title: string; items: ChecklistItem[]; priority?: boolean; order?: number | null; notes?: string; links?: string }; // id = Notion PAGE id
export type SavedLink = { label: string; url: string };
// An action item written by the Cowork routine: a headline, a one-line why, and
// a full plan (its Notion page body) rendered in the same notes format.
export type ActionItem = { id: string; title: string; notes?: string; plan?: string; links?: string; scratch?: string; order?: number | null; done?: boolean; status?: string };
// A big goal (Notion row, Type = "Goal"): Percent 0–100 plus a one-line "how
// it's going" in Notes. Maintained by the morning routine, nudgeable by hand.
export type Goal = { id: string; title: string; notes?: string; percent: number; order?: number | null };
// one of Blake's requests (Dashboard = "Blake" in the tasks DB), added from his
// app; `response` is Knox's written reply, kept in the row's Response property
export type BlakeItem = { id: string; title: string; notes?: string; done: boolean; response?: string; side?: "B" | "K"; created?: string };
export type BlakeFile = { id: string; name: string; url: string; kind: "image" | "file" | "link"; created?: string };
// something queued to go to Blake before it is sent: a picked file or a pasted link
export type Pending = File | { link: string };
export type Verse = { ref: string; text: string };
export type Email = { id: string; from: string; subject: string; date: string; link: string };
export type Event = { id: string; title: string; displayDate: string; displayTime: string; type: string; editDate?: string; editTime?: string };
export type NowPlaying = {
  connected: boolean; expired?: boolean; playing?: boolean;
  track?: string; artist?: string; album?: string;
  albumArt?: string; progress?: number; duration?: number;
};
export type Playlist = { id: string; name: string; uri: string; image?: string };

// ---- The views --------------------------------------------------------------
// Every box on the board can open to fill it. These are the five, in the order
// the deck lists them after "Board".
export type PaneKey = "queue" | "map" | "mail" | "blake" | "music";
export const PANES: { key: PaneKey; name: string }[] = [
  { key: "queue", name: "Queue" },
  { key: "map", name: "Map" },
  { key: "mail", name: "Mail" },
  { key: "blake", name: "Blake" },
  { key: "music", name: "Music" },
];

// ---- Icons ------------------------------------------------------------------
// The board's one icon set, drawn here: a 24 box, a 2px stroke, square ends
// to sit with the hairlines. Typed glyphs fall back to an emoji font on
// Windows and render fat and coloured, so nothing on the board types one.
export type IconName = "plus" | "close" | "prev" | "next" | "play" | "pause" | "refresh" | "left" | "right" | "reply" | "out" | "spark" | "send" | "star" | "square" | "squareOn" | "expand" | "collapse" | "top";
const ICONS: Record<IconName, React.ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  prev: <><path d="M19 5 9 12l10 7z" fill="currentColor" stroke="none" /><path d="M5 5v14" /></>,
  next: <><path d="M5 5l10 7-10 7z" fill="currentColor" stroke="none" /><path d="M19 5v14" /></>,
  play: <path d="M7 4.5 19 12 7 19.5z" fill="currentColor" stroke="none" />,
  pause: <><rect x="6" y="5" width="4" height="14" fill="currentColor" stroke="none" /><rect x="14" y="5" width="4" height="14" fill="currentColor" stroke="none" /></>,
  refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>,
  left: <path d="M15 5l-7 7 7 7" />,
  right: <path d="M9 5l7 7-7 7" />,
  reply: <><path d="M9 7 4 12l5 5" /><path d="M4 12h10a6 6 0 0 1 6 6" /></>,
  out: <><path d="M14 4h6v6M20 4 10 14" /><path d="M18 14v6H4V6h6" /></>,
  spark: <path d="M12 2 14.5 9.5 22 12 14.5 14.5 12 22 9.5 14.5 2 12 9.5 9.5Z" />,
  send: <path d="M12 19V5M5 12l7-7 7 7" />,
  star: <path d="M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.8l6.1-.7z" />,
  square: <rect x="6" y="6" width="12" height="12" />,
  squareOn: <rect x="6" y="6" width="12" height="12" fill="currentColor" />,
  expand: <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />,
  collapse: <path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />,
  top: <path d="M5 4h14M12 20V9M6 14l6-6 6 6" />,
};
export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" strokeLinejoin="miter" aria-hidden focusable="false" style={{ display: "block", flexShrink: 0 }}>
      {ICONS[name]}
    </svg>
  );
}

// The check and the calendar are drawn, like the rest of the icon set, and
// take currentColor so each button's own hover colour carries to them.
export function CheckIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false" style={{ display: "block" }}>
      <path d="M4 12.5 9.5 18 20 6.5" stroke="currentColor" strokeWidth={2.4} strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

export function CalIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false" style={{ display: "block" }}>
      <rect x="3.5" y="5" width="17" height="15.5" stroke="currentColor" strokeWidth={2.2} />
      <path d="M3.5 10.5h17M8 2.5v4M16 2.5v4" stroke="currentColor" strokeWidth={2.2} strokeLinecap="square" />
    </svg>
  );
}

export function DoneButton({ onClick, label = "Done" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      className="row-action icon-btn"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    ><CheckIcon /></button>
  );
}

// The control in every box's head: open the box to fill the board, or put it back.
export function ExpandButton({ name, open, onToggle }: { name: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="icon-btn icon-btn--bare"
      onClick={onToggle}
      aria-pressed={open}
      aria-label={open ? `Put ${name} back on the board` : `Open ${name}`}
      title={open ? "Back to the board (Esc)" : `Open ${name}`}
    ><Icon name={open ? "collapse" : "expand"} size={14} /></button>
  );
}

// A box whose service is not connected: what belongs here, and the one action
// that fills it.
export function ConnectButton({ href, label, what }: { href: string; label: string; what?: string }) {
  return (
    <div className="pane-body pane-connect">
      {what ? <p className="pane-empty">{what}</p> : null}
      <a className="btn" href={href}>{label}</a>
    </div>
  );
}

// ---- Canvas colours -----------------------------------------------------------
// Canvas drawing cannot read a CSS variable, so the map resolves the tokens it
// draws with from the page. Cached per colourway, so a theme change costs one
// lookup. The mail reader borrows the same values for the message's own frame.
export type CanvasInk = { ink: string; ink2: string; muted: string; muted2: string; rule: string; rule3: string; accent: string; accent2: string; body: string };
let inkCache: { key: string; ink: CanvasInk } | null = null;
export function canvasInk(): CanvasInk {
  const root = document.documentElement;
  const key = root.dataset.theme || "night";
  if (inkCache && inkCache.key === key) return inkCache.ink;
  const cs = getComputedStyle(root);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const ink: CanvasInk = {
    ink: v("--color-ink"), ink2: v("--color-ink-2"), muted: v("--color-muted"), muted2: v("--color-muted-2"),
    rule: v("--color-rule"), rule3: v("--color-rule-3"), accent: v("--color-accent"), accent2: v("--color-accent-2"),
    body: v("--font-body"),
  };
  inkCache = { key, ink };
  return ink;
}
// the same colour with an alpha, for the hairlines between nodes
export const inkAlpha = (color: string, a: number) => color.replace(/\)\s*$/, ` / ${a})`);

// ---- Obsidian ---------------------------------------------------------------
// Each goal and project has a note in the vault, written there by the vault's
// own tools/board.mjs. The board only links to it. The file-name rule below is
// that script's rule too: change one, change the other.
export const VAULT_DEFAULT = "vault";
export const noteName = (title: string) =>
  title.replace(/[\\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/[. ]+$/, "") || "Untitled";
export const noteUrl = (vault: string, folder: "Goals" | "Projects", title: string) =>
  `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(`Board/${folder}/${noteName(title)}`)}`;
// Links into the vault only make sense where the vault is: the desktop app and
// a board run on this computer. Anywhere else they stay hidden unless the
// device has been told otherwise (localStorage knox_vault holds the name).
export function readVault(): string {
  try {
    const saved = localStorage.getItem("knox_vault");
    if (saved !== null) return saved;
    const local = document.documentElement.dataset.shell === "desktop" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    return local ? VAULT_DEFAULT : "";
  } catch { return ""; }
}

// ---- The board, kept on the device --------------------------------------------
// The last board that loaded is kept here, so the next visit paints at once
// and the fresh rows replace it when they land.
const CACHE_KEY = "knox_board_v1";
export type BoardCache = { shortTerm?: Project[]; longTerm?: Project[]; actions?: ActionItem[]; goals?: Goal[]; brief?: string };
export function readBoardCache(): BoardCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as BoardCache) : null;
  } catch { return null; }
}
export function writeBoardCache(data: BoardCache) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
}

// ---- Small pieces the boxes and windows share ---------------------------------
// A small quiet label: the body face a step down, sentence case.
export function Tag({ children }: { children: React.ReactNode; accent?: boolean }) {
  return <span className="label">{children}</span>;
}

// One pane of the console. Panes sit flush in a grid whose 1px gaps show the
// rule colour, so the hairlines between them are the grid itself.
export function Panel({ children, style, className, ...rest }: { children: React.ReactNode; style?: React.CSSProperties } & Omit<React.HTMLAttributes<HTMLElement>, "style" | "children">) {
  return (
    <section {...rest} className={className ? `pane ${className}` : "pane"} style={style}>
      {children}
    </section>
  );
}

export function PanelHeader({ label, right }: { label: string; right?: React.ReactNode }) {
  return (
    <header className="pane-head">
      <h2>{label}</h2>
      {right ? <div className="side">{right}</div> : null}
    </header>
  );
}

export const localIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Insert text at the caret of a (possibly React-controlled) field. The native
// value setter + input event is what makes React's onChange see the change;
// execCommand covers the contentEditable notes canvas.
export function insertTextAtCursor(el: HTMLElement, text: string, smartPad = true) {
  el.focus();
  if (el.isContentEditable) {
    document.execCommand("insertText", false, text);
    return;
  }
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!setter) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  // breathing room when dictating onto the end of existing text (not for
  // literal single characters like the tap-typed backtick)
  const pad = smartPad && start > 0 && !/\s/.test(input.value[start - 1] || "") && !/^\s/.test(text) ? " " : "";
  const next = input.value.slice(0, start) + pad + text + input.value.slice(end);
  setter.call(input, next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  try { input.setSelectionRange(start + pad.length + text.length, start + pad.length + text.length); } catch {}
}

// plain boolean on purpose — an "el is HTMLElement" predicate would narrow the
// else-branch to never and break the checks that follow it
// HTML email → readable plain text. innerText can't be used here: on a parsed
// document that was never rendered it degrades to textContent, which drops
// every line break. So newlines are injected at the block boundaries by hand,
// and style/script bodies (rampant in marketing mail) are removed first.
export function htmlToText(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("style, script, title, head").forEach(n => n.remove());
    doc.querySelectorAll("br").forEach(n => n.replaceWith("\n"));
    doc.querySelectorAll("p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, pre").forEach(n => n.append("\n"));
    return (doc.body.textContent || "")
      .replace(/\r/g, "")
      .replace(/[ \t ]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch { return ""; }
}

export const isTextField = (el: Element | null): boolean =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable);
