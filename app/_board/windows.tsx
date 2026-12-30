"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, Icon, useClickOut } from "./kit";
import type { Task, ChecklistItem, Project, SavedLink, ActionItem, Event } from "./kit";

// ---- Saved reference links ("label|url" per line) -------------------------
// Only http(s) is ever turned into a real link, so a stored value can't smuggle
// in a javascript: URL.
export const safeUrl = (raw: string) => {
  const u = raw.trim();
  if (!u) return "";
  const withProto = /^https?:\/\//i.test(u) ? u : `https://${u}`;
  try { const p = new URL(withProto); return p.protocol === "http:" || p.protocol === "https:" ? p.href : ""; }
  catch { return ""; }
};
export const hostLabel = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
export const parseLinks = (src: string): SavedLink[] =>
  (src || "").split("\n").map(line => line.trim()).filter(Boolean).map(line => {
    const i = line.indexOf("|");
    const label = i >= 0 ? line.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? line.slice(i + 1) : line);
    return { label: label || hostLabel(url), url };
  }).filter(l => !!l.url);
export const serializeLinks = (links: SavedLink[]) => links.map(l => `${l.label}|${l.url}`).join("\n");
// Today-card chips accept semicolons as separators too. Kept separate from
// parseLinks on purpose: project links are newline-separated and a stored URL
// may legally contain ";", so widening the shared parser could corrupt them.
export const parseActionLinks = (src: string): SavedLink[] =>
  (src || "").split(/[\n;]/).map(part => part.trim()).filter(Boolean).map(part => {
    const i = part.indexOf("|");
    const label = i >= 0 ? part.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? part.slice(i + 1) : part);
    return { label: label || hostLabel(url), url };
  }).filter(l => !!l.url);

// ---- Project notes: a live, Google-Docs-style writing surface --------------
// Exactly two commands: "# " makes a heading, "* " makes a bullet that carries
// on to the next line on Enter. No other syntax and no read or preview mode:
// what you see while typing is the document. Stored as plain lines
// ("# x" / "* x" / "x").
export type NBlock = { cls: "nb-p" | "nb-h" | "nb-li"; text: string };

export function parseNotes(src: string): NBlock[] {
  const lines = (src || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = lines.map((line): NBlock => {
    if (/^#\s/.test(line)) return { cls: "nb-h", text: line.replace(/^#\s+/, "") };
    if (/^\*\s/.test(line)) return { cls: "nb-li", text: line.replace(/^\*\s+/, "") };
    return { cls: "nb-p", text: line };
  });
  return blocks.length ? blocks : [{ cls: "nb-p", text: "" }];
}
export function serializeNotes(root: HTMLElement): string {
  return Array.from(root.children).map((el) => {
    const t = el.textContent || "";
    if (el.classList.contains("nb-h")) return "# " + t;
    if (el.classList.contains("nb-li")) return "* " + t;
    return t;
  }).join("\n");
}
// an empty block still needs a <br> to hold its line height / stay selectable
export function setBlockText(block: HTMLElement, text: string) {
  if (text === "") block.innerHTML = "<br>";
  else block.textContent = text;
}
export function makeBlock(cls: NBlock["cls"], text: string) {
  const d = document.createElement("div");
  d.className = cls;
  setBlockText(d, text);
  return d;
}
export function blockAtCaret(root: HTMLElement): HTMLElement | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let node: Node | null = sel.getRangeAt(0).startContainer;
  while (node && node.parentNode && node.parentNode !== root) node = node.parentNode;
  return node && node.parentNode === root ? (node as HTMLElement) : null;
}
export function putCaret(block: HTMLElement, offset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const first = block.firstChild;
  if (!first || first.nodeName === "BR") range.setStart(block, 0);
  else range.setStart(first, Math.max(0, Math.min(offset, first.textContent?.length ?? 0)));
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}
export const countWords = (s: string) => (s.trim().match(/\S+/g) || []).length;

export function NotesEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const savedRef = useRef(value);
  const latestRef = useRef(value);
  const timerRef = useRef<number | undefined>(undefined);
  // latest onSave through a ref: parents pass inline arrows and the dashboard
  // re-renders every second (the clock), so an effect keyed on [onSave] would
  // tear down and re-run its cleanup once a second. That made the "save on
  // close" cleanup fire mid-typing, once per second, flooding Notion and the
  // undo stack. Registered once, reading through the ref, that's gone.
  const onSaveRef = useRef(onSave);
  useEffect(() => { onSaveRef.current = onSave; });
  const [flash, setFlash] = useState(false);
  const [copied, setCopied] = useState(false);
  const [words, setWords] = useState(countWords(value));

  // Build the document. Skipped while the editor has focus so a background
  // refetch can never yank the text out from under the cursor.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (document.activeElement === root) return;
    root.innerHTML = "";
    for (const b of parseNotes(value)) root.appendChild(makeBlock(b.cls, b.text));
    root.dataset.empty = value.trim() === "" ? "1" : "0";
    savedRef.current = value;
    latestRef.current = value;
    setWords(countWords(value));
  }, [value]);

  // focus the notes on open so you can just start typing
  useEffect(() => {
    const t = setTimeout(() => {
      const root = ref.current;
      if (!root) return;
      root.focus();
      const last = root.lastElementChild as HTMLElement | null;
      if (last) putCaret(last, (last.textContent || "").length);
    }, 90);
    return () => clearTimeout(t);
  }, []);

  const commit = useCallback(() => {
    if (latestRef.current !== savedRef.current) {
      savedRef.current = latestRef.current;
      onSaveRef.current(latestRef.current);
      setFlash(true);
      setTimeout(() => setFlash(false), 1400);
    }
  }, []);

  // Copy the notes to the clipboard, keeping the "# " / "* " marks so headings
  // and bullets survive the paste.
  const copyNotes = async () => {
    const root = ref.current;
    const text = root ? serializeNotes(root) : latestRef.current;
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const sync = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    const s = serializeNotes(root);
    latestRef.current = s;
    root.dataset.empty = s.trim() === "" ? "1" : "0";
    setWords(countWords(s));
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(commit, 700);
  }, [commit]);
  // save anything unsaved when the window closes. Registered once (see
  // onSaveRef above): a dep on onSave made this cleanup run every second
  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    if (latestRef.current !== savedRef.current) {
      savedRef.current = latestRef.current;
      onSaveRef.current(latestRef.current);
    }
  }, []);

  const normalize = (root: HTMLElement) => {
    if (root.children.length === 0) { root.appendChild(makeBlock("nb-p", "")); return; }
    Array.from(root.childNodes).forEach((n) => {
      if (n.nodeType === 3) { // stray text node (paste / select-all delete)
        const d = makeBlock("nb-p", n.textContent || "");
        root.replaceChild(d, n);
      }
    });
  };

  const onInput = () => {
    const root = ref.current;
    if (!root) return;
    normalize(root);
    const block = blockAtCaret(root);
    if (block) {
      const text = block.textContent || "";
      const sel = window.getSelection();
      const caret = sel && sel.rangeCount ? sel.getRangeAt(0).startOffset : text.length;
      // "# " makes a heading and "* " a bullet (the mark is consumed, like Google Docs)
      if (!block.classList.contains("nb-h") && /^#\s/.test(text)) {
        block.className = "nb-h";
        setBlockText(block, text.replace(/^#\s/, ""));
        putCaret(block, Math.max(0, caret - 2));
      } else if (!block.classList.contains("nb-li") && /^\*\s/.test(text)) {
        block.className = "nb-li";
        setBlockText(block, text.replace(/^\*\s/, ""));
        putCaret(block, Math.max(0, caret - 2));
      }
    }
    sync();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const root = ref.current;
    if (!root) return;
    if (e.key === "Escape") { e.stopPropagation(); (e.target as HTMLElement).blur(); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      normalize(root);
      const block = blockAtCaret(root);
      if (!block) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const text = block.textContent || "";
      const r = sel.getRangeAt(0);
      const caret = r.startContainer.nodeType === 3 ? r.startOffset : (r.startOffset === 0 ? 0 : text.length);
      // Enter on an empty bullet exits the list (Google Docs behaviour)
      if (block.classList.contains("nb-li") && text.trim() === "") {
        block.className = "nb-p";
        setBlockText(block, "");
        putCaret(block, 0);
        sync();
        return;
      }
      setBlockText(block, text.slice(0, caret));
      // bullets continue; a heading drops back to body text on the next line
      const next = makeBlock(block.classList.contains("nb-li") ? "nb-li" : "nb-p", text.slice(caret));
      block.after(next);
      putCaret(next, 0);
      sync();
      return;
    }
    if (e.key === "Backspace") {
      const sel = window.getSelection();
      const block = blockAtCaret(root);
      if (block && sel && sel.isCollapsed && sel.getRangeAt(0).startOffset === 0 &&
          (block.classList.contains("nb-li") || block.classList.contains("nb-h"))) {
        e.preventDefault(); // first backspace just removes the block style
        block.className = "nb-p";
        sync();
      }
    }
  };

  // paste as plain text so the document can't get polluted with foreign markup
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
    sync();
  };

  return (
    <div className="notes-edit-wrap">
      <div
        className="notes-edit-frame"
        onClick={(e) => {
          // clicking the empty space below the text keeps writing at the end
          if (e.target !== e.currentTarget) return;
          const root = ref.current;
          const last = root?.lastElementChild as HTMLElement | null;
          if (root && last) { root.focus(); putCaret(last, (last.textContent || "").length); }
        }}
      >
        <div
          ref={ref}
          className="notes-edit"
          contentEditable
          suppressContentEditableWarning
          spellCheck
          role="textbox"
          aria-multiline="true"
          aria-label="Notes"
          onInput={onInput}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={commit}
        />
      </div>
      <div className="notes-edit-foot">
        <span className="fig">{words} {words === 1 ? "word" : "words"}</span>
        <span className="notes-edit-side">
          {flash ? (
            <span className="notes-edit-saved">Saved<CheckIcon size={11} /></span>
          ) : (
            <span className="notes-edit-keys"><span><kbd>#</kbd> heading</span><span><kbd>*</kbd> bullet</span></span>
          )}
          <button type="button" className={copied ? "btn notes-edit-copy is-done" : "btn notes-edit-copy"} onClick={copyNotes}>
            {copied ? <>Copied<CheckIcon size={11} /></> : "Copy notes"}
          </button>
        </span>
      </div>
    </div>
  );
}

// The full plan for an action item, shown read-only from its Notion page body,
// beside a live notes canvas that writes to the item's own Scratch property.
export function ActionPlanModal({ action, onClose, onComplete, onSaveScratch }: {
  action: ActionItem; onClose: () => void; onComplete: () => void;
  onSaveScratch: (id: string, scratch: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const blocks = parseNotes(action.plan || "");
  const hasPlan = !!action.plan?.trim();
  const links = parseActionLinks(action.links || "");

  // Copy this one item: its headline, the why-line, and the whole plan body.
  // Bullets normalise to "- " so it pastes as clean markdown; headings already
  // carry their "# " from the stored format.
  const copyPlan = async () => {
    const parts = [action.title];
    if (action.notes?.trim()) parts.push("", action.notes.trim());
    if (hasPlan) {
      parts.push("");
      for (const line of (action.plan || "").replace(/\r\n/g, "\n").split("\n")) {
        parts.push(/^\*\s/.test(line) ? line.replace(/^\*\s+/, "- ") : line);
      }
    }
    const text = parts.join("\n");
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      // fallback for non-secure contexts / older browsers
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const clickOut = useClickOut(onClose);
  return createPortal(
    <div className="scrim" {...clickOut}>
      <div role="dialog" aria-modal="true" aria-label={`Plan: ${action.title}`} className="win win--full">
        <div className="win-head plan-head">
          <div className="plan-id">
            <h2 className="win-title">{action.title}</h2>
            {/* the item's links live here, inside the window, not on the card */}
            {links.length > 0 && (
              <div className="plan-links">
                {links.map((l, i) => (
                  <a key={`${l.url}-${i}`} className="btn plan-link" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>
                    <span>{l.label}</span><Icon name="out" size={12} />
                  </a>
                ))}
              </div>
            )}
          </div>
          {action.done ? <span className="plan-done">Done<CheckIcon size={11} /></span> : null}
          <button type="button" className="icon-btn icon-btn--bare" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="plan-body">
          {/* the plan, left: a page to read. The why comes first, so a long one
              scrolls with the page and the head stays a line or two; then the
              plan, its bullets numbered as steps */}
          <div className="plan-page">
            <div className="plan-sheet">
              {action.notes?.trim() && <p className="plan-why">{action.notes}</p>}
              {hasPlan ? (
                <div className="notes-edit plan-text">
                  {blocks.map((b, i) => <div key={i} className={b.cls}>{b.text || "\u00a0"}</div>)}
                </div>
              ) : (
                <p className="plan-empty">
                  No plan yet. The Cowork routine writes one into this item&rsquo;s page in Notion: where to start, the steps, and what a finished version looks like.
                </p>
              )}
            </div>
          </div>
          {/* your notes, right: their own column and their own property
              (Scratch), which starts empty. The routine's why-line in Notes is
              never overwritten */}
          <aside className="plan-side">
            <h3 className="plan-side-head">Notes</h3>
            <NotesEditor value={action.scratch || ""} onSave={(v) => onSaveScratch(action.id, v)} />
          </aside>
        </div>
        <div className="win-foot">
          <button type="button" className={copied ? "btn plan-copy is-done" : "btn plan-copy"} onClick={copyPlan} title="Copies the title, the why and the whole plan">
            {copied ? <>Copied<CheckIcon size={11} /></> : "Copy plan"}
          </button>
          <button type="button" className={action.done ? "btn" : "btn btn--primary"} onClick={() => { onComplete(); onClose(); }}>
            {action.done ? "Reopen" : "Mark done"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// A small "memory" shelf for a project: paste a URL and it's saved as a
// clickable link you can come back to. Accepts "Label | url" or a bare url
// (which is labelled by its hostname).
export function LinksCard({ links, onChange }: { links: SavedLink[]; onChange: (next: SavedLink[]) => void }) {
  const [draft, setDraft] = useState("");
  const [bad, setBad] = useState(false);
  // why the last paste was turned down; it stays up until the text changes
  const [explain, setExplain] = useState(false);
  const add = () => {
    const raw = draft.trim();
    if (!raw) return;
    const i = raw.indexOf("|");
    const label = i >= 0 ? raw.slice(0, i).trim() : "";
    const url = safeUrl(i >= 0 ? raw.slice(i + 1) : raw);
    if (!url) { setBad(true); setExplain(true); setTimeout(() => setBad(false), 1200); return; } // keep the text so it can be fixed
    onChange([...links, { label: label || hostLabel(url), url }]);
    setDraft("");
    setExplain(false);
  };
  return (
    <section className="links">
      <div className="links-head">
        <h3>Links</h3>
        {links.length > 0 && <span className="links-count">{links.length}</span>}
      </div>
      <div className="win-list links-rows">
        {links.length === 0 ? (
          <p className="win-note links-empty">Paste a link below to keep it here.</p>
        ) : links.map((l, i) => (
          <div key={`${l.url}-${i}`} className="win-row reveal-row">
            <a className="link links-open" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url}>{l.label}</a>
            <button type="button" className="row-action icon-btn icon-btn--bare icon-btn--danger" title="Remove" aria-label={`Remove ${l.label}`}
              onClick={() => onChange(links.filter((_, n) => n !== i))}><Icon name="close" size={12} /></button>
          </div>
        ))}
      </div>
      <div className="links-add">
        <input className="field" value={draft} onChange={(e) => { setDraft(e.target.value); setExplain(false); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder="Paste a link" aria-label="Add a link" aria-invalid={bad || undefined} />
        <button type="button" className="btn" onClick={add}>Add</button>
      </div>
      {explain && <p className="win-err links-err" role="alert">That isn&rsquo;t a web address. Check it and add it again.</p>}
    </section>
  );
}

// Click-to-open editor for a project's checklist. Portalled to document.body so
// the panel's overflow/backdrop-filter stacking context can't clip it.
export function ProjectModal({ project, holder, inside, onOpenThing, list, onClose, onAddItem, onDeleteItem, onToggleItem, onEditItem, onEditTitle, onArchive, onMove, onReorderItems, onExtractItem, onSaveNotes, onSaveLinks }: {
  project: Project;
  holder: Project | null; // what it is inside
  inside: Project[];      // what is inside it, past the checklist
  onOpenThing: (id: string) => void;
  list: "Short Term" | "Long Term" | null; // which list the project is in (for the Move control)
  onClose: () => void;
  onToggleItem: (projectId: string, itemId: string, checked: boolean) => void;
  onAddItem: (projectId: string, text: string) => void;
  onDeleteItem: (projectId: string, itemId: string) => void;
  onEditItem: (projectId: string, itemId: string, text: string) => void;
  onEditTitle: (id: string, title: string) => Promise<void>;
  onArchive: (id: string) => void;
  onMove: (id: string, target: "Short Term" | "Long Term") => void;
  onReorderItems: (projectId: string, items: ChecklistItem[]) => void; // drag-reorder the checklist
  onExtractItem: (projectId: string, itemId: string) => void; // drag an item out of the checklist and it becomes its own task
  onSaveNotes: (projectId: string, notes: string) => void; // autosave the project notes
  onSaveLinks: (projectId: string, links: SavedLink[]) => void; // the project's saved reference links
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(project.title);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState("");
  const [newItem, setNewItem] = useState("");
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState(false); // distraction-free: hide the checklist, widen the notes
  const [itemOver, setItemOver] = useState<{ id: string; side: "top" | "bottom" } | null>(null); // reorder drop indicator
  const addRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLButtonElement>(null);
  const nameBack = useRef(false); // the name field was closed from the keyboard
  const itemBack = useRef<string | null>(null); // the step whose field was closed with Enter
  const isTemp = project.id.startsWith("temp-");
  const titleId = "proj-modal-title";

  useEffect(() => { setTitleValue(project.title); }, [project.title]);
  useEffect(() => {
    // Escape closes the modal, but not while renaming (that Escape cancels the edit)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !editingTitle) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editingTitle]);
  // On purpose, the checklist's add box is not focused on open. The notes are
  // the main canvas: NotesEditor puts the cursor there, so opening a project
  // and typing goes into the notes and not into the side column's add field.
  // return focus to whatever opened the modal when it closes
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => { try { opener?.focus?.(); } catch {} };
  }, []);
  // A field that was closed from the keyboard hands focus back to the text it
  // stood in for, so Tab carries on inside the window. Only when focus was
  // left on the page: a click somewhere else keeps the focus it took.
  useEffect(() => {
    if (editingTitle || !nameBack.current) return;
    nameBack.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    nameRef.current?.focus();
  }, [editingTitle]);
  useEffect(() => {
    const id = itemBack.current;
    if (editingItemId !== null || !id) return;
    itemBack.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    dialogRef.current?.querySelectorAll<HTMLElement>(".proj-item-text").forEach((el) => { if (el.dataset.item === id) el.focus(); });
  }, [editingItemId]);
  // keep Tab focus inside the dialog
  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusables = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')
    ).filter(el => !el.hasAttribute("disabled") && el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const submitTitle = async () => {
    const t = titleValue.trim();
    if (t && t !== project.title) await onEditTitle(project.id, t);
    setEditingTitle(false);
  };
  const submitItem = () => {
    const t = newItem.trim();
    if (!t || isTemp) return;
    onAddItem(project.id, t);
    setNewItem("");
    setTimeout(() => addRef.current?.focus(), 0);
  };

  // Copy the whole project to the clipboard: the title, then every checklist
  // item as a markdown task list that keeps its checked state.
  const copyAll = async () => {
    const lines = [project.title];
    if (project.items.length) {
      lines.push("");
      for (const it of project.items) lines.push(`- [${it.checked ? "x" : " "}] ${it.text || "Untitled"}`);
    }
    const text = lines.join("\n");
    const ok = await navigator.clipboard?.writeText(text).then(() => true).catch(() => false);
    if (!ok) {
      // fallback for non-secure contexts / older browsers
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch {}
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const total = project.items.length;
  const done = project.items.filter(it => it.checked).length;

  const clickOut = useClickOut(onClose);
  return createPortal(
    <div className="scrim" {...clickOut}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onDialogKeyDown} className="win win--full">
        {/* head: the name (click it to rename), focus, close */}
        <div className="win-head">
          {holder && <button type="button" className="btn btn--bare proj-up" title={`Open ${holder.title}, which this is inside`} onClick={() => onOpenThing(holder.id)}><span>{holder.title}</span><Icon name="right" size={12} /></button>}
          {editingTitle ? (
            <input autoFocus className="field proj-name-field" aria-label="Name" value={titleValue} onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { nameBack.current = true; submitTitle(); }
                if (e.key === "Escape") { e.stopPropagation(); nameBack.current = true; setTitleValue(project.title); setEditingTitle(false); }
              }}
              onBlur={submitTitle} />
          ) : (
            <h2 id={titleId} className="win-title proj-name">
              {isTemp ? (
                <span className="proj-name-text">{project.title}</span>
              ) : (
                <button type="button" ref={nameRef} className="proj-rename" title="Click to rename" onClick={() => setEditingTitle(true)}>{project.title}</button>
              )}
            </h2>
          )}
          <button type="button" className="btn proj-focus" aria-pressed={focus} onClick={() => setFocus(f => !f)}
            title={focus ? "Bring the checklist back" : "Hide the checklist and give the notes the whole window"}>Focus</button>
          <button type="button" className="icon-btn icon-btn--bare" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>

        {/* body: the notes are the page; the checklist and the links keep a column at the right */}
        <div className="proj-body">
          <div className="proj-page">
            <NotesEditor value={project.notes || ""} onSave={(v) => onSaveNotes(project.id, v)} />
          </div>

          {!focus && (
            <div className="proj-side">
              {inside.length > 0 && (
                <section className="proj-inside" aria-label="Inside it">
                  <div className="proj-list-head"><h3>Inside</h3><span className="proj-count">{inside.length}</span></div>
                  <div className="win-list">
                    {inside.map(p => <button key={p.id} type="button" className="proj-thing" onClick={() => onOpenThing(p.id)}><span>{p.title}</span><Icon name="right" size={13} /></button>)}
                  </div>
                </section>
              )}
              <aside ref={asideRef} className="proj-list">
                <div className="proj-list-head">
                  <h3>Checklist</h3>
                  <span className="proj-list-side">
                    <button type="button" className={copied ? "btn btn--bare proj-copy is-done" : "btn btn--bare proj-copy"} onClick={copyAll}
                      aria-label={copied ? "Copied the checklist" : "Copy the checklist"} title="Copies the name and every step">
                      {copied ? <>Copied<CheckIcon size={11} /></> : "Copy"}
                    </button>
                    {total > 0 && <span className="proj-count" title="Steps checked">{done}/{total}</span>}
                  </span>
                </div>

                <div className="win-list proj-rows">
                  {total === 0 ? (
                    <p className="win-note proj-empty">No steps yet. Add the first one below.</p>
                  ) : project.items.map((it) => {
                    const temp = it.id.startsWith("temp-");
                    const draggableItem = !temp && editingItemId !== it.id;
                    const name = it.text || "Untitled";
                    const startEdit = () => { if (!temp) { setEditingItemId(it.id); setItemDraft(it.text); } };
                    return (
                      <div
                        key={it.id}
                        className="win-row reveal-row proj-item"
                        data-over={itemOver?.id === it.id ? itemOver.side : undefined}
                        draggable={draggableItem}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", it.id);
                          e.dataTransfer.setData("x-checklist", "");
                          e.dataTransfer.effectAllowed = "move";
                          e.currentTarget.classList.add("is-dragging");
                        }}
                        onDragEnd={(e) => {
                          e.currentTarget.classList.remove("is-dragging");
                          // let go outside the checklist: it leaves and becomes a task of its own
                          const r = asideRef.current?.getBoundingClientRect();
                          const outside = r ? (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) : false;
                          if (outside && !temp) onExtractItem(project.id, it.id);
                          setItemOver(null);
                        }}
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes("x-checklist")) return;
                          e.preventDefault();
                          const b = e.currentTarget.getBoundingClientRect();
                          setItemOver({ id: it.id, side: e.clientY - b.top < b.height / 2 ? "top" : "bottom" });
                        }}
                        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setItemOver(cur => (cur?.id === it.id ? null : cur)); }}
                        onDrop={(e) => {
                          const draggedId = e.dataTransfer.getData("text/plain");
                          const side = itemOver?.id === it.id ? itemOver.side : "top";
                          setItemOver(null);
                          if (!draggedId || draggedId === it.id || !e.dataTransfer.types.includes("x-checklist")) return;
                          e.preventDefault(); e.stopPropagation();
                          const dr = project.items.find(x => x.id === draggedId);
                          if (!dr) return;
                          const arr = project.items.filter(x => x.id !== draggedId);
                          const ti = arr.findIndex(x => x.id === it.id);
                          if (ti < 0) return;
                          arr.splice(side === "top" ? ti : ti + 1, 0, dr);
                          onReorderItems(project.id, arr);
                        }}
                      >
                        {/* the tick: a checked step stays in the list, struck through, so the count can include it */}
                        <button type="button" className="tick" disabled={temp} aria-pressed={it.checked}
                          title={it.checked ? "Uncheck" : "Check off"} aria-label={it.checked ? `Uncheck "${name}"` : `Check off "${name}"`}
                          onClick={() => onToggleItem(project.id, it.id, !it.checked)}>{it.checked ? <CheckIcon size={10} /> : null}</button>
                        {editingItemId === it.id ? (
                          <input autoFocus className="field" aria-label="Step" value={itemDraft} onChange={(e) => setItemDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { itemBack.current = it.id; onEditItem(project.id, it.id, itemDraft); setEditingItemId(null); }
                              if (e.key === "Escape") setEditingItemId(null);
                            }}
                            onBlur={() => { onEditItem(project.id, it.id, itemDraft); setEditingItemId(null); }} />
                        ) : (
                          <span
                            className={it.checked ? "proj-item-text is-done" : "proj-item-text"}
                            data-item={it.id}
                            role={temp ? undefined : "button"}
                            tabIndex={temp ? undefined : 0}
                            aria-label={temp ? undefined : `Edit "${name}"`}
                            title={temp ? undefined : "Click to edit. Drag to reorder, or drag it out of the checklist to pull it out to the queue"}
                            onClick={startEdit}
                            onKeyDown={temp ? undefined : (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startEdit(); } }}
                          >{name}</span>
                        )}
                        <button type="button" className="row-action icon-btn icon-btn--bare icon-btn--danger" disabled={temp} title="Remove" aria-label={`Remove "${it.text || "step"}"`}
                          onClick={() => onDeleteItem(project.id, it.id)}><Icon name="close" size={12} /></button>
                      </div>
                    );
                  })}
                </div>

                <div className="proj-add">
                  <input ref={addRef} className="field" value={newItem} onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitItem(); }}
                    placeholder={isTemp ? "Saving it" : "Add a step"} aria-label="Add a step" disabled={isTemp} />
                  <button type="button" className="btn" onClick={submitItem} disabled={isTemp}>Add</button>
                </div>
              </aside>

              <LinksCard links={parseLinks(project.links || "")} onChange={(next) => onSaveLinks(project.id, next)} />

              <div className="proj-acts">
                {list && !isTemp && (
                  <button type="button" className="btn" onClick={() => { onMove(project.id, list === "Short Term" ? "Long Term" : "Short Term"); onClose(); }}
                    title={list === "Short Term" ? "Takes it out of the queue. It stays on the map" : "Puts it in the queue"}>
                    {list === "Short Term" ? "Keep on the map" : "Send to the queue"}
                  </button>
                )}
                <button type="button" className="btn proj-finish" onClick={() => onArchive(project.id)} title="Marks it finished and takes it off the board">Finish</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// A small note box for a client, opened by clicking the client's name. The
// name stays editable (click it), and the note saves itself when the box closes.
export function ClientNoteModal({ client, onClose, onSaveNotes, onEditTitle }: {
  client: Task;
  onClose: () => void;
  onSaveNotes: (id: string, notes: string) => void;
  onEditTitle: (id: string, title: string) => Promise<void>;
}) {
  const [notes, setNotes] = useState(client.notes || "");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(client.title);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const nameRef = useRef<HTMLButtonElement>(null);
  const nameBack = useRef(false); // the name field was closed from the keyboard
  const isTemp = client.id.startsWith("temp-");

  useEffect(() => { setNotes(client.notes || ""); }, [client.notes]);
  useEffect(() => { setTitleValue(client.title); }, [client.title]);
  useEffect(() => { if (!isTemp) setTimeout(() => taRef.current?.focus(), 60); }, [isTemp]);

  // persist the note (if it changed) as the box closes
  const close = useCallback(() => {
    if (!isTemp && (client.notes || "") !== notesRef.current) onSaveNotes(client.id, notesRef.current);
    onClose();
  }, [isTemp, client.notes, client.id, onSaveNotes, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !editingTitle) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, editingTitle]);
  // the name field, closed from the keyboard, hands focus back to the name
  // (only when focus was left on the page, as in the project window)
  useEffect(() => {
    if (editingTitle || !nameBack.current) return;
    nameBack.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    nameRef.current?.focus();
  }, [editingTitle]);

  const submitTitle = async () => {
    const t = titleValue.trim();
    if (t && t !== client.title) await onEditTitle(client.id, t);
    setEditingTitle(false);
  };

  const clickOut = useClickOut(close);
  return createPortal(
    <div className="scrim" {...clickOut}>
      <div role="dialog" aria-modal="true" aria-label={`Notes for ${client.title}`} className="win win--narrow">
        <div className="win-head">
          {editingTitle ? (
            <input autoFocus className="field client-name-field" aria-label="Client name" value={titleValue} onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { nameBack.current = true; submitTitle(); }
                if (e.key === "Escape") { e.stopPropagation(); nameBack.current = true; setTitleValue(client.title); setEditingTitle(false); }
              }}
              onBlur={submitTitle} />
          ) : (
            <h2 className="win-title client-name">
              {isTemp ? client.title : (
                <button type="button" ref={nameRef} className="client-rename" title="Click to rename" onClick={() => setEditingTitle(true)}>{client.title}</button>
              )}
            </h2>
          )}
          <button type="button" className="icon-btn icon-btn--bare" aria-label="Close" onClick={close}><Icon name="close" /></button>
        </div>
        <div className="win-body client-body">
          <textarea ref={taRef} className="field client-note" value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder={isTemp ? "Saving the client" : "Write a note"} aria-label="Note" rows={6} disabled={isTemp} />
          <p className="win-note">Saves when you close this.</p>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Edit a scheduled event: its name, date, optional time and type. Opened by
// clicking an event in Up next.
export function EventEditModal({ event, onClose, onSave, onDelete }: {
  event: Event;
  onClose: () => void;
  onSave: (id: string, title: string, date: string, time: string, type: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const [title, setTitle] = useState(event.title);
  const [date, setDate] = useState(event.editDate || "");
  const [time, setTime] = useState(event.editTime || "");
  const [type, setType] = useState(event.type || "");
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const isTemp = event.id.startsWith("temp-");

  useEffect(() => { setTimeout(() => titleRef.current?.focus(), 60); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canSave = !!title.trim() && !!date && !isTemp && !saving;
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    await onSave(event.id, title.trim(), date, time, type);
    onClose();
  };
  // why Save is off, said on the button itself
  const saveHint = canSave || saving ? undefined : isTemp ? "This event is still being saved" : "Give it a name and a date first";

  const clickOut = useClickOut(onClose);
  return createPortal(
    <div className="scrim" {...clickOut}>
      <div role="dialog" aria-modal="true" aria-label="Edit event" className="win win--narrow">
        <div className="win-head">
          <h2 className="win-title">Edit event</h2>
          <button type="button" className="icon-btn icon-btn--bare" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="win-body evt-form">
          <label className="evt-field">
            <span className="evt-label">Name</span>
            <input ref={titleRef} className="field" value={title} onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
          <div className="evt-pair">
            <label className="evt-field">
              <span className="evt-label">Date</span>
              <input type="date" className="field field--mono" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="evt-field">
              <span className="evt-label">Time (optional)</span>
              <input type="time" className="field field--mono" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          </div>
          <label className="evt-field">
            <span className="evt-label">Type</span>
            <select className="field" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">None</option>
              <option value="Appointment">Appointment</option>
              <option value="Meeting">Meeting</option>
              <option value="Deadline">Deadline</option>
              <option value="Personal">Personal</option>
            </select>
          </label>
        </div>
        <div className="win-foot">
          <button type="button" className="btn btn--bare btn--danger evt-delete" onClick={() => { onDelete(event.id); onClose(); }}>Delete event</button>
          <span className="pair">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn--primary" onClick={save} disabled={!canSave} aria-busy={saving || undefined} title={saveHint}>{saving ? "Saving" : "Save"}</button>
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
