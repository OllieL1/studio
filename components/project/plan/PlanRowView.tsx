"use client";

/**
 * One line of the project plan, with the margins either side of it: the w/b
 * pointer on the left, and any supervisor meeting on the right.
 */
import type { Route } from "next";
import Link from "next/link";
import { CrossIcon } from "@/components/plan/PlanParts";
import { Tick } from "@/components/Tick";
import { clsx } from "@/lib/clsx";
import { fmtDate, fmtDateLong, parseLocalDate } from "@/lib/dates";
import { cssColour } from "@/lib/palette";
import {
  daysBetween, daysLate, epicColour, fmtSpan, weekOf, type EpicSummary, type Milestone, type PlanEntry, type PlanEpic, type PlanRow,
} from "@/lib/projectPlan";
import { dayCount } from "./PlanComposer";

export const rowId = (key: string) => `project-plan-${key}`;

type RowProps = {
  row: PlanRow;
  epics: PlanEpic[];
  today: string;
  isSelected: boolean;
  composer: { place: "above" | "below" | "instead"; node: React.ReactNode } | null;
  onSelect: () => void;
  onOpen: () => void;
  onRemove: () => void;
  onToggle: () => void;
};

export function PlanRowView(props: RowProps) {
  const { row, today, composer } = props;
  return (
    <div className="px-2 md:grid md:grid-cols-[84px_minmax(0,1fr)_136px] md:gap-x-2 md:px-0">
      <div className="flex items-start md:pt-[7px]">
        {row.startsWeek && <WeekPointer week={row.week} isCurrent={row.week === weekOf(today)} />}
      </div>
      <div className="min-w-0 md:px-2">
        {composer?.place === "above" && composer.node}
        {composer?.place === "instead" ? composer.node : <RowBody {...props} />}
        {composer?.place === "below" && composer.node}
      </div>
      <div className="flex flex-wrap items-start gap-1 md:flex-col md:pt-[7px]">
        {row.meetings.map((m) => (
          <Link
            key={m.id}
            href={`/project/meetings/${m.id}` as Route}
            title={m.title}
            className={clsx(POINTER, "pl-3 pr-2 bg-n-100 text-n-700 transition-colors duration-[120ms] hover:bg-rust-100 hover:text-rust-700")}
            style={{ clipPath: "polygon(7px 0, 100% 0, 100% 100%, 7px 100%, 0 50%)" }}
          >
            <span className="truncate">{m.title.replace(/ meeting$/i, "")}</span>
            <span className="font-num shrink-0">{fmtDate(parseLocalDate(m.date))}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

const POINTER = "inline-flex h-[22px] max-w-full items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold";

function WeekPointer({ week, isCurrent }: { week: string; isCurrent: boolean }) {
  return (
    <span
      className={clsx(POINTER, "pl-2 pr-3 md:w-full", isCurrent ? "bg-rust-100 text-rust-700" : "bg-n-100 text-n-600")}
      style={{ clipPath: "polygon(0 0, calc(100% - 7px) 0, 100% 50%, calc(100% - 7px) 100%, 0 100%)" }}
    >
      <span>w/b <span className="font-num">{fmtDate(parseLocalDate(week))}</span></span>
    </span>
  );
}

function RowBody({ row, epics, today, isSelected, onSelect, onOpen, onRemove, onToggle }: RowProps) {
  if (row.type === "milestone") return <MilestoneBand milestone={row.milestone} today={today} />;

  const isLate = row.type === "entry" && daysLate(row.entry, today) > 0;
  return (
    <div
      id={rowId(row.key)}
      role="option"
      aria-selected={isSelected}
      onClick={() => { onSelect(); if (row.type === "week") onOpen(); }}
      onDoubleClick={row.type === "week" ? undefined : onOpen}
      className={clsx(
        "group/row relative flex min-h-9 scroll-mb-36 scroll-mt-24 items-center gap-3 rounded-md px-2 py-1.5 transition-colors duration-[120ms]",
        isLate ? "bg-danger-soft" : isSelected ? "bg-rust-50" : "hover:bg-n-25",
        isSelected && (isLate ? "ring-2 ring-inset ring-danger" : "ring-1 ring-inset ring-rust-200"),
        row.type === "week" && "cursor-text",
      )}
    >
      {/* A quiet week is only a line to land on; it says so when you do. */}
      {row.type === "week" && (
        <p className={clsx("pl-[116px] text-[12.5px]", isSelected ? "text-rust-700" : "text-n-500 opacity-0 group-hover/row:opacity-100")}>
          Nothing starts this week{isSelected && " - press Enter to add something"}
        </p>
      )}
      {row.type === "epic" && <EpicLine epic={row.epic} />}
      {row.type === "entry" && (
        <EntryLine entry={row.entry} epic={epics.find((e) => e.id === row.entry.epicId) ?? null} today={today} onToggle={onToggle} />
      )}
      {row.type !== "week" && (
        <button
          onClick={(e) => { e.stopPropagation(); onRemove(); }}
          aria-label={`Remove ${row.type === "entry" ? row.entry.title : row.epic.title}`}
          title={row.type === "epic" ? "Remove the epic (its tasks stay)" : "Remove"}
          className={clsx(
            "shrink-0 rounded p-1 text-n-400 transition-opacity duration-[120ms] hover:bg-n-100 hover:text-n-700 focus-visible:opacity-100",
            isSelected ? "opacity-100" : "opacity-0 group-hover/row:opacity-100",
          )}
        >
          <CrossIcon />
        </button>
      )}
    </div>
  );
}

const DATES = "font-num w-[104px] shrink-0 whitespace-nowrap text-[12.5px]";

function EntryLine({ entry, epic, today, onToggle }: { entry: PlanEntry; epic: PlanEpic | null; today: string; onToggle: () => void }) {
  const late = daysLate(entry, today);
  return (
    <>
      <span className={clsx(DATES, late ? "font-semibold text-danger-ink" : entry.done ? "text-n-400" : "font-medium text-n-700")}>{fmtSpan(entry)}</span>
      {entry.taskId ? (
        <Tick size="sm" done={entry.done} onToggle={onToggle} label={entry.done ? `Mark ${entry.title} as not done` : `Mark ${entry.title} as done`} />
      ) : (
        <span title="Draft - not a task yet" className="h-[15px] w-[15px] shrink-0 rounded-[4px] border-[1.5px] border-dashed border-n-400" />
      )}
      <p data-done={entry.done} className={clsx("tick-text min-w-0 flex-1 break-words text-[13.5px] font-medium leading-5", late ? "text-danger-ink" : "text-n-900")}>
        <span className="tick-words">{entry.title}</span>
      </p>
      {late > 0 && <span className="shrink-0 text-[11.5px] font-semibold text-danger-ink">{dayCount(late)} late</span>}
      {epic && <EpicNumber epic={epic} />}
    </>
  );
}

function EpicNumber({ epic }: { epic: PlanEpic }) {
  return (
    <span
      title={epic.title}
      className="font-num shrink-0 rounded-full px-1.5 text-[11px] font-semibold leading-[18px] text-n-800"
      style={{ background: `color-mix(in oklab, ${cssColour(epicColour(epic.number))} 28%, var(--color-n-0))` }}
    >
      #{epic.number}
    </span>
  );
}

function EpicLine({ epic }: { epic: EpicSummary }) {
  return (
    <>
      <span className={clsx(DATES, "text-n-500")}>{epic.total ? fmtSpan(epic.span) : "Empty"}</span>
      <EpicNumber epic={epic} />
      <p className="font-display min-w-0 flex-1 break-words text-[17px] font-semibold leading-6 text-n-900">{epic.title}</p>
      {epic.total > 0 && <span className="font-num shrink-0 text-[12px] text-n-500">{epic.done}/{epic.total}</span>}
    </>
  );
}

function MilestoneBand({ milestone, today }: { milestone: Milestone; today: string }) {
  const days = daysBetween(today, milestone.date);
  return (
    <div className={clsx("my-2 flex flex-wrap items-baseline gap-x-3 rounded-md px-4 py-3", milestone.final ? "bg-n-900 text-n-0" : "bg-rust-500 text-white")}>
      <span className="font-display text-[19px] font-semibold leading-6">{milestone.label}</span>
      <span className="text-[13px]">{fmtDateLong(parseLocalDate(milestone.date))}</span>
      <span className="font-num ml-auto text-[13px] font-semibold">
        {days > 0 ? `${dayCount(days)} to go` : days === 0 ? "Today" : `${dayCount(-days)} ago`}
      </span>
    </div>
  );
}
