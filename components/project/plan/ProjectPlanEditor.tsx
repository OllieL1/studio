"use client";

/**
 * The project's Plan tab: one continuous, keyboard-driven list to the
 * deadline. Works like the weekly schedule (components/plan/PlanEditor.tsx)
 * with dates for times. The layout rules are in lib/projectPlan.ts.
 */
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { toggleTask } from "@/app/actions";
import {
  createTasks, removeEntry, removeEpic, restoreEntry, restoreEpic, saveEntries, saveEntry, saveEpic, type PlanResult,
} from "@/app/projectPlanActions";
import { PlanUndoToast } from "@/components/plan/PlanParts";
import { clsx } from "@/lib/clsx";
import { isTypingTarget } from "@/lib/livio/keys";
import {
  buildRows, entryKey, epicKey, shiftDay, stops, summariseEpic, todayKey, weekJump,
  type Anchor, type PlanEntry, type PlanEpic, type PlanRow, type Span,
} from "@/lib/projectPlan";
import type { ProjectPlan } from "@/lib/projectPlanData";
import { CreateTasksBar } from "./CreateTasksBar";
import { PlanComposer, type PlanComposerInitial, type PlanComposerResult } from "./PlanComposer";
import { PlanGantt } from "./PlanGantt";
import { PlanRowView, rowId } from "./PlanRowView";
import { PlanSidebar } from "./PlanSidebar";

type Board = { entries: PlanEntry[]; epics: PlanEpic[] };

type Change =
  | { type: "put"; entries: PlanEntry[] }
  | { type: "remove"; id: string }
  | { type: "putEpic"; epic: PlanEpic; entryIds?: string[] }
  | { type: "removeEpic"; id: string };

function applyChange(board: Board, change: Change): Board {
  switch (change.type) {
    case "put": {
      const ids = new Set(change.entries.map((e) => e.id));
      return { ...board, entries: [...board.entries.filter((e) => !ids.has(e.id)), ...change.entries] };
    }
    case "remove":
      return { ...board, entries: board.entries.filter((e) => e.id !== change.id) };
    case "putEpic": {
      const inside = new Set(change.entryIds);
      return {
        epics: [...board.epics.filter((e) => e.id !== change.epic.id), change.epic].sort((a, b) => a.number - b.number),
        entries: board.entries.map((e) => (inside.has(e.id) ? { ...e, epicId: change.epic.id } : e)),
      };
    }
    case "removeEpic":
      return {
        epics: board.epics.filter((e) => e.id !== change.id),
        entries: board.entries.map((e) => (e.epicId === change.id ? { ...e, epicId: null } : e)),
      };
  }
}

type Draft = {
  /** The row it was opened from, and which side of it. */
  key: string;
  place: "above" | "below" | "instead";
  anchor: Anchor;
  epicId: string | null;
  editing: { id: string; initial: PlanComposerInitial } | null;
};

type Undo = { type: "entry"; entry: PlanEntry } | { type: "epic"; epic: PlanEpic; entryIds: string[] };

const NO_MOVES: ReadonlyMap<string, Span> = new Map();
/** How long after the last Shift+arrow the new dates are saved. */
const MOVE_PAUSE_MS = 500;

export function ProjectPlanEditor({ plan }: { plan: ProjectPlan }) {
  const { meetings, today } = plan;
  const [, startTransition] = useTransition();
  const [board, apply] = useOptimistic<Board, Change>({ entries: plan.entries, epics: plan.epics }, applyChange);

  // Dates being shifted, shown at once and saved together after a pause.
  const [moves, setMoves] = useState(NO_MOVES);
  const entries = useMemo(
    () => (moves.size ? board.entries.map((e) => ({ ...e, ...moves.get(e.id) })) : board.entries),
    [board.entries, moves],
  );
  const { epics } = board;

  const [cursor, setCursor] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showGantt, setShowGantt] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [isCreating, startCreating] = useTransition();
  const [mod, setMod] = useState("⌘");
  useEffect(() => { if (!/Mac|iPhone|iPad/.test(navigator.userAgent)) setMod("Ctrl+"); }, []);

  const { rows, folded } = useMemo(
    () => buildRows({ entries, epics, meetings, today, showDone, keep }),
    [entries, epics, meetings, today, showDone, keep],
  );
  const keys = useMemo(() => stops(rows).map((r) => r.key), [rows]);
  const current = cursor && keys.includes(cursor) ? cursor : null;
  const currentRow = rows.find((r) => r.key === current) ?? null;

  // Start on today's work, once.
  useEffect(() => {
    setCursor(todayKey(rows, today));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Follow the selected row, including when shifting it moves it down the list.
  const currentIndex = rows.findIndex((r) => r.key === current);
  useEffect(() => {
    if (current) document.getElementById(rowId(current))?.scrollIntoView({ block: "nearest" });
  }, [current, currentIndex]);

  // If what the composer was opened from has gone, close it, so it can't
  // linger unseen and swallow the keys.
  const liveDraft = draft && rows.some((r) => r.key === draft.key) ? draft : null;
  useEffect(() => { if (draft && !liveDraft) setDraft(null); }, [draft, liveDraft]);

  useEffect(() => {
    try { setShowGantt(localStorage.getItem("project-plan:gantt") === "1"); } catch { /* private window: just starts closed */ }
  }, []);
  const toggleGantt = () => {
    const next = !showGantt;
    setShowGantt(next);
    try { localStorage.setItem("project-plan:gantt", next ? "1" : "0"); } catch { /* not remembered, still toggled */ }
  };

  /* ── Saving ──────────────────────────────────────────────────────────── */

  const run = useCallback((change: Change, action: () => Promise<PlanResult | void>) => {
    setProblem(null);
    setMessage(null);
    startTransition(async () => {
      apply(change);
      try {
        const result = await action();
        if (result && !result.ok) setProblem(result.error);
        else if (result?.warning) setProblem(result.warning);
      } catch {
        setProblem("That didn't save. Check Studio is still running, then try again.");
      }
    });
  }, [apply]);

  const flushMoves = useCallback(() => {
    if (moves.size === 0) return;
    const moved = entries.filter((e) => moves.has(e.id));
    setMoves(NO_MOVES);
    run({ type: "put", entries: moved }, () => saveEntries(moved));
  }, [moves, entries, run]);

  useEffect(() => {
    if (moves.size === 0) return;
    const timer = setTimeout(flushMoves, MOVE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [moves, flushMoves]);

  // Leaving the tab mid-shift still saves it.
  const unsaved = useRef<PlanEntry[]>([]);
  unsaved.current = moves.size ? entries.filter((e) => moves.has(e.id)) : [];
  useEffect(() => () => { if (unsaved.current.length) void saveEntries(unsaved.current); }, []);

  /* ── Actions ─────────────────────────────────────────────────────────── */

  const nextNumber = Math.max(0, ...epics.map((e) => e.number)) + 1;

  const openComposer = (row: PlanRow, direction: "above" | "below") => {
    const open = (anchor: Anchor, place: Draft["place"] = direction, epicId: string | null = null) =>
      setDraft({ key: row.key, place, anchor, epicId, editing: null });
    // Following on from late work means starting today, not in the past.
    const beside = (span: Span): Anchor =>
      direction === "below" && span.end < today ? { day: today } : { span, direction };

    if (row.type === "week") open({ day: row.date < today ? today : row.date }, "instead");
    else if (row.type === "entry") open(beside(row.entry));
    else if (row.type === "epic") {
      const { span, total, id } = row.epic;
      open(total ? beside(span) : { day: span.start }, direction, direction === "below" ? id : null);
    }
  };

  const editRow = (row: PlanRow) => {
    if (row.type === "entry") {
      const { id, title, start, end, epicId } = row.entry;
      setDraft({ key: row.key, place: "instead", anchor: { day: start }, epicId, editing: { id, initial: { kind: "task", title, span: { start, end } } } });
    } else if (row.type === "epic") {
      const { id, title, start } = row.epic;
      setDraft({ key: row.key, place: "instead", anchor: { day: start }, epicId: null, editing: { id, initial: { kind: "epic", title, span: { start, end: start } } } });
    }
  };

  const save = (from: Draft, result: PlanComposerResult) => {
    flushMoves();
    setDraft(null);
    setUndo(null);
    const id = from.editing?.id ?? crypto.randomUUID();
    if (result.kind === "epic") {
      const existing = epics.find((e) => e.id === id);
      const epic: PlanEpic = { id, number: existing?.number ?? nextNumber, title: result.title, start: result.start };
      setCursor(epicKey(id));
      run({ type: "putEpic", epic }, () => saveEpic(epic));
      return;
    }
    const existing = entries.find((e) => e.id === id);
    const entry: PlanEntry = {
      id, title: result.title, start: result.start, end: result.end, epicId: result.epicId,
      taskId: existing?.taskId ?? null, done: existing?.done ?? false,
    };
    setCursor(entryKey(id));
    run({ type: "put", entries: [entry] }, () => saveEntry(entry));
  };

  const remove = (row: PlanRow) => {
    if (row.type !== "entry" && row.type !== "epic") return;
    flushMoves();
    const at = keys.indexOf(row.key);
    setCursor(keys[at + 1] ?? keys[at - 1] ?? null);
    if (row.type === "entry") {
      setUndo({ type: "entry", entry: row.entry });
      run({ type: "remove", id: row.entry.id }, () => removeEntry(row.entry.id));
    } else {
      const { id, number, title, start } = row.epic;
      setUndo({ type: "epic", epic: { id, number, title, start }, entryIds: entries.filter((e) => e.epicId === id).map((e) => e.id) });
      run({ type: "removeEpic", id }, () => removeEpic(id));
    }
  };

  const runUndo = () => {
    if (!undo) return;
    setUndo(null);
    if (undo.type === "entry") {
      setCursor(entryKey(undo.entry.id));
      run({ type: "put", entries: [undo.entry] }, () => restoreEntry(undo.entry));
    } else {
      setCursor(epicKey(undo.epic.id));
      run({ type: "putEpic", epic: undo.epic, entryIds: undo.entryIds }, () => restoreEpic(undo.epic, undo.entryIds));
    }
  };
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(timer);
  }, [undo]);

  const toggleDone = (entry: PlanEntry) => {
    const { taskId } = entry;
    if (!taskId) {
      setProblem("That's still a draft. Create its task first, then tick it off.");
      return;
    }
    flushMoves();
    // Ticked from a past week: stays in view rather than folding away mid-tick.
    setKeep((ids) => new Set(ids).add(entry.id));
    run({ type: "put", entries: [{ ...entry, done: !entry.done }] }, () => toggleTask(taskId));
  };

  const shift = (row: PlanRow, days: -1 | 1) => {
    if (row.type === "epic" && row.epic.total === 0) {
      const { id, number, title, start } = row.epic;
      const epic = { id, number, title, start: shiftDay(start, days) };
      run({ type: "putEpic", epic }, () => saveEpic(epic));
      return;
    }
    const moving = row.type === "entry" ? [row.entry]
      : row.type === "epic" ? entries.filter((e) => e.epicId === row.epic.id && !e.done)
        : [];
    if (moving.length === 0) return;
    setMoves((pending) => {
      const next = new Map(pending);
      for (const entry of moving) {
        const { start, end } = pending.get(entry.id) ?? entry;
        next.set(entry.id, { start: shiftDay(start, days), end: shiftDay(end, days) });
      }
      return next;
    });
  };

  const drafts = entries.filter((e) => !e.taskId).length;
  const create = () => {
    if (drafts === 0 || isCreating) return;
    flushMoves();
    setProblem(null);
    setMessage(null);
    startCreating(async () => {
      try {
        const result = await createTasks();
        if (result.ok) setMessage(`${result.created} task${result.created === 1 ? "" : "s"} created.`);
        else setProblem(result.error);
      } catch {
        setProblem("The tasks weren't created. Nothing was changed, so it's safe to try again.");
      }
    });
  };

  /* ── Keyboard ────────────────────────────────────────────────────────── */

  // Read at keypress time, so the listener is bound once.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (isTypingTarget(e.target)) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && undo) {
      e.preventDefault();
      return runUndo();
    }
    if (liveDraft || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("[role=dialog]")) return;
    // A button or link reached with Tab keeps its own Enter and Space.
    const focused = document.activeElement;
    if ((e.key === "Enter" || e.key === " ") && focused?.matches("a:focus-visible, button:focus-visible, summary:focus-visible")) return;

    const at = current ? keys.indexOf(current) : -1;
    const go = (key: string | null | undefined) => { if (key) setCursor(key); };
    const handled = () => e.preventDefault();

    switch (e.key) {
      case "ArrowDown": case "j": handled(); return go(keys[Math.min(keys.length - 1, at + 1)]);
      case "ArrowUp": case "k": handled(); return go(keys[Math.max(0, at - 1)]);
      case "ArrowLeft": case "ArrowRight": {
        handled();
        const direction = e.key === "ArrowRight" ? 1 : -1;
        if (!e.shiftKey) return go(weekJump(rows, current, direction));
        return currentRow ? shift(currentRow, direction) : undefined;
      }
      case "Home": handled(); return go(keys[0]);
      case "End": handled(); return go(keys[keys.length - 1]);
      case "t": case "T": case "n": case "N": handled(); return go(todayKey(rows, today));
      case "p": case "P": handled(); return toggleGantt();
      case "g": case "G": handled(); return create();
    }
    if (!currentRow) return;
    switch (e.key) {
      case "Enter": handled(); return openComposer(currentRow, e.shiftKey ? "above" : "below");
      case "e": case "E": case "F2": handled(); return editRow(currentRow);
      case "Backspace": case "Delete": handled(); return remove(currentRow);
      case " ":
        handled();
        if (currentRow.type === "entry") toggleDone(currentRow.entry);
    }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /* ── Render ──────────────────────────────────────────────────────────── */

  const composer = liveDraft && (
    <PlanComposer
      key={`${liveDraft.key}-${liveDraft.place}-${liveDraft.editing?.id ?? "new"}`}
      epics={epics}
      nextNumber={nextNumber}
      anchor={liveDraft.anchor}
      initial={liveDraft.editing?.initial}
      initialEpicId={liveDraft.epicId}
      onSave={(result) => save(liveDraft, result)}
      onCancel={() => setDraft(null)}
    />
  );

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_232px]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={toggleGantt}
            aria-expanded={showGantt}
            className={clsx(
              "h-9 rounded-[10px] border border-n-200 px-3 text-[13px] font-semibold transition-colors duration-[120ms]",
              showGantt ? "bg-n-100 text-n-800" : "bg-n-0 text-n-700 hover:bg-n-50",
            )}
          >
            {showGantt ? "Hide Gantt" : "Gantt"}
          </button>
          {(folded > 0 || showDone) && (
            <button onClick={() => setShowDone((v) => !v)} className="text-[12.5px] font-medium text-n-500 hover:text-n-800">
              {showDone ? "Hide done earlier" : `${folded} done earlier`}
            </button>
          )}
          {problem && <p role="alert" className="text-[12.5px] font-medium text-danger-ink">{problem}</p>}
        </div>

        {showGantt && (
          <div className="card animate-fade-in overflow-hidden">
            <PlanGantt entries={entries} epics={epics} meetings={meetings} today={today} />
          </div>
        )}

        <div className="relative">
          {/* One sheet behind every row, so the weeks run on without a break. */}
          <div aria-hidden className="card absolute inset-y-0 left-0 right-0 md:left-[92px] md:right-[144px]" />
          <div role="listbox" aria-label="Project plan" aria-activedescendant={current ? rowId(current) : undefined} className="relative py-2">
            {rows.map((row) => (
              <PlanRowView
                key={row.key}
                row={row}
                epics={epics}
                today={today}
                isSelected={row.key === current}
                composer={liveDraft?.key === row.key ? { place: liveDraft.place, node: composer } : null}
                onSelect={() => setCursor(row.key)}
                onOpen={() => (row.type === "week" ? openComposer(row, "below") : editRow(row))}
                onRemove={() => remove(row)}
                onToggle={() => { if (row.type === "entry") toggleDone(row.entry); }}
              />
            ))}
          </div>
        </div>

        <CreateTasksBar drafts={drafts} total={entries.length} isCreating={isCreating} message={message} onCreate={create} />
      </div>

      <PlanSidebar
        epics={epics.map((e) => summariseEpic(e, entries, today))}
        today={today}
        mod={mod}
        onJump={(id) => setCursor(epicKey(id))}
      />

      {undo && (
        <PlanUndoToast verb="Removed" label={undo.type === "entry" ? undo.entry.title : `#${undo.epic.number} ${undo.epic.title}`} mod={mod} onUndo={runUndo} />
      )}
    </div>
  );
}
