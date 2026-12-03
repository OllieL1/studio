"use client";

/**
 * The whole project plan as a chart. Every entry has its own row, so bars
 * never overlap, and its full title stays put on the left while the dates
 * scroll. Read-only: changes are made in the list.
 */
import type { Route } from "next";
import Link from "next/link";
import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { fmtDate, parseLocalDate } from "@/lib/dates";
import { clsx } from "@/lib/clsx";
import { cssColour } from "@/lib/palette";
import {
  daysBetween, daysLate, epicColour, fmtSpan, ganttGroups, ganttRange, MILESTONES, shiftDay, spanDays,
  type PlanEntry, type PlanEpic, type PlanMeeting,
} from "@/lib/projectPlan";

const DAY = 20;
const TITLES = "w-[180px] sm:w-[280px]";
const LEFT = "left-[180px] sm:left-[280px]";

export function PlanGantt({ entries, epics, meetings, today }: {
  entries: PlanEntry[];
  epics: PlanEpic[];
  meetings: PlanMeeting[];
  today: string;
}) {
  const range = useMemo(() => ganttRange(entries, today), [entries, today]);
  const groups = useMemo(() => ganttGroups(entries, epics, today), [entries, epics, today]);
  const x = (iso: string) => daysBetween(range.from, iso) * DAY;
  const weeks = Array.from({ length: range.days / 7 }, (_, i) => shiftDay(range.from, i * 7));
  const width = range.days * DAY;

  // Open at today, with last week still in view. Only when the range moves.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, (daysBetween(range.from, today) - 7) * DAY);
  }, [range.from, today]);

  if (entries.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-[13px] text-n-500">
        Nothing planned yet. <Link href={"/project?tab=plan" as Route} className="font-semibold text-rust-600 hover:text-rust-700">Start the plan</Link>
      </p>
    );
  }

  return (
    <div ref={scroller} tabIndex={0} role="region" aria-label="Project Gantt chart" className="relative max-h-[62vh] overflow-auto overscroll-x-contain outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rust-300">
      <div className="relative flex w-max min-w-full flex-col">
        {/* Dates, then meetings and deadlines */}
        <div className="sticky top-0 z-30 flex border-b border-n-200 bg-n-0">
          <div className={clsx("sticky left-0 z-10 shrink-0 border-r border-n-200 bg-n-0", TITLES)} />
          <div className="relative h-[50px] shrink-0" style={{ width }}>
            {weeks.map((week) => (
              <span key={week} className="font-num absolute top-1.5 pl-1 text-[10.5px] text-n-500" style={{ left: x(week) }}>{fmtDate(parseLocalDate(week))}</span>
            ))}
            {meetings.filter((m) => m.date >= range.from).map((m) => (
              <Link
                key={m.id}
                href={`/project/meetings/${m.id}` as Route}
                title={`${m.title}, ${fmtDate(parseLocalDate(m.date))}`}
                aria-label={`${m.title}, ${fmtDate(parseLocalDate(m.date))}`}
                className="absolute bottom-1 flex h-5 w-5 items-center justify-center"
                style={{ left: x(m.date) + DAY / 2 - 10 }}
              >
                <span className="h-[9px] w-[9px] rotate-45 rounded-[2px] bg-n-500 transition-transform duration-[120ms] hover:scale-125" />
              </Link>
            ))}
            {MILESTONES.map((m) => (
              <span
                key={m.date}
                className={clsx("absolute bottom-1 whitespace-nowrap rounded-[4px] px-1.5 text-[10px] font-semibold leading-[18px]", m.final ? "bg-n-900 text-n-0" : "bg-rust-500 text-white")}
                style={{ left: x(m.date) + DAY, transform: "translateX(-100%)" }}
              >
                {m.label}
              </span>
            ))}
          </div>
        </div>

        {/* Week, today and deadline lines, behind the bars */}
        <div aria-hidden className={clsx("pointer-events-none absolute bottom-0 top-[50px]", LEFT)} style={{ width }}>
          {weeks.map((week) => <span key={week} className="absolute inset-y-0 border-l border-n-100" style={{ left: x(week) }} />)}
          <span className="absolute inset-y-0 bg-rust-100" style={{ left: x(today), width: DAY }} />
          {MILESTONES.map((m) => <span key={m.date} className={clsx("absolute inset-y-0 w-[2px]", m.final ? "bg-n-900" : "bg-rust-500")} style={{ left: x(m.date) + DAY - 2 }} />)}
        </div>

        {groups.map(({ epic, entries: own }) => {
          const colour = epic ? cssColour(epicColour(epic.number)) : "var(--color-n-500)";
          return (
            <Fragment key={epic?.id ?? "none"}>
              {(epic || groups.length > 1) && (
                <div className="flex">
                  <div className={clsx("sticky left-0 z-20 shrink-0 border-r border-n-200 bg-n-50 px-3 py-1.5", TITLES)}>
                    <p className="text-[12px] font-semibold leading-4 text-n-900">
                      {epic ? <><span className="font-num text-n-600">#{epic.number}</span> {epic.title}</> : "No epic"}
                    </p>
                  </div>
                  <div className="relative shrink-0" style={{ width }}>
                    {epic && <span className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full" style={{ left: x(epic.span.start), width: spanDays(epic.span) * DAY, background: colour }} />}
                  </div>
                </div>
              )}
              {own.map((entry) => <GanttRow key={entry.id} entry={entry} colour={colour} left={x(entry.start)} width={width} today={today} />)}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function GanttRow({ entry, colour, left, width, today }: { entry: PlanEntry; colour: string; left: number; width: number; today: string }) {
  const late = daysLate(entry, today) > 0;
  const tone = late ? "var(--color-danger)" : colour;
  const title = clsx("text-[12.5px] leading-[17px]", entry.done ? "text-n-400 line-through" : late ? "font-medium text-danger-ink" : "text-n-800");
  return (
    <div className="flex">
      <div className={clsx("sticky left-0 z-20 shrink-0 border-r border-n-200 bg-n-0 px-3 py-1.5", TITLES)}>
        {entry.taskId
          ? <Link href={`/tasks/${entry.taskId}` as Route} className={clsx(title, "block break-words hover:underline")}>{entry.title}</Link>
          : <p className={clsx(title, "break-words")}>{entry.title}</p>}
      </div>
      <div className="relative shrink-0" style={{ width }}>
        <span
          title={`${entry.title}, ${fmtSpan(entry)}${late ? ", late" : entry.done ? ", done" : ""}`}
          className={clsx("absolute top-1/2 h-[16px] -translate-y-1/2 rounded-[4px] border-[1.5px]", !entry.taskId && "border-dashed", entry.done && "opacity-45")}
          style={{
            left: left + 1,
            width: spanDays(entry) * DAY - 2,
            borderColor: tone,
            background: entry.taskId ? tone : `color-mix(in oklab, ${tone} 16%, var(--color-n-0))`,
          }}
        />
      </div>
    </div>
  );
}
