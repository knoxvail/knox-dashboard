"use client";

// Today: what he is doing now, then what comes after it. The first thing left
// is set large with the one filled key on the board; the rest wait under it,
// smaller. The number is the key: press it and that one is done, and the next
// moves up. What is finished folds into one quiet line at the foot, where it
// can be put back or cleared away.
//
// It holds six, and only what is tagged for Today in Notion. Nothing is ever
// pulled in to fill a gap. Deliberately spare: a number and a title. The why
// and the links are in the plan, which opens from the title.

import "../today.css";
import { useEffect, useId, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { ActionItem } from "./kit";

const SIX = 6;

const Check = () => (
  <svg className="check" width={22} height={22} viewBox="0 0 22 22" aria-hidden focusable="false"><path d="M4 11.5l5 5L18.5 5.5" /></svg>
);

type Side = "top" | "bottom";

function Item({ action, n, next, over, onOver, onDone, onOpen, onFlag, onReorder }: {
  action: ActionItem; n: number; next: boolean;
  over: Side | null; onOver: (side: Side | null) => void; // where a dragged one would land
  onDone: (byKey: boolean) => void; onOpen: () => void; onFlag: () => void;
  onReorder: (draggedId: string, targetId: string, placeBefore: boolean) => void;
}) {
  const dragging = useRef(false); // tells a drag from a click
  const { title } = action;
  return (
    <li
      className={next ? "today-card is-next" : "today-card"}
      data-over={over ?? undefined}
      draggable={!action.id.startsWith("temp-")}
      onDragStart={(e) => {
        dragging.current = true;
        e.dataTransfer.setData("text/plain", action.id);
        e.dataTransfer.setData("x-today", ""); // marks a drag that started in Today
        e.dataTransfer.effectAllowed = "move";
        e.currentTarget.classList.add("is-dragging");
      }}
      onDragEnd={(e) => { setTimeout(() => { dragging.current = false; }, 0); e.currentTarget.classList.remove("is-dragging"); }}
      // another of today's dragged across this one: show which side it lands on
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("x-today") || dragging.current) return;
        e.preventDefault(); e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect();
        onOver(e.clientY - b.top < b.height / 2 ? "top" : "bottom");
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) onOver(null); }}
      onDrop={(e) => {
        const side = over;
        onOver(null);
        if (!e.dataTransfer.types.includes("x-today")) return;
        e.preventDefault(); e.stopPropagation();
        const id = e.dataTransfer.getData("text/plain");
        if (id && id !== action.id) onReorder(id, action.id, side !== "bottom");
      }}
    >
      <button type="button" className="today-key" data-high={action.priority || undefined} aria-label={`Finish \u201c${title}\u201d${action.priority ? ", high priority" : ""}`} title="Done" onClick={(e) => onDone(e.detail === 0)}>
        <span className="n">{n}</span><Check />
      </button>
      <div
        className="t" role="button" tabIndex={0}
        onClick={(e: ReactMouseEvent) => { if (dragging.current) return; if (e.shiftKey) onFlag(); else onOpen(); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      ><span>{title}</span></div>
    </li>
  );
}

export function TodayPane({ actions, loading, onOpen, onToggleDone, onReorder, onFlag, onClear, onTake }: {
  actions: ActionItem[]; loading: boolean;
  onOpen: (id: string) => void; onToggleDone: (id: string, done: boolean) => void;
  onReorder: (draggedId: string, targetId: string, placeBefore: boolean) => void;
  onFlag: (action: ActionItem) => void; onClear: () => void;
  onTake: (id: string) => void; // a queue row dropped here
}) {
  const [over, setOver] = useState(false); // a queue row is held over the pane
  const [mark, setMark] = useState<{ id: string; side: Side } | null>(null); // one of today's is held over another
  const [seen, setSeen] = useState(false); // the finished ones are unfolded
  const pane = useRef<HTMLElement>(null);
  const finId = useId();

  const left = actions.slice(0, SIX).filter((a) => !a.done);
  const finished = actions.filter((a) => a.done); // every one of them, since Clear takes them all
  const extra = Math.max(0, actions.length - SIX);
  const none = finished.length === 0;
  useEffect(() => { if (none) setSeen(false); }, [none]);

  // Worked from the keyboard, the key he pressed is gone: the next one takes the focus.
  const refocus = useRef(false);
  const toggle = (id: string, done: boolean, byKey: boolean) => { refocus.current = byKey; onToggleDone(id, done); };
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    pane.current?.querySelector<HTMLElement>(".today-key, .today-fold")?.focus();
  }, [actions]);

  return (
    <section
      ref={pane} className={over ? "pane cc-today is-over" : "pane cc-today"} aria-label="Today"
      onDragEnd={() => setMark(null)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("x-today")) return; // each item handles its own reorder
        // only a row of the board lands here
        if (!e.dataTransfer.types.some((t) => t.startsWith("x-list/"))) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.types.some((t) => t.startsWith("x-list/"))) return;
        e.preventDefault();
        const id = e.dataTransfer.getData("text/plain");
        if (id) onTake(id);
      }}
    >
      <header className="today-head">
        <h2>Today</h2>
        {!loading && left.length > 0 && <p className="today-left"><b>{left.length}</b> left</p>}
      </header>
      <div className="today-body">
        {loading ? (
          <ol aria-busy="true">{[0, 1, 2].map((i) => <li key={i} className="today-card" aria-hidden><span className="today-key" /><span className="today-wait" /></li>)}</ol>
        ) : left.length > 0 ? (
          <ol>
            {left.map((a, i) => (
              <Item
                key={a.id} action={a} n={i + 1} next={i === 0} over={mark?.id === a.id ? mark.side : null}
                onOver={(side) => setMark((m) => (side ? (m?.id === a.id && m.side === side ? m : { id: a.id, side }) : m?.id === a.id ? null : m))}
                onDone={(byKey) => toggle(a.id, true, byKey)} onOpen={() => onOpen(a.id)} onFlag={() => onFlag(a)} onReorder={onReorder}
              />
            ))}
          </ol>
        ) : actions.length > 0 ? (
          <p className="today-none">All done</p>
        ) : (
          <p className="today-none is-empty">Nothing yet. Drag a row here from the queue.</p>
        )}

        {!loading && (
          <div className="today-foot">
            {!none && (
              <button type="button" className="today-fold" aria-expanded={seen} aria-controls={seen ? finId : undefined} onClick={() => setSeen((s) => !s)}>
                {finished.length} done
              </button>
            )}
            {extra > 0 && <span title="Today shows the first six tagged in Notion. Clear what is done, or drag one to the queue, and the next comes in.">{extra} more tagged</span>}
          </div>
        )}
        {seen && !none && (
          <div className="today-fin" id={finId}>
            <ul>
              {finished.map((a) => (
                <li key={a.id}>
                  <button type="button" className="today-key" aria-label={`Put back \u201c${a.title}\u201d`} title="Put it back" onClick={(e) => toggle(a.id, false, e.detail === 0)}><Check /></button>
                  <div className="t" role="button" tabIndex={0} onClick={() => onOpen(a.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(a.id); } }}><span>{a.title}</span></div>
                </li>
              ))}
            </ul>
            <button type="button" className="today-clear" title="They leave the board and stay finished in Notion" onClick={() => { setSeen(false); onClear(); }}>Clear {finished.length === 1 ? "it" : "these"}</button>
          </div>
        )}
      </div>
    </section>
  );
}
