/**
 * The project plan (/project, Plan tab): reading a typed line, laying the
 * entries out week by week, and the rows of the Gantt. Pure, so it can be
 * tested and shared with the browser. The database side is
 * lib/projectPlanData.ts.
 *
 *   "Diff parser 11/12 - 14/12"     → a task over four days
 *   "#1 Diff parser 11-14/12"       → the same, in epic #1
 *   "Write up 3d"                   → three days, straight after the entry above
 *   "epic Core engine"              → a new epic
 *
 * Dates are YYYY-MM-DD strings throughout: whole days, which compare and sort
 * as they are and can't shift between the server and the browser.
 */
import { addDays, daysUntil, parseLocalDate, startOfWeek, toISODate } from "./dates";
import { IMPLEMENTATION_DEADLINE, PROJECT_DEADLINE, PROJECT_TIMELINE_START } from "./project";
import type { TaskEdit } from "./taskEdit";

export type PlanEntry = {
  id: string;
  title: string;
  start: string;
  end: string;
  epicId: string | null;
  /** Null while it's a draft. */
  taskId: string | null;
  done: boolean;
};

export type PlanEpic = { id: string; number: number; title: string; start: string };
export type PlanMeeting = { id: string; title: string; date: string };
export type Span = { start: string; end: string };

export type Milestone = { label: string; date: string; final: boolean };
export const MILESTONES: Milestone[] = [
  { label: "Implementation done", date: toISODate(IMPLEMENTATION_DEADLINE), final: false },
  { label: "Project due", date: toISODate(PROJECT_DEADLINE), final: true },
];

/* ── Days ────────────────────────────────────────────────────────────────── */

export const shiftDay = (iso: string, days: number) => toISODate(addDays(parseLocalDate(iso), days));
export const weekOf = (iso: string) => toISODate(startOfWeek(parseLocalDate(iso)));
/** Whole days from one date to another: 0 for the same day. */
export const daysBetween = (from: string, to: string) => daysUntil(parseLocalDate(to), parseLocalDate(from));
export const spanDays = (s: Span) => daysBetween(s.start, s.end) + 1;

/** "11/12" */
export function fmtShort(iso: string) {
  const [, month, day] = iso.split("-");
  return `${day}/${month}`;
}

export function fmtSpan(s: Span) {
  return s.start === s.end ? fmtShort(s.start) : `${fmtShort(s.start)} - ${fmtShort(s.end)}`;
}

/** How many days past its finish date something unticked is. */
export function daysLate(entry: Pick<PlanEntry, "end" | "done">, today: string) {
  return entry.done ? 0 : Math.max(0, daysBetween(entry.end, today));
}

/**
 * A typed day and month. With no year it's the one the project runs through,
 * so "11/11" is last November and "11/02" is next February.
 */
function projectDate(day: string, month: string, year?: string): string | null {
  const firstYear = PROJECT_TIMELINE_START.getFullYear();
  const make = (y: number) => {
    const d = new Date(y, Number(month) - 1, Number(day));
    return d.getMonth() === Number(month) - 1 && d.getDate() === Number(day) ? d : null;
  };
  if (year) {
    const exact = make(Number(year.length === 2 ? `20${year}` : year));
    return exact && toISODate(exact);
  }
  const first = make(firstYear);
  const date = first && first >= PROJECT_TIMELINE_START ? first : make(firstYear + 1);
  return date && toISODate(date);
}

/** A date typed on its own, for the start and end boxes. */
export function readDate(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/);
  return m ? projectDate(m[1], m[2], m[3]) : null;
}

/* ── Typing ──────────────────────────────────────────────────────────────── */

export type ParsedLine = {
  kind: "task" | "epic";
  title: string;
  start: string | null;
  end: string | null;
  /** "3d", "2w" - a length, with or without a start. */
  days: number | null;
  epicId: string | null;
  /** A "#7" that isn't an epic. It stays in the title. */
  unknownEpic: number | null;
  /** The typed range ends before it starts. */
  backwards: boolean;
};

const DATE = String.raw`(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?`;
const TO = String.raw`\s*(?:-|–|—|to)\s*`;

export function parseLine(raw: string, epics: Pick<PlanEpic, "id" | "number">[]): ParsedLine {
  let text = ` ${raw} `;
  const out: ParsedLine = {
    kind: "task", title: "", start: null, end: null, days: null, epicId: null, unknownEpic: null, backwards: false,
  };
  /** Take the match out of the line, unless `read` says it isn't one after all. */
  const take = (pattern: string, read: (m: RegExpMatchArray) => boolean) => {
    const m = text.match(new RegExp(pattern, "i"));
    if (!m || !read(m)) return false;
    text = `${text.slice(0, m.index)} ${text.slice(m.index! + m[0].length)}`;
    return true;
  };
  const range = (start: string | null, end: string | null) => {
    if (!start || !end) return false;
    out.start = start;
    out.end = end;
    out.backwards = end < start;
    return true;
  };

  take(String.raw`^\s*epic(?=\s+\S)`, () => { out.kind = "epic"; return true; });

  const hasRange =
    take(String.raw`\s${DATE}${TO}${DATE}(?=\s)`, (m) => range(projectDate(m[1], m[2], m[3]), projectDate(m[4], m[5], m[6]))) ||
    take(String.raw`\s(\d{1,2})${TO}${DATE}(?=\s)`, (m) => range(projectDate(m[1], m[3], m[4]), projectDate(m[2], m[3], m[4])));
  if (!hasRange) {
    take(String.raw`\s${DATE}(?=\s)`, (m) => { out.start = projectDate(m[1], m[2], m[3]); return out.start !== null; });
    take(String.raw`\s(\d{1,2})(?:(d|w)|\s(days?|weeks?))(?=\s)`, (m) => {
      const days = Number(m[1]) * (/^w/i.test(m[2] ?? m[3]) ? 7 : 1);
      if (days === 0) return false;
      out.days = days;
      return true;
    });
  }

  if (out.kind === "task") {
    take(String.raw`\s#(\d{1,3})(?=\s)`, (m) => {
      const epic = epics.find((e) => e.number === Number(m[1]));
      if (epic) out.epicId = epic.id;
      else out.unknownEpic = Number(m[1]);
      return !!epic;
    });
  }

  const title = text.replace(/\s+/g, " ").trim();
  out.title = title ? title[0].toUpperCase() + title.slice(1) : "";
  return out;
}

/** Where a new entry was opened from: an entry to sit beside, or just a day. */
export type Anchor = { span: Span; direction: "below" | "above" } | { day: string };

/**
 * The dates a line means. Typed dates win; otherwise it follows straight on
 * from the entry above, or runs up to the one below.
 */
export function resolveSpan(parsed: Pick<ParsedLine, "start" | "end" | "days">, anchor: Anchor): Span {
  const extra = (parsed.days ?? 1) - 1;
  if (parsed.start) return { start: parsed.start, end: parsed.end ?? shiftDay(parsed.start, extra) };
  if ("day" in anchor) return { start: anchor.day, end: shiftDay(anchor.day, extra) };
  if (anchor.direction === "below") {
    const start = shiftDay(anchor.span.end, 1);
    return { start, end: shiftDay(start, extra) };
  }
  const end = shiftDay(anchor.span.start, -1);
  return { start: shiftDay(end, -extra), end };
}

/** Milestones an entry starts before and finishes after. */
export function milestonesCrossed(span: Span) {
  return MILESTONES.filter((m) => span.start <= m.date && span.end > m.date);
}

/* ── The list ────────────────────────────────────────────────────────────── */

export type EpicSummary = PlanEpic & { span: Span; done: number; total: number; late: number };

/** An epic's dates and progress, from its entries. */
export function summariseEpic(epic: PlanEpic, entries: PlanEntry[], today: string): EpicSummary {
  const own = entries.filter((e) => e.epicId === epic.id);
  const starts = own.map((e) => e.start).sort();
  const ends = own.map((e) => e.end).sort();
  return {
    ...epic,
    span: own.length ? { start: starts[0], end: ends[ends.length - 1] } : { start: epic.start, end: epic.start },
    done: own.filter((e) => e.done).length,
    total: own.length,
    late: own.filter((e) => daysLate(e, today) > 0).length,
  };
}

type RowContent =
  | { type: "entry"; entry: PlanEntry }
  | { type: "epic"; epic: EpicSummary }
  /** A week nothing starts in, kept so something can be added to it. */
  | { type: "week" }
  | { type: "milestone"; milestone: Milestone };

export type PlanRow = RowContent & {
  key: string;
  /** The day it sorts by. */
  date: string;
  /** The Monday it's under. */
  week: string;
  /** The first row of its week carries the w/b pointer. */
  startsWeek: boolean;
  meetings: PlanMeeting[];
};

const ORDER = { week: 0, epic: 1, entry: 2, milestone: 3 } as const;

export const entryKey = (id: string) => `entry-${id}`;
export const epicKey = (id: string) => `epic-${id}`;

/**
 * Every row of the plan in date order, from this week (or the oldest thing
 * still open) to the deadline. Work finished in past weeks is folded away
 * unless `showDone`, or it's in `keep` - ticked just now, so still on screen.
 */
export function buildRows({ entries, epics, meetings, today, showDone, keep }: {
  entries: PlanEntry[];
  epics: PlanEpic[];
  meetings: PlanMeeting[];
  today: string;
  showDone: boolean;
  keep: ReadonlySet<string>;
}): { rows: PlanRow[]; folded: number } {
  const thisWeek = weekOf(today);
  const isFolded = (e: PlanEntry) => e.done && e.end < thisWeek && !keep.has(e.id);
  const visible = showDone ? entries : entries.filter((e) => !isFolded(e));

  const items: (RowContent & { key: string; date: string })[] = visible.map((entry) => ({
    type: "entry", entry, key: entryKey(entry.id), date: entry.start,
  }));
  for (const epic of epics) {
    const summary = summariseEpic(epic, entries, today);
    const shown = visible.filter((e) => e.epicId === epic.id).map((e) => e.start).sort();
    if (summary.total > 0 && shown.length === 0) continue;
    items.push({ type: "epic", epic: summary, key: epicKey(epic.id), date: shown[0] ?? epic.start });
  }

  const busy = new Set(items.map((i) => weekOf(i.date)));
  for (const milestone of MILESTONES) {
    items.push({ type: "milestone", milestone, key: `milestone-${milestone.date}`, date: milestone.date });
  }
  const lastWeek = weekOf(MILESTONES[MILESTONES.length - 1].date);
  for (let week = thisWeek; week <= lastWeek; week = shiftDay(week, 7)) {
    if (!busy.has(week)) items.push({ type: "week", key: `week-${week}`, date: week });
  }

  items.sort((a, b) =>
    a.date.localeCompare(b.date)
    || ORDER[a.type] - ORDER[b.type]
    || (a.type === "entry" && b.type === "entry" ? a.entry.end.localeCompare(b.entry.end) || a.entry.id.localeCompare(b.entry.id) : 0)
    || (a.type === "epic" && b.type === "epic" ? a.epic.number - b.epic.number : 0));

  const rows: PlanRow[] = items.map((item, i) => {
    const week = weekOf(item.date);
    return { ...item, week, startsWeek: i === 0 || weekOf(items[i - 1].date) !== week, meetings: [] };
  });

  // A meeting sits beside the last thing to start by then, in its own week.
  for (const meeting of meetings) {
    const inWeek = rows.filter((r) => r.week === weekOf(meeting.date));
    const row = inWeek.filter((r) => r.date <= meeting.date).pop() ?? inWeek[0];
    row?.meetings.push(meeting);
  }
  return { rows, folded: entries.length - visible.length };
}

/** The rows the arrow keys stop at. */
export const stops = (rows: PlanRow[]) => rows.filter((r) => r.type !== "milestone");

/** Where left and right go: the first row of the week before or after. */
export function weekJump(rows: PlanRow[], key: string | null, direction: -1 | 1): string | null {
  const list = stops(rows);
  const weeks = [...new Set(list.map((r) => r.week))];
  const at = weeks.indexOf(list.find((r) => r.key === key)?.week ?? "");
  const week = weeks[Math.min(weeks.length - 1, Math.max(0, at === -1 ? 0 : at + direction))];
  return list.find((r) => r.week === week)?.key ?? null;
}

/** What to start on: the open entry under way today, else the next one, else this week. */
export function todayKey(rows: PlanRow[], today: string): string | null {
  const open = rows.flatMap((r) => (r.type === "entry" && !r.entry.done ? [r] : []));
  const current = open.find((r) => r.entry.start <= today && r.entry.end >= today)
    ?? open.find((r) => r.entry.start > today && r.week === weekOf(today));
  return (current ?? stops(rows).find((r) => r.week >= weekOf(today)) ?? stops(rows)[0])?.key ?? null;
}

/* ── Gantt ───────────────────────────────────────────────────────────────── */

export type GanttGroup = { epic: EpicSummary | null; entries: PlanEntry[] };

/** One group per epic in number order, then whatever has none. Each entry gets a row to itself. */
export function ganttGroups(entries: PlanEntry[], epics: PlanEpic[], today: string): GanttGroup[] {
  const sorted = [...entries].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const groups: GanttGroup[] = [...epics]
    .sort((a, b) => a.number - b.number)
    .map((epic) => ({ epic: summariseEpic(epic, entries, today), entries: sorted.filter((e) => e.epicId === epic.id) }));
  const loose = sorted.filter((e) => !epics.some((epic) => epic.id === e.epicId));
  if (loose.length) groups.push({ epic: null, entries: loose });
  return groups.filter((g) => g.entries.length > 0);
}

/** Whole weeks covering today, every entry and the deadline. */
export function ganttRange(entries: PlanEntry[], today: string): { from: string; days: number } {
  const from = weekOf([today, ...entries.map((e) => e.start)].sort()[0]);
  const last = [MILESTONES[MILESTONES.length - 1].date, ...entries.map((e) => e.end)].sort().pop()!;
  return { from, days: daysBetween(from, weekOf(last)) + 7 };
}

/* ── Epic colours ────────────────────────────────────────────────────────── */

/** Course colours without the reds, which would read as late. Validated as neighbours in this order. */
const EPIC_COLOURS = ["#A284C6", "#2D6FA0", "#0C9F8B", "#3D6924", "#B28944"];
export const epicColour = (number: number) => EPIC_COLOURS[(number - 1) % EPIC_COLOURS.length];

/* ── Tasks ───────────────────────────────────────────────────────────────── */

type LinkedTask = { title: string; startsAt: Date | null; dueAt: Date | null };

/** The dates a task has now, or the entry's own if the task's were cleared. */
export function taskSpan(task: LinkedTask, fallback: Span): Span {
  if (!task.dueAt) return fallback;
  const end = toISODate(task.dueAt);
  const start = task.startsAt ? toISODate(task.startsAt) : end;
  return { start: start <= end ? start : end, end };
}

/**
 * The edit that makes a task match its line on the plan. Only what changed is
 * sent: re-sending an unchanged due date would reset a task due at a meeting's
 * time to the end of that day.
 */
export function taskEditFor(task: LinkedTask, next: Span & { title: string }): TaskEdit {
  const edit: TaskEdit = {};
  if (next.title !== task.title) edit.title = next.title;
  if (!task.startsAt || toISODate(task.startsAt) !== next.start) edit.startDate = next.start;
  if (!task.dueAt || toISODate(task.dueAt) !== next.end) edit.dueDate = next.end;
  return edit;
}
