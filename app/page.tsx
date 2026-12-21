"use client";

import { useEffect, useState, useCallback, useRef, forwardRef, useImperativeHandle } from "react";
import { CheckIcon, ConnectButton, DoneButton, ExpandButton, Icon, PANES, htmlToText, insertTextAtCursor, isTextField, readBoardCache, readVault, writeBoardCache } from "./_board/kit";
import type { ActionItem, BlakeItem, ChecklistItem, Email, Goal, IconName, NowPlaying, PaneKey, Playlist, Project, SavedLink, Task, Verse } from "./_board/kit";
import { DayRule, DeckClock, DeckDate } from "./_board/clock";
import { MailPane } from "./_board/mail";
import { MapStage } from "./_board/map";
import { ActionPlanModal, ClientNoteModal, ProjectModal, serializeLinks } from "./_board/windows";
import { BlakeAskModal, BlakePane, BlakeReplyModal, BlakeShelfModal, sendFileForBlake, sendLinkForBlake } from "./_board/blake";
import { AskClaude, buildBoardDigest } from "./_board/ask";
import { SoundKeys, keyClick } from "./_board/sound";
import { WindowKeys } from "./_board/frame";

// One row of the queue. Click the title to open it; drag it to reorder, onto
// Today, or onto the map. The buttons that show on hover put it at the top of
// the queue, send it to the calendar, and finish it.
function TaskItem({ task, isEditing, onEdit, onComplete, onStartEdit, onCancelEdit, onOpen, listKey, onReorder, onFlag }: {
  task: Task | Project;
  isEditing: boolean;
  onEdit: (id: string, newTitle: string) => Promise<void>;
  onComplete: (id: string) => void;
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onOpen?: (id: string) => void; // when set, clicking the row opens its window instead of editing in place
  listKey?: string; // which list this row belongs to (marks a drag as coming from it)
  onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => boolean;
  onFlag?: (id: string, flagged: boolean) => void; // when set, a button holds the row at the top of the queue
}) {
  const [inputValue, setInputValue] = useState(task.title);
  const [overSide, setOverSide] = useState<null | "top" | "bottom">(null); // where a dragged row would land
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reorderType = `x-list/${listKey}`; // custom drag type, readable during dragover
  const items = (task as Project).items ?? [];
  const flagged = !!(task as Project).priority;

  useEffect(() => {
    if (isEditing) setTimeout(() => inputRef.current?.focus(), 50);
  }, [isEditing]);
  useEffect(() => {
    if (!isEditing) setInputValue(task.title);
  }, [task.title, isEditing]);

  const handleSubmit = async () => {
    const trimmed = inputValue.trim();
    if (trimmed && trimmed !== task.title) await onEdit(task.id, trimmed);
    onCancelEdit();
  };

  return (
    <div
      className="reveal-row task-row"
      data-over={overSide ?? undefined}
      draggable={!isEditing}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        if (listKey) e.dataTransfer.setData(reorderType, "");
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.classList.add("is-dragging");
      }}
      onDragEnd={(e) => { e.currentTarget.classList.remove("is-dragging"); setOverSide(null); }}
      // a row from the same list shows where it would land; anything else
      // passes through to the box underneath
      onDragOver={onReorder ? (e) => {
        if (!e.dataTransfer.types.includes(reorderType)) return;
        e.preventDefault();
        const b = e.currentTarget.getBoundingClientRect();
        setOverSide(e.clientY - b.top < b.height / 2 ? "top" : "bottom");
      } : undefined}
      onDragLeave={onReorder ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverSide(null); } : undefined}
      onDrop={onReorder ? (e) => {
        const before = overSide ? overSide === "top" : true;
        setOverSide(null);
        if (!e.dataTransfer.types.includes(reorderType)) return;
        if (onReorder(e.dataTransfer.getData("text/plain"), task.id, before)) { e.preventDefault(); e.stopPropagation(); }
      } : undefined}
      style={isEditing ? { cursor: "auto" } : undefined}
    >
      {isEditing ? (
        <textarea
          ref={inputRef}
          className="field"
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && e.ctrlKey) handleSubmit();
            else if (e.key === "Escape") { e.stopPropagation(); setInputValue(task.title); onCancelEdit(); }
          }}
          placeholder="Task name"
          aria-label="Task name"
          style={{ flex: 1, resize: "none", overflow: "hidden" }}
        />
      ) : (
        <p
          className="task-title"
          onClick={() => (onOpen ? onOpen(task.id) : onStartEdit(task.id))}
          role={onOpen ? "button" : undefined}
          tabIndex={onOpen ? 0 : undefined}
          onKeyDown={onOpen ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(task.id); } } : undefined}
        >
          {task.notes?.trim() ? <span className="note-mark" role="img" aria-label="Has a note" title="Has a note" /> : null}
          {task.title}
        </p>
      )}
      {!isEditing && items.length > 0 && (
        <span className="fig" title="Steps done">{items.filter(it => it.checked).length}/{items.length}</span>
      )}
      {onFlag && !isEditing && (
        <button
          type="button"
          className={flagged ? "icon-btn icon-btn--bare is-on" : "row-action icon-btn icon-btn--bare"}
          aria-pressed={flagged}
          aria-label={flagged ? `Let "${task.title}" drop back into the queue` : `Hold "${task.title}" at the top of the queue`}
          title={flagged ? "Held at the top. Click to let it drop back" : "Hold at the top of the queue"}
          onClick={(e) => { e.stopPropagation(); onFlag(task.id, !flagged); }}
        ><Icon name="top" size={13} /></button>
      )}
      <DoneButton label={`Finish "${task.title}"`} onClick={() => onComplete(task.id)} />
    </div>
  );
}

function TaskList({ tasks, empty = "Nothing queued.", onComplete, onEdit, onOpen, listKey, onReorder, onFlag }: {
  tasks: (Task | Project)[]; empty?: string;
  onComplete: (id: string) => void; onEdit: (id: string, newTitle: string) => Promise<void>;
  onOpen?: (id: string) => void; listKey?: string;
  onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => boolean;
  onFlag?: (id: string, flagged: boolean) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  if (tasks.length === 0) return <p className="pane-empty">{empty}</p>;
  return (
    <>
      {tasks.map((t) => (
        <TaskItem
          key={t.id}
          task={t}
          isEditing={editingId === t.id}
          onEdit={onEdit}
          onComplete={onComplete}
          onStartEdit={(id) => setEditingId(id)}
          onCancelEdit={() => setEditingId(null)}
          onOpen={onOpen}
          listKey={listKey}
          onReorder={onReorder}
          onFlag={onFlag}
        />
      ))}
    </>
  );
}

// One project in the list beside the queue: click to open it, drag it into
// the queue to bring it back, drop a queue row on it to file that row inside.
function ProjectRow({ project, onOpen, onMerge }: {
  project: Project; onOpen: (id: string) => void; onMerge: (targetId: string, sourceId: string) => void;
}) {
  const [over, setOver] = useState(false);
  const done = project.items.filter(it => it.checked).length;
  return (
    <div
      className={over ? "task-row is-over" : "task-row"}
      draggable={!project.id.startsWith("temp-")}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", project.id);
        e.dataTransfer.setData("x-list/long", "");
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.classList.add("is-dragging");
      }}
      onDragEnd={(e) => { e.currentTarget.classList.remove("is-dragging"); setOver(false); }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("x-list/short")) return;
        e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.types.includes("x-list/short")) return;
        e.preventDefault(); e.stopPropagation();
        const id = e.dataTransfer.getData("text/plain");
        if (id && id !== project.id) onMerge(project.id, id);
      }}
    >
      <p
        className="task-title"
        role="button" tabIndex={0}
        onClick={() => onOpen(project.id)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(project.id); } }}
      >
        {project.notes?.trim() ? <span className="note-mark" role="img" aria-label="Has a note" title="Has a note" /> : null}
        {project.title}
      </p>
      {project.items.length > 0 && <span className="fig" title="Steps done">{done}/{project.items.length}</span>}
    </div>
  );
}

type AddHandle = { open: () => void; openWith?: (seed: string) => void };
const AddTaskInput = forwardRef<AddHandle, { onAdd: (title: string) => Promise<unknown>; placeholder?: string }>(
  function AddTaskInput({ onAdd, placeholder = "New task" }, ref) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // let the surrounding panel open the input by clicking empty space, and let
  // the type-anywhere shortcut open it already carrying the first keystroke
  useImperativeHandle(ref, () => ({
    open: () => setOpen(true),
    openWith: (seed: string) => { setValue(v => v + seed); setOpen(true); },
  }), []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  // auto-collapse when you interact anywhere outside the input and nothing was
  // typed (doesn't rely on focus/blur, so it always fires)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node) && !value.trim()) {
        setOpen(false); setValue("");
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, value]);

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setLoading(true);
    await onAdd(trimmed);
    setValue("");
    setOpen(false);
    setLoading(false);
  };

  if (!open) return (
    <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Add new" title="Add new">
      <Icon name="plus" />
    </button>
  );

  return (
    <div ref={wrapRef} style={{ display: "flex", gap: "var(--space-2xs)" }}>
      <input
        ref={inputRef}
        className="field"
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") submit(); if (e.key === "Escape") { setOpen(false); setValue(""); } }}
        // auto-collapse when you click away and nothing was typed
        onBlur={() => { if (!value.trim()) { setOpen(false); setValue(""); } }}
        placeholder={placeholder}
        aria-label={placeholder}
        style={{ flex: 1 }}
      />
      <button type="button" className="btn" onClick={submit} disabled={loading} aria-busy={loading || undefined}>
        {loading ? "Adding" : "Add"}
      </button>
      <button type="button" className="icon-btn icon-btn--bare" onClick={() => { setOpen(false); setValue(""); }} aria-label="Cancel" style={{ width: "var(--ctl-h)", height: "var(--ctl-h)" }}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
});

// stable sort by manual Order; unordered items (null) keep their fetch order (last)
const byOrder = (a: { order?: number | null }, b: { order?: number | null }) => (a.order ?? Infinity) - (b.order ?? Infinity);

// clients sort by priority rating (5 → 0, highest first), then by manual Order
const byClient = (a: Task, b: Task) => (b.rating ?? 0) - (a.rating ?? 0) || byOrder(a, b);

// One Today slot (the strip holds up to six, side by side). Finishing an item
// does not remove it: it crosses out in place and stays clickable so the plan
// is still readable, and the check toggles back off. Deliberately spare:
// number, title, and with one or two cards a line saying whether a plan is
// waiting. The why and the links live inside the plan window.
function ActionCard({ action, index, onOpen, onToggleDone, onReorder, compact = false }: {
  action: ActionItem; index: number; onOpen: () => void; onToggleDone: (done: boolean) => void;
  onReorder?: (draggedId: string, targetId: string, placeBefore: boolean) => void; compact?: boolean;
}) {
  const [overSide, setOverSide] = useState<null | "left" | "right">(null); // where a dragged card would land
  const dragging = useRef(false); // tells a drag from a click
  const done = !!action.done;
  return (
    <div
      role="button" tabIndex={0}
      className={done ? "reveal-row today-card is-done" : "reveal-row today-card"}
      data-over={overSide ?? undefined}
      draggable={!action.id.startsWith("temp-")}
      onDragStart={(e) => {
        dragging.current = true;
        e.dataTransfer.setData("text/plain", action.id);
        e.dataTransfer.setData("x-today", ""); // marks a drag that started on the strip
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.classList.add("is-dragging");
      }}
      onDragEnd={(e) => { setTimeout(() => { dragging.current = false; }, 0); setOverSide(null); e.currentTarget.classList.remove("is-dragging"); }}
      // another Today card dragged across this one: show which side it lands on
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("x-today") || dragging.current) return;
        e.preventDefault(); e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect();
        setOverSide(e.clientX - b.left < b.width / 2 ? "left" : "right");
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverSide(null); }}
      onDrop={(e) => {
        const side = overSide;
        setOverSide(null);
        if (!e.dataTransfer.types.includes("x-today")) return;
        e.preventDefault(); e.stopPropagation();
        const draggedId = e.dataTransfer.getData("text/plain");
        if (draggedId && draggedId !== action.id) onReorder?.(draggedId, action.id, side !== "right");
      }}
      onClick={() => { if (dragging.current) return; onOpen(); }}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(); } }}
    >
      <div className="top">
        <span className="n">{done ? "Done" : String(index + 1).padStart(2, "0")}</span>
        <button
          type="button"
          // once finished the check stays visible, so it is plain what
          // happened and the item can be reopened with one click
          className={done ? "icon-btn icon-btn--on" : "row-action icon-btn"}
          aria-label={done ? `Reopen "${action.title}"` : `Finish "${action.title}"`}
          aria-pressed={done}
          onClick={(e) => { e.stopPropagation(); onToggleDone(!done); }}
        ><CheckIcon /></button>
      </div>
      <span className="t">{action.title}</span>
      {!compact && <span className="label plan">{action.plan?.trim() ? "Plan ready" : "No plan yet"}</span>}
    </div>
  );
}

// ---- Themes ----------------------------------------------------------------
// Every colour on the board is a token, so a theme is a set of token values
// and nothing else: globals.css holds one block per colourway, keyed by
// data-theme on <html>. Night is the default (no attribute). Station is the
// navy set with the two signals swapped. Paper is the daylight set.
type Theme = { key: "night" | "station" | "paper"; name: string };
const THEMES: Theme[] = [
  { key: "night", name: "Night" },
  { key: "station", name: "Station" },
  { key: "paper", name: "Paper" },
];

function Dashboard() {
  // The last board that loaded is kept on the device and painted at once; the
  // fresh rows replace it when they land. The board only mounts in the
  // browser, after the lock, so the device's store can be read here.
  const [cached] = useState(readBoardCache);
  const [shortTerm, setShortTerm] = useState<Project[]>(() => cached?.shortTerm ?? []);
  const [longTerm, setLongTerm] = useState<Project[]>(() => cached?.longTerm ?? []);
  const [clients, setClients] = useState<Task[]>([]);
  const [actions, setActions] = useState<ActionItem[]>(() => cached?.actions ?? []);
  const [goals, setGoals] = useState<Goal[]>(() => cached?.goals ?? []);
  const [brief, setBrief] = useState(() => cached?.brief ?? "");
  const [blakeItems, setBlakeItems] = useState<BlakeItem[]>([]);
  const [blakeFileCount, setBlakeFileCount] = useState(0);
  const [blakeSending, setBlakeSending] = useState<{ done: number; total: number } | null>(null);
  const [blakeReply, setBlakeReply] = useState<BlakeItem | null>(null);
  const [blakeShelfOpen, setBlakeShelfOpen] = useState(false);
  const [blakeAskOpen, setBlakeAskOpen] = useState(false);
  // Notion's query index lags a write by a few seconds, so a background
  // refetch right after a check-off can hand back the old state. Edits are
  // pinned here for a short window and win over server rows in fetchData.
  const blakeLocal = useRef<Map<string, { done: boolean; response: string; hidden?: boolean; keep?: BlakeItem; until: number }>>(new Map());
  const pinBlake = useCallback((id: string, patch: { done: boolean; response: string; hidden?: boolean; keep?: BlakeItem }) => {
    blakeLocal.current.set(id, { ...patch, until: Date.now() + 20000 });
  }, []);
  // server rows with the pinned local edits laid over them
  const applyBlakePins = useCallback((serverRows: BlakeItem[]): BlakeItem[] => {
    const now = Date.now();
    const pins = blakeLocal.current;
    pins.forEach((v, k) => { if (v.until <= now) pins.delete(k); });
    const rows = serverRows
      .filter(r => !pins.get(r.id)?.hidden)
      .map(r => { const p = pins.get(r.id); return p ? { ...r, done: p.done, response: p.response } : r; });
    // a row created seconds ago may not be in Notion's index yet; keep it
    const present = new Set(rows.map(r => r.id));
    pins.forEach((v, k) => { if (v.keep && !present.has(k)) rows.push(v.keep); });
    return rows;
  }, []);
  // Blake's side alone, without the whole board: used when his rows change
  const refreshBlake = useCallback(async () => {
    try {
      const [rowsRes, filesRes] = await Promise.all([
        fetch("/api/blake", { cache: "no-store" }),
        fetch("/api/blake/files", { cache: "no-store" }),
      ]);
      if (rowsRes.ok) {
        const d = await rowsRes.json();
        const rows: BlakeItem[] = (d.items || []).map((r: any) => ({
          id: r.id, title: r.title, notes: r.notes || "", done: !!r.done, response: r.response || "", side: r.side === "K" ? "K" : "B", created: r.created,
        }));
        setBlakeItems(applyBlakePins(rows));
      }
      if (filesRes.ok) {
        const f = await filesRes.json();
        setBlakeFileCount((f.files || []).length);
      }
    } catch {}
  }, [applyBlakePins]);
  // Heartbeat: every 15 seconds while the tab is visible, ask for the cheap
  // fingerprint of Blake's rows; pull the rows only when it moved. This is
  // what makes his sends show up here without a refresh.
  const blakeVersion = useRef<string | null>(null);
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/blake/version", { cache: "no-store" });
        if (!r.ok) return;
        const { v } = await r.json();
        if (blakeVersion.current !== null && v !== blakeVersion.current) refreshBlake();
        blakeVersion.current = v;
      } catch {}
    };
    check();
    const id = setInterval(check, 15000);
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { stopped = true; clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [refreshBlake]);
  const [openActionId, setOpenActionId] = useState<string | null>(null);
  const [verse, setVerse] = useState<Verse | null>(null);
  const [allVerses, setAllVerses] = useState<Verse[]>([]);
  const [verseIndex, setVerseIndex] = useState(0);
  const [aphorismo, setAphorismo] = useState<string | null>(null);
  const [aphorismoLoading, setAphorismoLoading] = useState(false);
  const [aphAdding, setAphAdding] = useState(false);
  const [aphDraft, setAphDraft] = useState("");
  const [emails, setEmails] = useState<Email[]>([]);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [sorenEmails, setSorenEmails] = useState<Email[]>([]);
  const [sorenConnected, setSorenConnected] = useState(false);
  const [nowPlaying, setNowPlaying] = useState<NowPlaying>({ connected: false });
  // live board snapshot for the ask box, rebuilt when board data changes
  const askDigestRef = useRef("");
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [volume, setVolume] = useState(50);
  const [loading, setLoading] = useState(() => !cached);
  const [queueDrag, setQueueDrag] = useState<null | "queue" | "projects">(null); // the list a dragged row is over
  const [todayDrag, setTodayDrag] = useState(false);
  // Any box on the board can open to fill it. One at a time; null is the board.
  const [openPane, setOpenPane] = useState<PaneKey | null>(null);
  const [vault] = useState(readVault); // the Obsidian vault's name, or "" where there is none to link to
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  const [openClientId, setOpenClientId] = useState<string | null>(null);

  useEffect(() => {
    askDigestRef.current = buildBoardDigest({ actions, shortTerm, longTerm, clients, goals, brief, blake: blakeItems });
  }, [actions, shortTerm, longTerm, clients, goals, brief, blakeItems]);
  const [toasts, setToasts] = useState<{ id: number; msg: string; undo?: () => void; actionLabel?: string }[]>([]);
  const spotifyInterval = useRef<NodeJS.Timeout | null>(null);
  // let each list open its add-input when its empty space is clicked
  const shortAddRef = useRef<AddHandle>(null);

  // actionLabel renames the toast's button (default "Undo") — voice capture uses
  // it to offer "Calendar" as the alternate destination.
  const toast = useCallback((msg: string, undo?: () => void, actionLabel?: string) => {
    const id = (typeof performance !== "undefined" ? performance.now() : 0) + Math.random();
    setToasts(prev => [...prev, { id, msg, undo, actionLabel }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), undo ? 7000 : 4000);
  }, []);

  // Global undo stack. Every mutation pushes an inverse closure; Ctrl/Cmd+Z pops
  // and runs the most recent one. Capped so it can't grow without bound.
  const undoStack = useRef<{ label: string; run: () => Promise<void> }[]>([]);
  const pushUndo = useCallback((label: string, run: () => Promise<void>) => {
    undoStack.current.push({ label, run });
    if (undoStack.current.length > 40) undoStack.current.shift();
  }, []);

  // Blake's list: check off (undoable) and clear the finished ones
  const toggleBlake = useCallback(async (id: string, done: boolean) => {
    const prev = blakeItems;
    const response = prev.find(i => i.id === id)?.response || "";
    pinBlake(id, { done, response });
    setBlakeItems(prev.map(i => (i.id === id ? { ...i, done } : i)));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", id, done }) });
      if (!r.ok) throw new Error();
      pushUndo(done ? "finish Blake item" : "reopen Blake item", async () => {
        pinBlake(id, { done: !done, response });
        setBlakeItems(items => items.map(i => (i.id === id ? { ...i, done: !done } : i)));
        await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "toggle", id, done: !done }) });
      });
    } catch {
      blakeLocal.current.delete(id);
      setBlakeItems(prev);
      toast("Couldn't update Blake's item");
    }
  }, [blakeItems, pinBlake, pushUndo, toast]);

  const clearBlakeDone = useCallback(async () => {
    const prev = blakeItems;
    const gone = prev.filter(i => i.done);
    if (!gone.length) return;
    gone.forEach(i => pinBlake(i.id, { done: true, response: i.response || "", hidden: true }));
    setBlakeItems(prev.filter(i => !i.done));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clearDone" }) });
      if (!r.ok) throw new Error();
      toast(`Cleared ${gone.length} from Blake's list`);
    } catch {
      gone.forEach(i => blakeLocal.current.delete(i.id));
      setBlakeItems(prev);
      toast("Couldn't clear Blake's list");
    }
  }, [blakeItems, pinBlake, toast]);

  // files and links dropped on the Blake column go to his shelf, one at a time
  const sendFilesToBlake = useCallback(async (files: File[], links: string[]) => {
    const failed: string[] = [];
    const total = files.length + links.length;
    let sent = 0;
    const jobs: { label: string; run: () => Promise<void> }[] = [
      ...files.map(f => ({ label: f.name, run: () => sendFileForBlake(f, { target: "files" }) })),
      ...links.map(l => ({ label: l, run: () => sendLinkForBlake(l, { target: "files" }) })),
    ];
    for (let i = 0; i < jobs.length; i++) {
      setBlakeSending({ done: i, total });
      try { await jobs[i].run(); sent++; setBlakeFileCount(c => c + 1); }
      catch { failed.push(jobs[i].label); }
    }
    setBlakeSending(null);
    if (sent) toast(total === 1 && sent === 1 ? `Sent ${links.length ? "the link" : files[0].name} to Blake` : `Sent ${sent} to Blake's shelf`);
    if (failed.length) toast(`Couldn't send ${failed.join(", ")}`);
  }, [toast]);

  // answer one of his requests: the written reply (or a bare check) goes on
  // the row and it flips Complete; reply files land under "From Knox"
  const openBlakeReply = useCallback((item: BlakeItem) => setBlakeReply(item), []);
  const replyToBlake = useCallback(async (id: string, text: string, files: File[], links: string[], justCheck: boolean) => {
    const prev = blakeItems;
    pinBlake(id, { done: true, response: text });
    setBlakeItems(prev.map(i => (i.id === id ? { ...i, done: true, response: text } : i)));
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "respond", id, text }) });
      if (!r.ok) throw new Error();
      const failed: string[] = [];
      for (const file of files) {
        try { await sendFileForBlake(file, { pageId: id, section: "response", by: "K" }); }
        catch { failed.push(file.name); }
      }
      for (const link of links) {
        try { await sendLinkForBlake(link, { pageId: id, section: "response", by: "K" }); }
        catch { failed.push(link); }
      }
      setBlakeReply(null);
      const okCount = files.length + links.length - failed.length;
      toast(justCheck ? "Checked off for Blake" : okCount > 0 ? `Replied to Blake with ${okCount} attachment${okCount === 1 ? "" : "s"}` : "Replied to Blake");
      if (failed.length) toast(`Couldn't send ${failed.join(", ")}`);
    } catch {
      blakeLocal.current.delete(id);
      setBlakeItems(prev);
      toast("Couldn't send that to Blake");
    }
  }, [blakeItems, pinBlake, toast]);

  // K side: ask him for something from the compose window. The row is made
  // first, then any files and links are hung on it; returns whether it sent.
  const askBlake = useCallback(async (title: string, notes: string, files: File[], links: string[]) => {
    const t = title.trim();
    if (!t) return false;
    const tempId = `temp-${Date.now()}`;
    setBlakeItems(items => [...items, { id: tempId, title: t, notes, done: false, side: "K" }]);
    try {
      const r = await fetch("/api/blake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", title: t, notes, side: "K" }) });
      if (!r.ok) throw new Error();
      const { item } = await r.json();
      const real: BlakeItem = { id: item.id, title: item.title, notes: item.notes || "", done: false, response: "", side: "K", created: item.created };
      pinBlake(real.id, { done: false, response: "", keep: real });
      setBlakeItems(items => items.map(i => (i.id === tempId ? real : i)));
      setBlakeAskOpen(false);
      const failed: string[] = [];
      for (const file of files) {
        try { await sendFileForBlake(file, { pageId: real.id }); } catch { failed.push(file.name); }
      }
      for (const link of links) {
        try { await sendLinkForBlake(link, { pageId: real.id }); } catch { failed.push(link); }
      }
      const okCount = files.length + links.length - failed.length;
      toast(okCount > 0 ? `Asked Blake, with ${okCount} attachment${okCount === 1 ? "" : "s"}` : `Asked Blake for: ${t}`);
      if (failed.length) toast(`Couldn't attach ${failed.join(", ")}`);
      return true;
    } catch {
      setBlakeItems(items => items.filter(i => i.id !== tempId));
      toast("Couldn't send that ask to Blake");
      return false;
    }
  }, [pinBlake, toast]);

  // files and links added to one of your own asks (no section: they sit with the ask)
  const attachToBlakeAsk = useCallback(async (id: string, files: File[], links: string[]) => {
    let sent = 0;
    const failed: string[] = [];
    for (const file of files) {
      try { await sendFileForBlake(file, { pageId: id }); sent++; }
      catch { failed.push(file.name); }
    }
    for (const link of links) {
      try { await sendLinkForBlake(link, { pageId: id }); sent++; }
      catch { failed.push(link); }
    }
    if (sent) toast(`Attached ${sent} to your ask`);
    if (failed.length) toast(`Couldn't attach ${failed.join(", ")}`);
  }, [toast]);

  // Census: while the board is open, pull the newest Health Center report out
  // of the Triad inbox and log its daily totals (a few seconds after load,
  // then every three hours). The first run backfills the year over a few
  // passes. Quiet unless it actually logged something new. The report lands
  // on weekday mornings, so through the morning in Tulsa it also takes a
  // light look every ten minutes: that is what gets the day's count in, and
  // the daily census email out, soon after the report arrives.
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const run = async (light = false) => {
      if (busy) return;
      busy = true;
      try {
        let wrote = 0;
        let mailed = false;
        let refused = false;
        for (let pass = 0; pass < 8 && !stopped; pass++) {
          const r = await fetch(light ? "/api/census/sync?light=1" : "/api/census/sync", { cache: "no-store" });
          if (!r.ok) return;
          const d = await r.json();
          wrote += d.written || 0;
          mailed = mailed || d.mail === "sent";
          refused = refused || d.mail === "failed";
          if (!d.remaining) {
            if (wrote > 0 && d.latest) {
              const when = new Date(`${d.latest.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
              toast(`Census logged through ${when}: ${d.latest.total} on the billed census`);
            }
            if (mailed) toast("Census email sent");
            // a send that failed is retried on the next check; the job page says why
            else if (refused) toast("Census email did not send. The census job page says why.");
            return;
          }
        }
      } catch {} finally { busy = false; }
    };
    // Two tabs of the board (or one that was asleep) fire their timers in the
    // same instant, and each would log the day and send the email. The browser
    // hands out one lock per name across tabs, so only one of them syncs; the
    // rest sit this round out. The server guards against the same thing from
    // two different devices.
    const sync = (light = false) => {
      const locks = (navigator as unknown as { locks?: { request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => unknown) => Promise<unknown> } }).locks;
      if (locks && typeof locks.request === "function") {
        locks.request("census-sync", { ifAvailable: true }, (lock) => (lock ? run(light) : undefined)).catch(() => {});
      } else run(light);
    };
    const tulsaHour = () => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    const first = setTimeout(() => sync(), 8000);
    const every = setInterval(() => sync(), 3 * 60 * 60 * 1000);
    const mornings = setInterval(() => { const h = tulsaHour(); if (h >= 6 && h < 13) sync(true); }, 10 * 60 * 1000);
    return () => { stopped = true; clearTimeout(first); clearInterval(every); clearInterval(mornings); };
  }, [toast]);
  const undoLast = useCallback(async () => {
    const item = undoStack.current.pop();
    if (!item) { toast("Nothing to undo"); return; }
    try { await item.run(); toast(`Undid: ${item.label}`); }
    catch { toast("Undo failed"); }
  }, [toast]);

  // Ctrl/Cmd+Z anywhere undoes the last mutation. Skip when the user is typing in
  // a text field so the browser's native text-undo keeps working there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key !== "z" && e.key !== "Z") return;
      const el = document.activeElement as HTMLElement | null;
      const tag = (el?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || el?.isContentEditable) return;
      e.preventDefault();
      undoLast();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undoLast]);

  // ensure the tasks DB has an "Order" field so manual reordering can persist
  useEffect(() => {
    fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ensureOrderField" }) }).catch(() => {});
  }, []);

  // Each source fetches independently so one slow endpoint never blocks the
  // others — no single-dependency bottleneck.
  const fetchTasks = useCallback(async () => {
    try {
      const res = await fetch("/api/notion");
      // A failed read keeps what is on screen, and the device's copy, as they are.
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.shortTerm) || !Array.isArray(data.actions)) return;
      // The queue and Clients keep the manual Order saved in Notion; projects
      // are placed by the map, so their order is left alone.
      const nextShort: Project[] = (data.shortTerm || []).slice().sort(byOrder);
      const nextActions: ActionItem[] = (data.actions || []).slice().sort(byOrder);
      setShortTerm(nextShort);
      setLongTerm(data.longTerm || []);
      setClients((data.clients || []).slice().sort(byClient));
      setActions(nextActions);
      setGoals(data.goals || []);
      setBrief(data.brief || "");
      writeBoardCache({ shortTerm: nextShort, longTerm: data.longTerm || [], actions: nextActions, goals: data.goals || [], brief: data.brief || "" });
      setBlakeItems(applyBlakePins((data.blake || []) as BlakeItem[]));
      setBlakeFileCount(data.blakeFiles || 0);
    } catch {}
  }, []);

  const fetchVerse = useCallback(async () => {
    try {
      const res = await fetch("/api/verse");
      const data = await res.json();
      setVerse(data.verse || data); // handle both old and new format
      setAllVerses(data.allVerses || []);
      setVerseIndex(data.dayOfYear || 0);
    } catch {}
  }, []);

  const fetchAphorismo = useCallback(async () => {
    try {
      const res = await fetch("/api/aphorismo");
      const data = await res.json();
      setAphorismo(data.aphorismo || null);
    } catch {}
  }, []);

  const fetchStatic = useCallback(async () => {
    // no skeleton on a refresh: what is on screen stays until the new rows land
    await fetchTasks();
    setLoading(false);
    // these update their own slots as they arrive; not gated on each other
    fetchVerse();
    fetchAphorismo();
  }, [fetchTasks, fetchVerse, fetchAphorismo]);

  const fetchSpotify = useCallback(async () => {
    try {
      const res = await fetch("/api/spotify/now-playing");
      const data = await res.json();
      if (data.expired) {
        await fetch("/api/spotify/refresh", { method: "POST" });
        const res2 = await fetch("/api/spotify/now-playing");
        setNowPlaying(await res2.json());
      } else {
        setNowPlaying(data);
      }
    } catch {}
  }, []);

  const fetchGmail = useCallback(async () => {
    try {
      const res = await fetch("/api/gmail");
      const data = await res.json();
      setGmailConnected(data.connected);
      setEmails(data.emails || []);
    } catch {}
  }, []);

  const fetchSoren = useCallback(async () => {
    try {
      const res = await fetch("/api/zoho");
      const data = await res.json();
      setSorenConnected(data.connected);
      setSorenEmails(data.emails || []);
    } catch {}
  }, []);

  const fetchPlaylists = useCallback(async () => {
    try {
      const res = await fetch("/api/spotify/playlists");
      const data = await res.json();
      setPlaylists(data.playlists || []);
    } catch {}
  }, []);

  const rerollAphorismo = useCallback(async () => {
    setAphorismoLoading(true);
    try {
      const res = await fetch("/api/aphorismo");
      const data = await res.json();
      setAphorismo(data.aphorismo || null);
    } catch {}
    setAphorismoLoading(false);
  }, []);

  // Add a quote to the rotation straight from the footer — no Notion trip. The
  // new quote shows immediately; undo archives the page it created.
  const addAphorism = useCallback(async (text: string) => {
    const t = text.trim();
    if (!t) return;
    const prev = aphorismo;
    setAphorismo(t);
    try {
      const res = await fetch("/api/aphorismo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) { setAphorismo(prev); toast("Couldn’t save the quote. Try again"); return; }
      toast("Added to Aphorismo");
      pushUndo(`add quote “${undoClip(t)}”`, async () => {
        await fetch("/api/aphorismo", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive", id: data.id }),
        }).catch(() => {});
        fetchAphorismo();
      });
    } catch {
      setAphorismo(prev); toast("Couldn’t save the quote. Try again");
    }
  }, [aphorismo, toast, pushUndo, fetchAphorismo]);

  // CLEAR on the Today panel: finished items leave the board (un-tagged, they
  // stay Complete in Notion). Nothing is pulled in to replace them — Today only
  // ever shows what's deliberately tagged in Notion (the morning routine's
  // three, or anything tagged by hand). No auto-promotion from the backlog.
  const clearToday = async () => {
    const finished = actions.filter(a => a.done && !a.id.startsWith("temp-"));
    if (!finished.length) { toast("Nothing is checked off yet. Clear only takes away finished items"); return; }

    setActions(prev => prev.filter(a => !a.done)); // optimistic

    const tag = (id: string, tagged: boolean, order?: number | null) =>
      fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionTag", id, tagged, ...(typeof order === "number" ? { order } : {}) }),
      });
    try {
      await Promise.all(finished.map(a => tag(a.id, false)));
      pushUndo("clear Today", async () => {
        await Promise.all(finished.map(a => tag(a.id, true, a.order))).catch(() => {});
        await fetchTasks();
      });
      toast(`Cleared ${finished.length} finished`);
    } catch {
      toast("Couldn’t clear. Try again");
    }
    await fetchTasks();
  };

  // Nudge a goal's percent by hand (the bar in the goals window is clickable).
  // useCallback so the memoized map isn't re-rendered by the 1 Hz clock tick.
  const setGoalPercent = useCallback(async (id: string, percent: number) => {
    const g = goals.find(x => x.id === id);
    if (!g) return;
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    const prev = g.percent;
    if (pct === prev) return;
    setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: pct } : x)));
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setGoalPercent", id, percent: pct }),
      });
      if (!res.ok) { setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x))); toast("Couldn’t save progress. Nothing changed"); return; }
      pushUndo(`set “${undoClip(g.title)}” to ${pct}%`, async () => {
        setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x)));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setGoalPercent", id, percent: prev }) }).catch(() => {});
      });
    } catch {
      setGoals(cur => cur.map(x => (x.id === id ? { ...x, percent: prev } : x)));
      toast("Couldn’t save progress. Nothing changed");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals, toast, pushUndo]);

  // The + on an email row: the subject becomes a Short Term task, the email BODY
  // lands in the task's notes (so opening the task shows the whole message), and
  // a link back to the thread rides along. The email itself stays put (✓
  // archives it separately).
  const makeTaskFromEmail = async (email: Email, source: "gmail" | "zoho") => {
    const title = email.subject && email.subject !== "(no subject)" ? email.subject : `Email from ${email.from}`;
    toast(`Added to the queue: “${undoClip(title)}”`);
    // fetch the body while the task is being created — neither waits on the other
    const contentP = fetch(`/api/${source}?content=${encodeURIComponent(email.id)}`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    const id = await addTask(title, "Short Term");
    if (!id) return;
    if (email.link) {
      fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setLinks", id, links: `Email|${email.link}` }),
      }).catch(() => {});
    }
    const c = await contentP;
    let bodyText = (c?.text || "").trim();
    if (!bodyText && c?.html) bodyText = htmlToText(c.html);
    if (!bodyText) {
      // say so instead of failing silently — the task exists either way, and
      // the thread link on it still reaches the full message
      toast("Task made, but couldn’t pull the email body");
      return;
    }
    const clean = bodyText
      .replace(/\r/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
    // Notes is a Notion rich-text property capped at 2000 chars — leave room for
    // the header line and mark the cut when a long email doesn't fit
    const header = `# ${email.from}${email.date ? `, ${email.date}` : ""}`;
    const room = 1980 - header.length;
    const notes = `${header}\n${clean.length > room ? clean.slice(0, room) + "\n[cut]" : clean}`;
    fetch("/api/notion", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setClientNotes", id, notes }),
    }).then(res => {
      if (res.ok) patchProject(id, p => ({ ...p, notes })); // visible on open, no refetch
    }).catch(() => {});
  };

  // ---- Hold-` voice ---------------------------------------------------------
  // Hold the backtick key to dictate. In a text field the words land at the
  // caret; anywhere else they go to the queue as said, with Undo on the toast
  // for when it misheard. A quick tap still types a plain backtick.
  // The colourway persists per device, by name. The board only ever mounts in
  // the browser (the lock renders first), so the saved one can be read at once;
  // layout.tsx has already put it on <html> before first paint.
  const [themeIdx, setThemeIdx] = useState(() => {
    try {
      const saved = THEMES.findIndex(t => t.key === localStorage.getItem("knox_theme_v2"));
      return saved >= 0 ? saved : 0;
    } catch { return 0; }
  });
  const theme = THEMES[themeIdx] || THEMES[0];
  useEffect(() => {
    const root = document.documentElement;
    if (theme.key === "night") delete root.dataset.theme; else root.dataset.theme = theme.key;
  }, [theme.key]);
  const cycleTheme = () => {
    const next = (themeIdx + 1) % THEMES.length;
    setThemeIdx(next);
    try { localStorage.setItem("knox_theme_v2", THEMES[next].key); } catch {}
    toast(`Theme: ${THEMES[next].name}`);
  };

  const [voice, setVoice] = useState<{ mode: "field" | "capture"; text: string } | null>(null);
  // latest handler closures for the once-registered key listeners. Null at
  // first paint (addTask is declared further down), assigned every
  // commit — voice can only fire after mount, so it always sees them populated.
  const voiceOps = useRef<null | {
    addTask: (title: string, status: "Short Term" | "Clients", priority?: boolean) => Promise<string | null>;
    toast: (msg: string, undo?: () => void, actionLabel?: string) => void;
    fetchTasks: () => Promise<void>;
  }>(null);
  useEffect(() => { voiceOps.current = { addTask, toast, fetchTasks }; });
  // modal state mirrored into a ref so the once-registered key listeners see it
  const modalOpenRef = useRef(false);
  modalOpenRef.current = !!(openProjectId || openClientId || openActionId || blakeReply || blakeShelfOpen || blakeAskOpen);

  // Alt and a digit opens a box, in the order the selector lists them. Alt
  // and 0 puts the board back, and so does Escape when no window is open.
  const openPaneRef = useRef(openPane);
  openPaneRef.current = openPane;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpenRef.current) return;
      const digit = e.altKey && !e.ctrlKey && !e.metaKey ? /^Digit([0-6])$/.exec(e.code) : null;
      if (digit) {
        e.preventDefault();
        if (!e.repeat) keyClick();
        setOpenPane(digit[1] === "0" ? null : PANES[Number(digit[1]) - 1].key);
        return;
      }
      if (e.key === "Escape" && openPaneRef.current && !isTextField(document.activeElement)) setOpenPane(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // the playlists are only fetched when the player is opened
  useEffect(() => { if (openPane === "music") fetchPlaylists(); }, [openPane, fetchPlaylists]);

  useEffect(() => {
    let rec: any = null;              // active SpeechRecognition instance
    let listening = false;            // recognition actually started
    let holdTimer: number | null = null;
    let held = false;                 // physical key currently down
    let target: HTMLElement | null = null; // field focused when the hold began
    let finalText = "";
    let cancelled = false;            // Esc / click while listening → discard

    const commit = () => {
      const ops = voiceOps.current;
      const text = finalText.trim();
      const discard = cancelled;
      cancelled = false;
      listening = false; rec = null; finalText = "";
      setVoice(null);
      if (discard || !text || !ops) return;
      if (target) { insertTextAtCursor(target, text); target = null; return; }
      // no field held focus: what was said goes to the queue as said, date
      // words and all, with Undo for when it misheard
      const title = text.charAt(0).toUpperCase() + text.slice(1);
      const created = ops.addTask(title, "Short Term");
      ops.toast(`Added to the queue: “${title.length > 26 ? title.slice(0, 26) + "…" : title}”`, async () => {
        const id = await created;
        if (id) await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "complete" }) }).catch(() => {});
        voiceOps.current?.fetchTasks();
      });
    };

    const start = () => {
      const SR = (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition;
      if (!SR) { voiceOps.current?.toast("Voice needs Chrome or Edge. This browser has no speech input"); return; }
      rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.onresult = (ev: any) => {
        let interim = "";
        finalText = "";
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        setVoice(v => (v ? { ...v, text: (finalText + interim).trim() } : v));
      };
      rec.onerror = (ev: any) => {
        if (ev.error === "not-allowed") voiceOps.current?.toast("The mic is blocked. Allow it for this site in the browser");
      };
      rec.onend = commit; // fires after stop() AND after silence timeouts
      try { rec.start(); } catch { rec = null; return; }
      listening = true;
      setVoice({ mode: target ? "field" : "capture", text: "" });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Backquote" || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault(); // never let raw backticks spray into the page while held
      if (e.repeat || held) return;
      held = true;
      const a = document.activeElement;
      target = isTextField(a) ? (a as HTMLElement) : null;
      holdTimer = window.setTimeout(() => { holdTimer = null; start(); }, 250);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Backquote") return;
      held = false;
      if (holdTimer !== null) {
        // released before the hold threshold → it was a tap, type the backtick
        clearTimeout(holdTimer); holdTimer = null;
        if (target) insertTextAtCursor(target, "`", false);
        target = null;
        return;
      }
      if (listening && rec) { try { rec.stop(); } catch { commit(); } } // commit runs via onend
    };

    // Bail out mid-dictation: Escape or clicking anywhere discards the take.
    // Both run in the capture phase so the same press can't also close a modal,
    // and the cancelling click is swallowed so it doesn't open what it hit.
    const cancel = () => {
      cancelled = true;
      if (rec) { try { rec.stop(); } catch { commit(); } } else commit();
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !listening) return;
      e.preventDefault(); e.stopPropagation();
      cancel();
    };
    const onPointerDown = () => {
      if (!listening) return;
      window.addEventListener("click", (ce) => { ce.stopPropagation(); ce.preventDefault(); }, { capture: true, once: true });
      cancel();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      if (holdTimer !== null) clearTimeout(holdTimer);
      if (rec) { rec.onend = null; try { rec.stop(); } catch {} }
    };
  }, []);

  // ---- Type anywhere → Short Term ------------------------------------------
  // With nothing focused, just start typing: the Short Term add box opens with
  // that first keystroke already in it. "/" keeps jumping to the header capture,
  // "`" belongs to voice, and modals/inputs/buttons are left alone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 || e.key === "/" || e.key === "`" || e.key === " ") return;
      if (modalOpenRef.current) return;
      const a = document.activeElement as HTMLElement | null;
      if (isTextField(a)) return;
      // focused buttons/links/rows handle their own keys (Space/Enter activate)
      if (a && a !== document.body && (a.tagName === "BUTTON" || a.tagName === "A" || a.tagName === "SELECT" || a.getAttribute("role") === "button" || a.getAttribute("role") === "radio")) return;
      e.preventDefault();
      shortAddRef.current?.openWith?.(e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    fetchStatic();
    fetchSpotify();
    fetchGmail();
    fetchSoren();
  }, [fetchStatic, fetchSpotify, fetchGmail, fetchSoren]);

  useEffect(() => {
    spotifyInterval.current = setInterval(fetchSpotify, 10000);
    return () => { if (spotifyInterval.current) clearInterval(spotifyInterval.current); };
  }, [fetchSpotify]);

  // Keep the board live: refetch everything on a slow interval and whenever the
  // tab comes back into focus, so the morning routine's writes (the three, the
  // goals, the Brief) appear without touching REFRESH. Skips while a modal is
  // open or an optimistic add is still reconciling, so a background reconcile
  // can't clobber an in-flight edit.
  const tempPendingRef = useRef(false);
  tempPendingRef.current =
    shortTerm.some(t => t.id.startsWith("temp-")) ||
    longTerm.some(p => p.id.startsWith("temp-"));
  useEffect(() => {
    const refresh = () => {
      if (document.hidden || modalOpenRef.current || tempPendingRef.current) return;
      fetchTasks(); fetchGmail(); fetchSoren();
    };
    const iv = setInterval(refresh, 4 * 60 * 1000);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", onVis); };
  }, [fetchTasks, fetchGmail, fetchSoren]);



  // trim a title for use inside a short undo label
  const undoClip = (s: string) => (s.length > 24 ? s.slice(0, 24) + "…" : s);

  // open a project's modal, clearing any hover preview first so a popover can't
  // stay pinned on screen behind/after the modal
  const handleOpenProject = useCallback((id: string) => setOpenProjectId(id), []);
  const handleOpenAction = useCallback((id: string) => setOpenActionId(id), []);
  // a box opens to fill the board, and the same control puts it back
  const togglePane = (key: PaneKey) => setOpenPane(cur => (cur === key ? null : key));

  // stable handles for the map/banner (memoized components stay quiet through
  // the every-second clock re-render)


  // Save a client's note (optimistic; persisted to the Notion "Notes" property).
  const saveClientNotes = async (id: string, notes: string) => {
    if (id.startsWith("temp-")) return;
    const prev = clients.find(c => c.id === id)?.notes ?? "";
    if (prev === notes) return;
    setClients(cs => cs.map(c => c.id === id ? { ...c, notes } : c));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id, notes }) });
      if (!res.ok) { setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c)); toast("Couldn’t save note. Nothing changed"); return; }
      pushUndo("edit note", async () => {
        setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id, notes: prev }) });
      });
    } catch { setClients(cs => cs.map(c => c.id === id ? { ...c, notes: prev } : c)); toast("Couldn’t save note. Nothing changed"); }
  };

  // Set a client's 1–5 priority; re-sorts so higher priority floats to the top.
  const setClientRating = async (id: string, rating: number) => {
    if (id.startsWith("temp-")) return;
    const cur = clients.find(c => c.id === id);
    if (!cur) return;
    const prev = cur.rating ?? 0;
    if (prev === rating) return;
    setClients(cs => cs.map(c => c.id === id ? { ...c, rating } : c).sort(byClient)); // optimistic + re-sort
    const revert = () => setClients(cs => cs.map(c => c.id === id ? { ...c, rating: prev } : c).sort(byClient));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientRating", id, rating }) });
      if (!res.ok) { revert(); toast("Couldn’t save that. Nothing changed"); return; }
      pushUndo(`set ${cur.title.slice(0, 20)} priority`, async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientRating", id, rating: prev }) });
      });
    } catch { revert(); toast("Couldn’t save that. Nothing changed"); }
  };

  const completeTask = async (id: string) => {
    const done = shortTerm.find(t => t.id === id) || longTerm.find(t => t.id === id) || clients.find(t => t.id === id) || actions.find(a => a.id === id);
    // optimistic: drop it from the UI immediately
    setShortTerm(prev => prev.filter(t => t.id !== id));
    setLongTerm(prev => prev.filter(t => t.id !== id));
    setClients(prev => prev.filter(t => t.id !== id));
    setActions(prev => prev.filter(a => a.id !== id));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "complete" }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t complete. Nothing changed"); return; }
      pushUndo(`complete “${undoClip(done?.title || "task")}”`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "restore" }) });
        await fetchTasks();
      });
    } catch {
      await fetchTasks(); toast("Couldn’t complete. Nothing changed");
    }
  };

  const editTask = async (id: string, newTitle: string) => {
    const prevTitle = (shortTerm.find(t => t.id === id) || longTerm.find(t => t.id === id) || clients.find(t => t.id === id))?.title ?? "";
    // Optimistic update
    setShortTerm(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));
    setLongTerm(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));
    setClients(prev => prev.map(t => t.id === id ? { ...t, title: newTitle } : t));

    // API call
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, title: newTitle, action: "update" }),
      });
      if (!res.ok) {
        await fetchTasks(); // revert just the task lists (no full-dashboard reload)
        toast("Couldn’t rename it. Nothing changed");
        return;
      }
      if (prevTitle && prevTitle !== newTitle) {
        pushUndo(`rename to “${undoClip(newTitle)}”`, async () => {
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, title: prevTitle, action: "update" }) });
          await fetchTasks();
        });
      }
    } catch {
      await fetchTasks();
      toast("Couldn’t rename it. Nothing changed");
    }
  };

  // Short Term tasks and Clients differ in shape (Short Term carries a checklist,
  // Clients don't), so add to the right list with the right shape. Returns the
  // created page id so callers (voice capture's CALENDAR button, email→task) can
  // follow up on the row they just made.
  const addTask = async (title: string, status: "Short Term" | "Clients", priority = false): Promise<string | null> => {
    const tempId = `temp-${Date.now()}`;
    if (status === "Short Term") setShortTerm(prev => [...prev, { id: tempId, title, items: [], priority }]);
    else setClients(prev => [...prev, { id: tempId, title }]);
    const rollback = () => status === "Short Term"
      ? setShortTerm(prev => prev.filter(t => t.id !== tempId))
      : setClients(prev => prev.filter(t => t.id !== tempId));
    const swap = (realId: string) => status === "Short Term"
      ? setShortTerm(prev => prev.map(t => t.id === tempId ? { ...t, id: realId } : t))
      : setClients(prev => prev.map(t => t.id === tempId ? { ...t, id: realId } : t));
    try {
      const res = await fetch("/api/notion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { rollback(); toast("Couldn’t add. Try again"); return null; }
      // swap the temp id for the real page id in place (no reconcile GET)
      if (data.id) {
        swap(data.id);
        // persist priority for a task added straight into the High Priority box
        if (priority && status === "Short Term") {
          fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setPriority", id: data.id, priority: true }) }).catch(() => {});
        }
        pushUndo(`add “${undoClip(title)}”`, async () => {
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) });
          await fetchTasks();
        });
        return data.id as string;
      } else fetchTasks();
    } catch {
      rollback(); toast("Couldn’t add. Try again");
    }
    return null;
  };

  // A Long Term "project" is a Notion page (Status=Long Term) that starts empty.
  const addProject = async (title: string) => {
    const tempId = `temp-${Date.now()}`;
    setLongTerm(prev => [...prev, { id: tempId, title, items: [] }]);
    try {
      const res = await fetch("/api/notion", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, status: "Long Term" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLongTerm(prev => prev.filter(p => p.id !== tempId));
        toast("Couldn’t create project. Try again");
        return;
      }
      if (data.id) {
        // swap temp -> real page id in place (new project has no items yet), and
        // carry an already-open modal across the swap so it doesn't vanish
        setLongTerm(prev => prev.map(p => p.id === tempId ? { ...p, id: data.id } : p));
        setOpenProjectId(cur => (cur === tempId ? data.id : cur));
        pushUndo(`add project “${undoClip(title)}”`, async () => {
          setOpenProjectId(cur => (cur === data.id ? null : cur));
          await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) });
          await fetchTasks();
        });
      } else {
        fetchTasks();
      }
    } catch {
      setLongTerm(prev => prev.filter(p => p.id !== tempId));
      toast("Couldn’t create project. Try again");
    }
  };

  // A project can live in either Short Term or Long Term, so update whichever
  // list holds it (ids are unique, so at most one list actually changes).
  const patchProject = (projectId: string, fn: (p: Project) => Project) => {
    setLongTerm(prev => prev.map(p => p.id === projectId ? fn(p) : p));
    setShortTerm(prev => prev.map(p => p.id === projectId ? fn(p) : p));
  };
  const findProject = (projectId: string): Project | null =>
    longTerm.find(p => p.id === projectId) || shortTerm.find(p => p.id === projectId) || null;

  // Save a project's notes to its Notion page (reuses the generic Notes property
  // writer). Optimistic with revert + undo.
  const saveProjectNotes = async (projectId: string, notes: string) => {
    if (projectId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.notes ?? "";
    if (prev === notes) return;
    patchProject(projectId, p => ({ ...p, notes }));
    const revert = () => patchProject(projectId, p => ({ ...p, notes: prev }));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id: projectId, notes }) });
      if (!res.ok) { revert(); toast("Couldn’t save notes. Nothing changed"); return; }
      pushUndo("edit notes", async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setClientNotes", id: projectId, notes: prev }) });
      });
    } catch { revert(); toast("Couldn’t save notes. Nothing changed"); }
  };

  // Save a project's reference links (optimistic, with revert + undo).
  const saveProjectLinks = async (projectId: string, links: SavedLink[]) => {
    if (projectId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.links ?? "";
    const next = serializeLinks(links);
    if (prev === next) return;
    patchProject(projectId, p => ({ ...p, links: next }));
    const revert = () => patchProject(projectId, p => ({ ...p, links: prev }));
    try {
      const res = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setLinks", id: projectId, links: next }) });
      if (!res.ok) { revert(); toast("Couldn’t save link. Nothing changed"); return; }
      pushUndo("edit links", async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setLinks", id: projectId, links: prev }) });
      });
    } catch { revert(); toast("Couldn’t save link. Nothing changed"); }
  };

  // ----- Checklist items within a project (optimistic) -----
  const addChecklistItem = async (projectId: string, text: string) => {
    if (projectId.startsWith("temp-")) return; // project page doesn't exist yet
    const trimmed = text.trim();
    if (!trimmed) return;
    const tempId = `temp-${Date.now()}`;
    patchProject(projectId, p => ({ ...p, items: [...p.items, { id: tempId, text: trimmed, checked: false }] }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "addChecklistItem", projectId, text: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item?.id) {
        patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== tempId) }));
        return;
      }
      // swap the temp id for the real Notion block id
      patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === tempId ? { ...it, id: data.item.id } : it) }));
      const realId = data.item.id;
      pushUndo(`add item “${undoClip(trimmed)}”`, async () => {
        patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== realId) }));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deleteChecklistItem", itemId: realId }) });
      });
    } catch {
      patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== tempId) }));
    }
  };

  const deleteChecklistItem = async (projectId: string, itemId: string) => {
    if (itemId.startsWith("temp-")) return;
    const proj = findProject(projectId);
    const idx = proj ? proj.items.findIndex(it => it.id === itemId) : -1;
    const removed = idx >= 0 ? proj!.items[idx] : null;
    patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== itemId) }));
    // on failure re-insert only the removed item at its old spot, keeping any
    // concurrent toggles/adds to sibling items intact
    const restore = () => {
      if (!removed) return;
      patchProject(projectId, p => {
        if (p.items.some(it => it.id === removed.id)) return p;
        const items = [...p.items];
        items.splice(Math.min(idx, items.length), 0, removed);
        return { ...p, items };
      });
    };
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deleteChecklistItem", itemId }),
      });
      if (!res.ok) { restore(); return; }
      if (removed) {
        // the original block is gone; undo re-creates it as a fresh block
        pushUndo(`delete item “${undoClip(removed.text)}”`, async () => {
          const r = await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addChecklistItem", projectId, text: removed.text }) });
          const d = await r.json().catch(() => ({}));
          const newId = d.item?.id || `temp-${Date.now()}`;
          patchProject(projectId, p => {
            const items = [...p.items];
            items.splice(Math.min(idx, items.length), 0, { id: newId, text: removed.text, checked: false });
            return { ...p, items };
          });
        });
      }
    } catch {
      restore();
    }
  };

  // Check / un-check a checklist item. The item stays in the list struck
  // through — that persistence is what makes project progress measurable.
  const toggleChecklistItem = async (projectId: string, itemId: string, checked: boolean) => {
    if (itemId.startsWith("temp-")) return;
    const prev = findProject(projectId)?.items.find(it => it.id === itemId)?.checked ?? false;
    if (prev === checked) return;
    const patch = (v: boolean) => patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, checked: v } : it) }));
    patch(checked);
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateChecklistItem", itemId, checked }),
      });
      if (!res.ok) { patch(prev); toast("Couldn’t update the item. Nothing changed"); return; }
      pushUndo(`${checked ? "check" : "uncheck"} an item`, async () => {
        patch(prev);
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateChecklistItem", itemId, checked: prev }) }).catch(() => {});
      });
    } catch {
      patch(prev); toast("Couldn’t update the item. Nothing changed");
    }
  };

  const editChecklistItem = async (projectId: string, itemId: string, text: string) => {
    if (itemId.startsWith("temp-")) return;
    const trimmed = text.trim();
    const prev = findProject(projectId)?.items.find(it => it.id === itemId)?.text ?? "";
    if (!trimmed || trimmed === prev) return;
    patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, text: trimmed } : it) }));
    const revert = () => patchProject(projectId, p => ({ ...p, items: p.items.map(it => it.id === itemId ? { ...it, text: prev } : it) }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateChecklistItem", itemId, text: trimmed }),
      });
      if (!res.ok) { revert(); toast("Couldn’t rename item. Nothing changed"); return; }
      pushUndo(`rename item to “${undoClip(trimmed)}”`, async () => {
        revert();
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateChecklistItem", itemId, text: prev }) });
      });
    } catch {
      revert(); toast("Couldn’t rename item. Nothing changed");
    }
  };

  // Reorder a project's checklist items. Notion can't move blocks, so we recreate
  // them in the new order (server appends the new sequence then deletes the old
  // blocks); the item ids therefore change, which we swap in from the response.
  const reorderChecklistItems = async (projectId: string, newItems: ChecklistItem[]) => {
    const proj = findProject(projectId);
    if (!proj) return;
    const prevItems = proj.items;
    if (newItems.some(it => it.id.startsWith("temp-"))) return; // wait until every block is saved
    if (newItems.length === prevItems.length && newItems.every((it, i) => it.id === prevItems[i].id)) return; // unchanged
    patchProject(projectId, p => ({ ...p, items: newItems })); // optimistic
    const oldIds = prevItems.map(it => it.id);
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reorderChecklist", projectId, items: newItems.map(it => ({ text: it.text, checked: it.checked })), oldIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.items)) { await fetchTasks(); toast("Couldn’t reorder. Nothing changed"); return; }
      patchProject(projectId, p => ({ ...p, items: data.items })); // swap temp/old ids for the new block ids
      pushUndo("reorder items", async () => {
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reorderChecklist", projectId, items: prevItems.map(it => ({ text: it.text, checked: it.checked })), oldIds: data.items.map((it: any) => it.id) }),
        }).catch(() => {});
        await fetchTasks();
      });
    } catch { await fetchTasks(); toast("Couldn’t reorder. Nothing changed"); }
  };

  // Pull a checklist item OUT of a project (drag it off the modal): it becomes its
  // own Short Term task and the project window closes.
  const extractChecklistItem = async (projectId: string, itemId: string) => {
    if (itemId.startsWith("temp-") || projectId.startsWith("temp-")) return;
    const removed = findProject(projectId)?.items.find(it => it.id === itemId);
    if (!removed) return;
    const text = removed.text;
    patchProject(projectId, p => ({ ...p, items: p.items.filter(it => it.id !== itemId) })); // optimistic remove
    const tempId = `temp-extract-${Date.now()}`;
    setShortTerm(prev => [...prev, { id: tempId, title: text || "Untitled", items: [], priority: false }]);
    setOpenProjectId(null); // pull the user out of the window view
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "extractItem", projectId, itemId, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) { setShortTerm(prev => prev.filter(t => t.id !== tempId)); await fetchTasks(); toast("Couldn’t pull out. Nothing changed"); return; }
      setShortTerm(prev => prev.map(t => t.id === tempId ? { ...t, id: data.id } : t));
      pushUndo(`pull out “${undoClip(text)}”`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: data.id, action: "complete" }) }).catch(() => {});
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "addChecklistItem", projectId, text }) }).catch(() => {});
        await fetchTasks();
      });
    } catch { setShortTerm(prev => prev.filter(t => t.id !== tempId)); await fetchTasks(); toast("Couldn’t pull out. Nothing changed"); }
  };

  // Merge one movable item INTO a bucket: its title (and its own checklist items)
  // become checklist items in the target, and the source page is archived.
  const mergeInto = async (targetId: string, sourceId: string) => {
    if (!sourceId || sourceId === targetId) return;
    if (targetId.startsWith("temp-") || sourceId.startsWith("temp-")) return;
    const source = findProject(sourceId);
    if (!source) return;
    const targetTitle = findProject(targetId)?.title || "";

    const stamp = Date.now();
    const merged = [
      { id: `temp-${stamp}-t`, text: source.title, checked: false },
      ...source.items.map((it, i) => ({ id: `temp-${stamp}-${i}`, text: it.text, checked: it.checked })),
    ];
    // optimistic: remove the source, append its content to the target
    setLongTerm(prev => prev.filter(p => p.id !== sourceId));
    setShortTerm(prev => prev.filter(p => p.id !== sourceId));
    if (openProjectId === sourceId) setOpenProjectId(null);
    patchProject(targetId, p => ({ ...p, items: [...p.items, ...merged] }));

    let ok = false;
    let appendedIds: string[] = [];
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mergeInto", targetId, sourceId,
          title: source.title, items: source.items.map(it => ({ text: it.text, checked: it.checked })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      ok = res.ok && !!data.success;
      appendedIds = data.appendedIds || [];
    } catch {}
    // reconcile: swaps temp item ids for real block ids and confirms the source
    // is gone (or restores the true state if the merge failed)
    await fetchTasks();
    const clip = (s: string) => (s.length > 22 ? s.slice(0, 22) + "…" : s);
    if (ok) {
      const undoMerge = async () => {
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unmerge", sourceId, blockIds: appendedIds }),
        }).catch(() => {});
        await fetchTasks();
      };
      toast(`Merged “${clip(source.title)}” into “${clip(targetTitle)}”`, undoMerge);
      pushUndo(`merge “${undoClip(source.title)}”`, undoMerge);
    } else {
      toast("Couldn’t file it there. Nothing changed");
    }
  };

  // Move a task between Short Term and Long Term by dragging it to the other list
  const moveTask = async (id: string, target: "Short Term" | "Long Term") => {
    if (id.startsWith("temp-")) return; // not yet reconciled to a real page id
    const inShort = shortTerm.find(t => t.id === id);
    const inLong = longTerm.find(p => p.id === id);
    const src = inShort || inLong;
    if (!src) return;
    // already in the target list -> nothing to do
    if ((inShort && target === "Short Term") || (inLong && target === "Long Term")) return;

    // optimistic move between the two lists — both carry a checklist now, so move
    // the whole project across; the items persist (its Notion blocks stay put).
    if (target === "Short Term") {
      setLongTerm(prev => prev.filter(p => p.id !== id));
      setShortTerm(prev => [...prev, src]);
    } else {
      setShortTerm(prev => prev.filter(t => t.id !== id));
      setLongTerm(prev => [...prev, src]);
    }

    const origin: "Short Term" | "Long Term" = inShort ? "Short Term" : "Long Term";
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: target, action: "move" }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t move it. Nothing changed"); return; }
      pushUndo(`move “${undoClip(src.title)}” to ${target}`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status: origin, action: "move" }) });
        await fetchTasks();
      });
    } catch {
      await fetchTasks(); toast("Couldn’t move it. Nothing changed");
    }
  };

  // Flag/unflag a Short Term task as high priority (persists to Notion's Priority
  // checkbox); optimistic, reverts via a refetch on failure.
  const setPriority = async (id: string, priority: boolean) => {
    if (id.startsWith("temp-")) return;
    const cur = findProject(id);
    if (cur && !!cur.priority === priority) return; // already in that state
    const wasPriority = !!cur?.priority;
    const title = cur?.title || "task";
    patchProject(id, p => ({ ...p, priority }));
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setPriority", id, priority }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t move it in the queue. Nothing changed"); return; }
      pushUndo(`${priority ? "flag" : "unflag"} “${undoClip(title)}”`, async () => {
        patchProject(id, p => ({ ...p, priority: wasPriority }));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setPriority", id, priority: wasPriority }) });
      });
    } catch {
      await fetchTasks(); toast("Couldn’t move it in the queue. Nothing changed");
    }
  };

  // Drop handler for the Short Term high/normal zones: pull the item into Short
  // Term if it came from Long Term, then set its priority flag.
  // Personal notes on a Today item — the Scratch property, its own space. The
  // routine's why-line in Notes is never touched, so the box starts empty.
  const saveActionScratch = async (id: string, scratch: string) => {
    const a = actions.find(x => x.id === id);
    if (!a || (a.scratch || "") === scratch) return;
    const prev = a.scratch || "";
    setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch } : x)));
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setScratch", id, scratch }),
      });
      if (!res.ok) { setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x))); toast("Couldn’t save the note. Nothing changed"); return; }
      pushUndo(`edit notes on “${undoClip(a.title)}”`, async () => {
        setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x)));
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setScratch", id, scratch: prev }) }).catch(() => {});
      });
    } catch {
      setActions(cur => cur.map(x => (x.id === id ? { ...x, scratch: prev } : x)));
      toast("Couldn’t save the note. Nothing changed");
    }
  };

  // Drag a Short Term / High Priority task INTO Today: a deliberate hand-tag,
  // which is exactly what the tag-only rule allows. Buckets are refused, and
  // the six cap is enforced at the door.
  const moveTaskToToday = async (id: string) => {
    if (!id || id.startsWith("temp-")) return;
    if (actions.some(a => a.id === id)) return; // already on the board
    const t = shortTerm.find(x => x.id === id);
    if (!t) {
      if (longTerm.some(p => p.id === id)) toast("Projects stay on the map. Drag a queue row up instead");
      return;
    }
    if (actions.length >= 6) { toast("Today is full. It holds six"); return; }
    const nextOrder = actions.reduce((m, a) => Math.max(m, a.order ?? 0), 0) + 1;
    setShortTerm(prev => prev.filter(x => x.id !== id));
    setActions(prev => [...prev, { id, title: t.title, notes: t.notes, links: t.links, plan: "", order: nextOrder, done: false, status: "Short Term" }]);
    try {
      const res = await fetch("/api/notion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionTag", id, tagged: true, order: nextOrder }),
      });
      if (!res.ok) { await fetchTasks(); toast("Couldn’t tag it. Nothing changed"); return; }
      pushUndo(`put “${undoClip(t.title)}” on Today`, async () => {
        await fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setActionTag", id, tagged: false }) }).catch(() => {});
        await fetchTasks();
      });
      toast("Added to Today");
    } catch {
      await fetchTasks(); toast("Couldn’t tag it. Nothing changed");
    }
    await fetchTasks();
  };

  // Drag-reorder within the Today board. Order = index persists to Notion, so
  // the arrangement survives refreshes and the morning routine's next write.
  const reorderActions = (draggedId: string, targetId: string, placeBefore: boolean) => {
    if (!draggedId || draggedId === targetId || draggedId.startsWith("temp-")) return;
    const prevIds = actions.map(a => a.id);
    const dragged = actions.find(a => a.id === draggedId);
    const arr = actions.filter(a => a.id !== draggedId);
    const ti = arr.findIndex(a => a.id === targetId);
    if (!dragged || ti < 0) return;
    arr.splice(placeBefore ? ti : ti + 1, 0, dragged);
    setActions(arr.map((a, i) => ({ ...a, order: i })));
    persistTaskOrder(arr.map(a => a.id));
    pushUndo("reorder Today", async () => {
      setActions(cur => sortByIds(cur, prevIds).map((a, i) => ({ ...a, order: i })));
      persistTaskOrder(prevIds);
    });
  };

  // A Today card dragged into High Priority (or plain Short Term): it leaves
  // the board — un-tagged, deliberately, by your own hand — and lands as a
  // Short Term task with the priority flag to match the box it was dropped on.
  // Dragging a finished card reopens it (Status back to Short Term).
  const moveActionOut = async (id: string, priority: boolean) => {
    const a = actions.find(x => x.id === id);
    if (!a) return;
    setActions(prev => prev.filter(x => x.id !== id));
    setShortTerm(prev => [...prev, { id, title: a.title, items: [], priority, notes: a.notes, links: a.links }]);
    const post = (body: Record<string, unknown>) =>
      fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      await Promise.all([
        post({ action: "setActionTag", id, tagged: false }),
        post({ action: "setPriority", id, priority }),
        post({ id, status: "Short Term", action: "move" }),
      ]);
      pushUndo(`move “${undoClip(a.title)}” off Today`, async () => {
        await Promise.all([
          post({ action: "setActionTag", id, tagged: true, order: a.order }),
          post({ action: "setPriority", id, priority: false }),
          a.done ? post({ action: "setActionDone", id, done: true }) : Promise.resolve(),
        ]).catch(() => {});
        await fetchTasks();
      });
      toast(priority ? "Back in the queue, held at the top" : "Back in the queue");
    } catch {
      toast("Couldn’t move it. Nothing changed");
    }
    await fetchTasks();
  };

  // Something let go over the queue: a Today card leaves the strip and becomes
  // a queue row, a project comes back as one. A row already in the queue
  // stays where it is.
  const dropToQueue = (id: string) => {
    if (!id || id.startsWith("temp-")) return;
    if (actions.some(a => a.id === id)) { moveActionOut(id, false); return; }
    if (longTerm.some(p => p.id === id)) moveTask(id, "Short Term");
  };

  // Persist a list's manual order to Notion (Order = index for each page id).
  const persistTaskOrder = (ids: string[]) => {
    fetch("/api/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reorderTasks", ids }) }).catch(() => {});
  };
  const sortByIds = <T extends { id: string }>(arr: T[], ids: string[]) => {
    const pos = new Map(ids.map((id, i) => [id, i]));
    return [...arr].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity));
  };

  // Drag a row to a new place in its own list. In the queue a row dropped
  // beside one held at the top joins those, and the other way round. Returns
  // true when it reordered, so the row's drop handler knows to stop the event.
  const reorderTask = (draggedId: string, targetId: string, placeBefore: boolean): boolean => {
    if (!draggedId || draggedId === targetId || draggedId.startsWith("temp-")) return false;
    const inShort = shortTerm.some(t => t.id === draggedId) && shortTerm.some(t => t.id === targetId);
    const inClients = clients.some(t => t.id === draggedId) && clients.some(t => t.id === targetId);
    const apply = (list: (Task | Project)[], setList: (v: any) => void) => {
      const prevIds = list.map(t => t.id);
      const dr = list.find(t => t.id === draggedId)!;
      const arr = list.filter(t => t.id !== draggedId);
      const ti = arr.findIndex(t => t.id === targetId);
      arr.splice(placeBefore ? ti : ti + 1, 0, dr);
      setList(arr);
      persistTaskOrder(arr.map(t => t.id));
      pushUndo("reorder", async () => { setList((cur: any[]) => sortByIds(cur, prevIds)); persistTaskOrder(prevIds); });
    };
    if (inShort) {
      const dr = shortTerm.find(t => t.id === draggedId)!;
      const tg = shortTerm.find(t => t.id === targetId)!;
      // dropped beside a row with the other flag: it takes that row's flag,
      // so "held at the top" follows where the row was put
      if (!!dr.priority !== !!tg.priority) {
        setPriority(draggedId, !!tg.priority);
        apply(shortTerm.map(t => (t.id === draggedId ? { ...t, priority: !!tg.priority } : t)), setShortTerm);
        return true;
      }
      apply(shortTerm, setShortTerm);
      return true;
    }
    if (inClients) { apply(clients, setClients); return true; }
    return false;
  };

  const archiveEmail = async (id: string) => {
    const em = emails.find(e => e.id === id);
    setEmails(prev => prev.filter(e => e.id !== id));
    try {
      const res = await fetch("/api/gmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { toast("Couldn’t archive it. Nothing changed"); }
      else pushUndo(`archive “${undoClip(em?.subject || "email")}”`, async () => {
        await fetch("/api/gmail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "unarchive" }) });
        await fetchGmail();
      });
    } catch { toast("Couldn’t archive it. Nothing changed"); }
    await fetchGmail();
  };

  const archiveSorenEmail = async (id: string) => {
    const em = sorenEmails.find(e => e.id === id);
    setSorenEmails(prev => prev.filter(e => e.id !== id));
    try {
      const res = await fetch("/api/zoho", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) { toast("Couldn’t archive it. Nothing changed"); }
      else pushUndo(`archive “${undoClip(em?.subject || "email")}”`, async () => {
        await fetch("/api/zoho", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action: "unarchive" }) });
        await fetchSoren();
      });
    } catch { toast("Couldn’t archive it. Nothing changed"); }
    await fetchSoren();
  };

  const spotifyAction = async (action: string) => {
    // optimistic: flip play/pause in the UI immediately
    if (action === "play" || action === "pause") {
      setNowPlaying(p => ({ ...p, playing: action === "play" }));
    }
    await fetch("/api/spotify/now-playing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setTimeout(fetchSpotify, 500);
  };

  const setSpotifyVolume = async (v: number) => {
    setVolume(v);
    await fetch(`/api/spotify/volume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ volume: v }),
    });
  };

  const playPlaylist = async (uri: string) => {
    await fetch("/api/spotify/playlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uri }),
    });
    setTimeout(fetchSpotify, 800);
  };

  // Finish / un-finish a Today item. It stays on the board either way: crossed
  // off rather than removed, still clickable to read its plan. Optimistic, with
  // a rollback if Notion rejects it, and Ctrl+Z flips it back.
  const toggleActionDone = useCallback(async (id: string, done: boolean) => {
    const prev = actions.find(a => a.id === id);
    if (!prev || !!prev.done === done) return;
    const priorStatus = prev.status || "Short Term";
    const patch = (v: boolean) => setActions(cur => cur.map(a => (a.id === id ? { ...a, done: v } : a)));
    patch(done);
    try {
      const res = await fetch("/api/notion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setActionDone", id, done, status: priorStatus }),
      });
      if (!res.ok) { patch(!done); toast(done ? "Couldn’t finish that. Nothing changed" : "Couldn’t reopen that. Nothing changed"); return; }
      const data = await res.json().catch(() => ({}));
      if (data.status) setActions(cur => cur.map(a => (a.id === id ? { ...a, status: data.status } : a)));
      pushUndo(`${done ? "finish" : "reopen"} “${undoClip(prev.title)}”`, async () => {
        patch(!done);
        await fetch("/api/notion", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "setActionDone", id, done: !done, status: priorStatus }),
        }).catch(() => {});
      });
    } catch {
      patch(!done); toast("Couldn’t update that. Nothing changed");
    }
  }, [actions, pushUndo, toast]);

  const progressPct = nowPlaying.duration ? (nowPlaying.progress || 0) / nowPlaying.duration * 100 : 0;

  // modal + hover read live project state so optimistic item edits reflect instantly
  // the windows read live project state, so an optimistic edit shows at once
  const openProject = openProjectId ? findProject(openProjectId) : null;
  const openClient = openClientId ? clients.find(c => c.id === openClientId) : null;
  const openAction = openActionId ? actions.find(a => a.id === openActionId) : null;
  // one queue: rows held at the top first, then the rest, each in its saved order
  const queue = [...shortTerm.filter(t => t.priority), ...shortTerm.filter(t => !t.priority)];
  // what each box holds, shown on its key in the selector
  const paneCounts: Partial<Record<PaneKey, number>> = {
    queue: queue.length,
    map: longTerm.length,
    mail: gmailConnected ? emails.length : undefined,
    blake: blakeItems.filter(i => !i.done).length,
  };
  // previous, play or pause, next: used by the deck and by the player
  const transport = ([
    { action: "previous", icon: "prev", aria: "Previous track" },
    { action: nowPlaying.playing ? "pause" : "play", icon: nowPlaying.playing ? "pause" : "play", aria: nowPlaying.playing ? "Pause" : "Play" },
    { action: "next", icon: "next", aria: "Next track" },
  ] as { action: string; icon: IconName; aria: string }[]).map(btn => (
    <button type="button" key={btn.action} className="icon-btn icon-btn--bare" aria-label={btn.aria} onClick={() => spotifyAction(btn.action)}>
      <Icon name={btn.icon} size={13} />
    </button>
  ));
  // how far into the track, as twenty ticks; there whenever a track is loaded
  const trackMeter = nowPlaying.duration ? (
    <div className="meter meter--ticks" role="progressbar" aria-label="Track progress" aria-valuenow={Math.round(progressPct)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }} />
    </div>
  ) : null;
  // Today shows six, full stop. Anything tagged beyond six stays off the board
  // (the header shows the surplus count so over-tagging is visible).
  const todayShown = actions.slice(0, 6);
  const shownVerse = allVerses[verseIndex] || verse;

  return (
    <div className="cc" data-open={openPane ?? undefined}>
      {/* The deck: the date, the clock, the voice slot and the two quiet
          actions. While a view covers the music box, what is playing sits
          beside the date, so the music can be stopped from anywhere. In the
          desktop app the deck is also the title bar: drag it to move the
          window, double click it to maximize. Its keys still click. */}
      <header className="cc-deck" data-tauri-drag-region="deep">
        <h1 className="vh">Dashboard</h1>
        <div className="cc-id">
          <DeckDate />
          {nowPlaying.connected && openPane !== null && openPane !== "music" && (
            <div className="cc-now">
              <span className="ctl">{transport}</span>
              <button type="button" className="what" onClick={() => togglePane("music")} title="Open music">
                <span className="t">{nowPlaying.track || "Nothing playing"}</span>
                {nowPlaying.artist ? <span className="a">{nowPlaying.artist}</span> : null}
              </button>
            </div>
          )}
        </div>
        <DeckClock />
        <div className="cc-side">
          {/* the voice slot: what is heard shows here while the key is held */}
          <div className="cc-voice" aria-live="polite">
            {voice ? (
              <>
                <span aria-hidden className="mark" />
                <span>{voice.mode === "field" ? "Dictating" : "Listening"}</span>
                <span className="heard">{voice.text || "…"}</span>
              </>
            ) : (
              <span aria-hidden>Hold <kbd>`</kbd> to talk</span>
            )}
          </div>
          <div className="cc-acts">
            <SoundKeys />
            <button type="button" className="btn" onClick={cycleTheme} title="Next colourway" aria-label={`Colourway: ${theme.name}. Click for the next one`}>{theme.name}</button>
            <button type="button" className="btn" onClick={() => { fetchStatic(); fetchGmail(); fetchSoren(); fetchSpotify(); }}>
              <Icon name="refresh" size={13} />Refresh
            </button>
          </div>
        </div>
      </header>

      {/* The strip: the whole board or one box opened to fill it, as numbered
          keys (Alt and the digit), then the day as a dial with a needle at now. */}
      <div className="cc-bar">
        <nav className="cc-nav" aria-label="Views">
          <button type="button" aria-current={openPane === null ? "page" : undefined} aria-keyshortcuts="Alt+0 Escape" onClick={() => setOpenPane(null)} title="The whole board (Alt 0, or Esc)">Board</button>
          {PANES.map((p, i) => (
            <button
              key={p.key} type="button"
              aria-current={openPane === p.key ? "page" : undefined}
              aria-label={paneCounts[p.key] !== undefined ? `${p.name}, ${paneCounts[p.key]}` : p.name}
              aria-keyshortcuts={`Alt+${i + 1}`}
              onClick={() => setOpenPane(p.key)}
              title={`Open ${p.name} (Alt ${i + 1})`}
            >
              {p.name}
              {paneCounts[p.key] !== undefined && <span className="fig">{paneCounts[p.key]}</span>}
            </button>
          ))}
        </nav>
        <DayRule />
      </div>

      {/* Today: the day's six, numbered, in one strip. Queue rows dragged
          here join it. */}
      <section className="cc-today" aria-label="Today">
        <div className="cc-today-head">
          <h2>Today</h2>
          <div className="cc-today-meta">
            {actions.length > 6 && (
              <span className="fig" title={`${actions.length} rows are tagged for Today; the board shows six`}>
                6/{actions.length}
              </span>
            )}
            {actions.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={clearToday}
                title="Finished items leave the board. Nothing is pulled in: Today only shows what is tagged in Notion"
              >Clear finished</button>
            )}
          </div>
        </div>
        <div
          className={todayDrag ? "cc-today-drop is-over" : "cc-today-drop"}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("x-today")) return; // each card handles its own reorder
            e.preventDefault(); e.dataTransfer.dropEffect = "move";
            if (!todayDrag) setTodayDrag(true);
          }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setTodayDrag(false); }}
          onDrop={(e) => {
            if (e.dataTransfer.types.includes("x-today")) return;
            e.preventDefault();
            setTodayDrag(false);
            const id = e.dataTransfer.getData("text/plain");
            if (id) moveTaskToToday(id);
          }}
        >
          {loading ? (
            <div className="cc-today-cards" aria-hidden>
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="today-card skeleton" />)}
            </div>
          ) : actions.length === 0 ? (
            <p className="cc-today-empty">Nothing here yet. The morning Cowork run puts three here, and a queue row dragged up joins them.</p>
          ) : (
            // one row, however many there are: the cards share the strip evenly
            <div className="cc-today-cards">
              {todayShown.map((a, i) => (
                <ActionCard key={a.id} action={a} index={i} compact={todayShown.length > 2} onOpen={() => setOpenActionId(a.id)} onToggleDone={(d) => toggleActionDone(a.id, d)} onReorder={reorderActions} />
              ))}
            </div>
          )}
        </div>
      </section>

      <main className="cc-main" id="board">
        {/* The queue: one list, numbered from the top. Opened, it sits beside
            the projects, and rows are filed either way by dragging. */}
        <section className={openPane === "queue" ? "pane is-open" : "pane"} data-pane="queue" aria-label="Queue">
          <div className="queue-cols">
            <div
              className={queueDrag === "queue" ? "queue-col queue-col--numbered is-over" : "queue-col queue-col--numbered"}
              onDragOver={(e) => {
                const t = e.dataTransfer.types;
                if (!t.includes("x-today") && !t.includes("x-list/long")) return; // queue rows reorder among themselves
                e.preventDefault(); e.dataTransfer.dropEffect = "move";
                if (queueDrag !== "queue") setQueueDrag("queue");
              }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setQueueDrag(null); }}
              onDrop={(e) => {
                setQueueDrag(null);
                const t = e.dataTransfer.types;
                if (!t.includes("x-today") && !t.includes("x-list/long")) return;
                e.preventDefault();
                dropToQueue(e.dataTransfer.getData("text/plain"));
              }}
            >
              <header className="pane-head">
                <h2>Queue</h2>
                <div className="side">
                  <span className="fig">{queue.length}</span>
                  {openPane !== "queue" && <ExpandButton name="the queue" open={false} onToggle={() => togglePane("queue")} />}
                </div>
              </header>
              <div className="pane-body" onClick={(e) => { if (e.target === e.currentTarget) shortAddRef.current?.open(); }}>
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => <div key={i} className="task-row skeleton" aria-hidden />)
                ) : (
                  <TaskList
                    tasks={queue}
                    empty="The queue is empty. Type anywhere to add the first thing."
                    onComplete={completeTask} onEdit={editTask} onOpen={handleOpenProject}
                    listKey="short" onReorder={reorderTask} onFlag={setPriority}
                  />
                )}
              </div>
              <div className="pane-foot">
                <AddTaskInput ref={shortAddRef} onAdd={(title) => addTask(title, "Short Term")} />
              </div>
            </div>

            {openPane === "queue" && (
              <div
                className={queueDrag === "projects" ? "queue-col is-over" : "queue-col"}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes("x-list/short")) return;
                  e.preventDefault(); e.dataTransfer.dropEffect = "move";
                  if (queueDrag !== "projects") setQueueDrag("projects");
                }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setQueueDrag(null); }}
                onDrop={(e) => {
                  setQueueDrag(null);
                  if (!e.dataTransfer.types.includes("x-list/short")) return;
                  e.preventDefault();
                  const id = e.dataTransfer.getData("text/plain");
                  if (id) moveTask(id, "Long Term");
                }}
              >
                <header className="pane-head">
                  <h2>Projects</h2>
                  <div className="side">
                    <span className="fig">{longTerm.length}</span>
                    <ExpandButton name="the queue" open onToggle={() => togglePane("queue")} />
                  </div>
                </header>
                <div className="pane-body">
                  {longTerm.length === 0 ? (
                    <p className="pane-empty">No projects yet. Drop a queue row here to keep it as one.</p>
                  ) : longTerm.map(p => <ProjectRow key={p.id} project={p} onOpen={handleOpenProject} onMerge={mergeInto} />)}
                </div>
                <div className="pane-foot">
                  <AddTaskInput onAdd={addProject} placeholder="New project" />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* The map: the one open box. Goals, the projects under them, their steps. */}
        <MapStage
          open={openPane === "map"} onToggle={() => togglePane("map")}
          goals={goals} projects={longTerm} actions={actions}
          loading={loading} vault={vault}
          onOpenProject={handleOpenProject} onOpenAction={handleOpenAction}
          onSetPercent={setGoalPercent} onAddProject={addProject}
          onFile={mergeInto} onStore={(id) => moveTask(id, "Long Term")}
          onToQueue={(id) => moveTask(id, "Short Term")} onExtract={extractChecklistItem}
        />

        {/* Mail: the inbox as a short list; opened, it is read and answered here. */}
        <MailPane
          open={openPane === "mail"} onToggle={() => togglePane("mail")}
          connected={gmailConnected} emails={emails}
          onArchive={archiveEmail} onMakeTask={(e) => makeTaskFromEmail(e, "gmail")}
        />

        {/* Blake's list */}
        <BlakePane
          open={openPane === "blake"} onToggle={() => togglePane("blake")}
          items={blakeItems} loading={loading} fileCount={blakeFileCount} sending={blakeSending}
          onCheck={toggleBlake} onOpenItem={openBlakeReply} onOpenAsk={() => setBlakeAskOpen(true)}
          onClearDone={clearBlakeDone} onDropFiles={sendFilesToBlake} onOpenShelf={() => setBlakeShelfOpen(true)}
        />

        {/* Music: what is playing, the transport and how far into the track.
            Open, it is the whole player, with the volume and the playlists. */}
        <section className={openPane === "music" ? "pane is-open" : "pane"} data-pane="music" aria-label="Music">
          <header className="pane-head">
            <h2>Music</h2>
            <div className="side"><ExpandButton name="music" open={openPane === "music"} onToggle={() => togglePane("music")} /></div>
          </header>
          {!nowPlaying.connected ? (
            <ConnectButton href="/api/spotify/login" label="Connect Spotify" what="Not connected. What is playing shows here." />
          ) : openPane !== "music" ? (
            <div className="pane-body music">
              <div className="now">
                {nowPlaying.albumArt && <img className="art" src={nowPlaying.albumArt} width={44} height={44} alt="" />}
                <div className="who">
                  <p className="track">{nowPlaying.track || "Nothing playing"}</p>
                  {nowPlaying.artist && <p className="artist">{nowPlaying.artist}</p>}
                </div>
                <div className="ctl">{transport}</div>
              </div>
              {trackMeter}
            </div>
          ) : (
            <div className="music-cols">
              <div className="pane-body music">
                <div className="now">
                  {nowPlaying.albumArt && (
                    <img className="art" src={nowPlaying.albumArt} width={160} height={160} alt={nowPlaying.track ? `Album art for ${nowPlaying.track}` : ""} />
                  )}
                  <div className="who">
                    <p className="track">{nowPlaying.track || "Nothing playing"}</p>
                    {nowPlaying.artist && <p className="artist">{nowPlaying.artist}</p>}
                  </div>
                </div>
                {trackMeter}
                <div className="ctl">
                  {transport}
                  <label className="label" htmlFor="volume">Volume</label>
                  <input id="volume" type="range" min={0} max={100} value={volume} onChange={e => setSpotifyVolume(Number(e.target.value))} />
                  <span className="fig">{volume}</span>
                </div>
                <p className="win-note">Playing from the wrong account? <a className="link" href="/api/spotify/login">Sign in to Spotify again</a> and pick the right one.</p>
              </div>
              <div className="pane-body">
                {playlists.length === 0 ? (
                  <p className="pane-empty">No playlists to show.</p>
                ) : playlists.map(p => (
                  <button type="button" key={p.id} className="list-btn" onClick={() => playPlaylist(p.uri)}>{p.name}</button>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>

      {/* The foot: a saying, the day's verse, and the ask box */}
      <footer className="cc-foot">
        <div>
          {aphorismo ? (
            <>
              <button type="button" className="icon-btn icon-btn--bare" onClick={rerollAphorismo} disabled={aphorismoLoading} aria-label="Another saying">
                <Icon name="refresh" size={12} />
              </button>
              <button
                type="button"
                className="icon-btn icon-btn--bare"
                onClick={() => { setAphAdding(a => !a); setAphDraft(""); }}
                aria-label={aphAdding ? "Cancel the new saying" : "Add a saying"}
                aria-expanded={aphAdding}
              ><Icon name={aphAdding ? "close" : "plus"} size={12} /></button>
              {aphAdding ? (
                <input
                  autoFocus
                  className="field"
                  value={aphDraft}
                  onChange={(e) => setAphDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && aphDraft.trim()) { addAphorism(aphDraft); setAphAdding(false); setAphDraft(""); }
                    if (e.key === "Escape") { e.stopPropagation(); setAphAdding(false); setAphDraft(""); }
                  }}
                  placeholder="A new saying. Enter saves, Esc cancels"
                  aria-label="New saying"
                  style={{ flex: 1 }}
                />
              ) : (
                <p className="saying">{aphorismo}</p>
              )}
            </>
          ) : (
            <div className="skeleton" style={{ height: 8, width: 200 }} />
          )}
        </div>

        <div>
          {shownVerse && allVerses.length > 0 ? (
            <>
              <p className="saying">{shownVerse.text}</p>
              <span className="ref">{shownVerse.ref}</span>
              <button
                type="button"
                className="icon-btn icon-btn--bare"
                onClick={() => setVerseIndex((i) => (i - 1 + allVerses.length) % allVerses.length)}
                aria-label="Previous verse"
              ><Icon name="left" size={12} /></button>
              <button
                type="button"
                className="icon-btn icon-btn--bare"
                onClick={() => setVerseIndex((i) => (i + 1) % allVerses.length)}
                aria-label="Next verse"
              ><Icon name="right" size={12} /></button>
            </>
          ) : (
            <div className="skeleton" style={{ height: 8, width: 200 }} />
          )}
        </div>

        <div>
          <AskClaude digestRef={askDigestRef} />
        </div>
      </footer>

      {openProject && (
        <ProjectModal
          project={openProject}
          list={shortTerm.some(p => p.id === openProject.id) ? "Short Term" : longTerm.some(p => p.id === openProject.id) ? "Long Term" : null}
          onClose={() => setOpenProjectId(null)}
          onAddItem={addChecklistItem}
          onDeleteItem={deleteChecklistItem}
          onToggleItem={toggleChecklistItem}
          onEditItem={editChecklistItem}
          onEditTitle={editTask}
          onArchive={(id) => { completeTask(id); setOpenProjectId(null); }}
          onMove={moveTask}
          onReorderItems={reorderChecklistItems}
          onExtractItem={extractChecklistItem}
          onSaveNotes={saveProjectNotes}
          onSaveLinks={saveProjectLinks}
        />
      )}

      {openAction && (
        <ActionPlanModal
          action={openAction}
          onClose={() => setOpenActionId(null)}
          onComplete={() => toggleActionDone(openAction.id, !openAction.done)}
          onSaveScratch={saveActionScratch}
        />
      )}

      {openClient && (
        <ClientNoteModal
          client={openClient}
          onClose={() => setOpenClientId(null)}
          onSaveNotes={saveClientNotes}
          onEditTitle={editTask}
        />
      )}

      {blakeReply && (
        <BlakeReplyModal
          item={blakeItems.find(i => i.id === blakeReply.id) || blakeReply}
          onClose={() => setBlakeReply(null)}
          onReply={replyToBlake}
          onAttachAsk={attachToBlakeAsk}
          onToggle={async (id, done) => { await toggleBlake(id, done); setBlakeReply(null); }}
          onNotice={toast}
        />
      )}

      {blakeShelfOpen && (
        <BlakeShelfModal onClose={() => setBlakeShelfOpen(false)} onNotice={toast} onRemoved={() => setBlakeFileCount(c => Math.max(0, c - 1))} />
      )}

      {blakeAskOpen && (
        <BlakeAskModal onClose={() => setBlakeAskOpen(false)} onSend={askBlake} />
      )}

      {/* transient status toasts — sync failures and merge undo */}
      {toasts.length > 0 && (
        <div aria-live="polite" className="toasts">
          {toasts.map(t => (
            <div key={t.id} role="status" className="toast">
              <span>{t.msg}</span>
              {t.undo && (
                <button type="button" className="btn" onClick={() => { t.undo!(); setToasts(prev => prev.filter(x => x.id !== t.id)); }}>{t.actionLabel || "Undo"}</button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const ACCESS_CODE = "2904";

// Simple client-side access gate. Note: this only keeps casual visitors out —
// the code ships in the page bundle, so it isn't real security.
function Lock({ onUnlock }: { onUnlock: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const submit = () => {
    if (value.trim() === ACCESS_CODE) {
      // localStorage is per-browser and persists across tab closes, so this
      // device stays unlocked while a different browser/device must enter the code
      try { localStorage.setItem("knox_unlocked", "1"); } catch {}
      onUnlock();
    } else {
      setError(true);
      setValue("");
    }
  };

  return (
    <main className="lock" data-tauri-drag-region="deep">
      <div className="box">
        <h1 className="vh">Dashboard</h1>
        <label htmlFor="access-code">Access code</label>
        <input
          id="access-code"
          ref={inputRef}
          className="field field--mono"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Access code"
          aria-invalid={error || undefined}
          aria-describedby="access-help"
          value={value}
          onChange={e => { setValue(e.target.value); if (error) setError(false); }}
          onKeyDown={e => { if (e.key === "Enter") submit(); }}
        />
        <p className="help" id="access-help" role={error ? "alert" : undefined} aria-live="assertive">
          {error ? "That code did not match. Try it again." : ""}
        </p>
        <button type="button" className="btn btn--primary" onClick={submit}>Open the board</button>
      </div>
    </main>
  );
}

export default function Page() {
  const [unlocked, setUnlocked] = useState(false);
  const [ready, setReady] = useState(false);

  // read the saved unlock state once, client-side, before deciding what to show
  useEffect(() => {
    try { setUnlocked(localStorage.getItem("knox_unlocked") === "1"); } catch {}
    setReady(true);
  }, []);

  // Nothing until the saved state is read, to avoid a flash of the lock on
  // reload. The window keys sit outside both views, so the desktop app can be
  // moved, sized and closed from the lock as well.
  const view = !ready ? null : !unlocked ? <Lock onUnlock={() => setUnlocked(true)} /> : <Dashboard />;
  return (
    <>
      {view}
      <WindowKeys />
    </>
  );
}
