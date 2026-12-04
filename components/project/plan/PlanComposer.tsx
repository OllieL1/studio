"use client";

/**
 * The project plan's one-line entry box: "#1 Diff parser 11/12 - 14/12", or
 * "epic Core engine". How the line was read shows live, and the dates and epic
 * can be set by hand (Tab). Enter saves from anywhere in it, Esc backs out.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Key } from "@/components/plan/Composer";
import {
  fmtShort, fmtSpan, milestonesCrossed, parseLine, readDate, resolveSpan, spanDays,
  type Anchor, type ParsedLine, type PlanEpic, type Span,
} from "@/lib/projectPlan";

export type PlanComposerResult =
  | ({ kind: "task"; title: string; epicId: string | null } & Span)
  | { kind: "epic"; title: string; start: string };

export type PlanComposerInitial = { kind: "task" | "epic"; title: string; span: Span };

const sameDates = (a: ParsedLine, b: ParsedLine) => a.start === b.start && a.end === b.end && a.days === b.days;

export function PlanComposer({ epics, nextNumber, anchor, initial, initialEpicId, onSave, onCancel }: {
  epics: PlanEpic[];
  nextNumber: number;
  anchor: Anchor;
  /** Editing what's already there. */
  initial?: PlanComposerInitial;
  initialEpicId: string | null;
  onSave: (result: PlanComposerResult) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial?.title ?? "");
  // Set by hand, these win until the line says something new.
  const [manualSpan, setManualSpan] = useState<Span | null>(null);
  const [manualEpic, setManualEpic] = useState<{ id: string | null } | null>(null);

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest" }); }, []);

  const parsed = useMemo(() => parseLine(text, epics), [text, epics]);
  const isEpic = initial ? initial.kind === "epic" : parsed.kind === "epic";
  const saysDates = parsed.start !== null || parsed.days !== null;
  const span = manualSpan
    ?? (initial ? (saysDates ? resolveSpan(parsed, { day: initial.span.start }) : initial.span) : resolveSpan(parsed, anchor));
  const epicId = manualEpic ? manualEpic.id : parsed.epicId ?? initialEpicId;
  const title = initial?.kind === "epic" ? text.trim() : parsed.title;
  const isBackwards = span.end < span.start;
  const crossed = isEpic ? [] : milestonesCrossed(span);

  const change = (next: string) => {
    const read = parseLine(next, epics);
    if (!sameDates(read, parsed)) setManualSpan(null);
    if (read.epicId !== parsed.epicId) setManualEpic(null);
    setText(next);
  };

  const save = () => {
    if (!title || (!isEpic && isBackwards)) return;
    onSave(isEpic ? { kind: "epic", title, start: span.start } : { kind: "task", title, epicId, ...span });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); save(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };

  return (
    <div
      ref={box}
      onKeyDown={onKeyDown}
      className="animate-scale-in relative my-1 scroll-mb-36 scroll-mt-24 rounded-[10px] border border-rust-300 bg-n-0 shadow-[var(--shadow-pop)]"
    >
      <div className="flex items-center gap-3 px-3 pt-2.5">
        <span className="font-num w-[104px] shrink-0 whitespace-nowrap text-[12.5px] font-semibold text-rust-600">
          {isEpic ? (initial ? "Epic" : `Epic #${nextNumber}`) : fmtSpan(span)}
        </span>
        <input
          autoFocus
          value={text}
          onChange={(e) => change(e.target.value)}
          placeholder={isEpic ? "Name this epic" : "What and when - e.g. “#1 Diff parser 11/12 - 14/12”"}
          aria-label="Entry"
          className="h-8 min-w-0 flex-1 bg-transparent text-[14px] font-medium text-n-900 outline-none placeholder:font-normal placeholder:text-n-400"
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 pb-2.5 pt-1 sm:pl-[131px]">
        {!isEpic && <span className="font-num text-[11px] text-n-500">{isBackwards ? "" : dayCount(spanDays(span))}</span>}
        {!isEpic && isBackwards && <Warning>Ends before it starts</Warning>}
        {!isEpic && parsed.unknownEpic !== null && <Warning>No epic #{parsed.unknownEpic} yet</Warning>}
        {!isBackwards && crossed.map((m) => <Warning key={m.date}>Runs past {m.label.toLowerCase()} ({fmtShort(m.date)})</Warning>)}

        <span className="ml-auto flex items-center gap-1.5">
          {!isEpic && (
            <>
              <DateField label="Start" value={span.start} onChange={(start) => setManualSpan({ start, end: span.end < start ? start : span.end })} />
              <span className="text-n-300">-</span>
              <DateField label="End" value={span.end} onChange={(end) => setManualSpan({ start: span.start, end })} />
              {epics.length > 0 && (
                <select
                  value={epicId ?? ""}
                  onChange={(e) => setManualEpic({ id: e.target.value || null })}
                  aria-label="Epic"
                  className="h-7 max-w-[110px] rounded-sm border border-n-200 bg-n-0 px-1.5 text-[11.5px] text-n-700 outline-none focus:border-rust-400"
                >
                  <option value="">No epic</option>
                  {epics.map((e) => <option key={e.id} value={e.id}>#{e.number} {e.title}</option>)}
                </select>
              )}
            </>
          )}
          <span className="hidden whitespace-nowrap pl-1 text-[10.5px] text-n-400 sm:inline">
            <Key>↵</Key> save · <Key>esc</Key>
          </span>
        </span>
      </div>
    </div>
  );
}

export const dayCount = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function Warning({ children }: { children: React.ReactNode }) {
  return <span className="text-[11px] font-medium text-warn-ink">{children}</span>;
}

/** A dd/mm box. Typed, like the schedule's time boxes; it waits until the date makes sense. */
function DateField({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      value={text ?? fmtShort(value)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setText(e.target.value);
        const date = readDate(e.target.value);
        if (date) onChange(date);
      }}
      onBlur={() => setText(null)}
      aria-label={label}
      className="font-num h-7 w-[54px] rounded-sm border border-n-200 bg-n-0 px-1.5 text-center text-[11.5px] text-n-700 outline-none focus:border-rust-400"
    />
  );
}
