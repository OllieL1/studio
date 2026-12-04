import { isBlocked, type CalendarItem } from "./calendar";
import { addDays, parseLocalDate, startOfDay, toISODate } from "./dates";

/* ──────────────────────────────────────────────────────────────────────────
   The schedule as the editor draws it: one section per day, each a
   chronological list of fixed events and planned blocks. Pure, so the
   ordering and the keyboard path through it are testable.
   ────────────────────────────────────────────────────────────────────────── */

export type BlockLike = { id: string; title: string; courseId: string | null; start: string; end: string };

export type Row<B extends BlockLike = BlockLike> =
  | {
      key: string; type: "fixed"; item: CalendarItem; start: number; end: number; hidden: boolean;
      /** Runs in from the day before / on into the next day. */
      startsBefore: boolean; endsAfter: boolean;
    }
  | { key: string; type: "block"; block: B; start: number; end: number }
  | { key: string; type: "empty" };

export type PlanDay<B extends BlockLike = BlockLike> = {
  iso: string;
  date: Date;
  /** Deadlines and all-day events: shown above the day, not in its timeline. */
  chips: { item: CalendarItem; hidden: boolean }[];
  rows: Row<B>[];
  hiddenCount: number;
  plannedMinutes: number;
};

export const blockKey = (id: string) => `b:${id}`;
export const emptyKey = (iso: string) => `empty:${iso}`;

/** Minutes of `day` an interval covers, clamped to the day. Null if it misses. */
function onDay(startISO: string, endISO: string, day: Date): { start: number; end: number } | null {
  const d0 = day.getTime();
  const d1 = addDays(day, 1).getTime();
  const s = new Date(startISO).getTime();
  const e = new Date(endISO).getTime();
  if (e <= d0 || s >= d1) return null;
  return { start: Math.round((Math.max(s, d0) - d0) / 60000), end: Math.round((Math.min(e, d1) - d0) / 60000) };
}

export function buildDays<B extends BlockLike>({
  from, days, fixed, blocks, hidden, showHidden,
}: {
  from: Date;
  days: number;
  fixed: CalendarItem[];
  blocks: B[];
  hidden: Set<string>;
  /** Days whose left-off events are shown (struck through) so they can be put back. */
  showHidden: Set<string>;
}): PlanDay<B>[] {
  const out: PlanDay<B>[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(startOfDay(from), i);
    const iso = toISODate(date);
    const reveal = showHidden.has(iso);
    const chips: PlanDay<B>["chips"] = [];
    const rows: Row<B>[] = [];
    let hiddenCount = 0;

    for (const item of fixed) {
      const span = onDay(item.start, item.end, date);
      // Deadlines are a moment stored as all-day; they belong to their own day only.
      if (!span || (item.source === "deadline" && toISODate(new Date(item.start)) !== iso)) continue;
      const isHidden = hidden.has(item.id);
      if (isHidden) hiddenCount++;
      if (isHidden && !reveal) continue;
      if (item.allDay) { chips.push({ item, hidden: isHidden }); continue; }
      // Something running past midnight shows on both days. Each part needs
      // its own key, or both light up together and the arrows can't leave.
      const startsBefore = new Date(item.start).getTime() < date.getTime();
      const endsAfter = new Date(item.end).getTime() > addDays(date, 1).getTime();
      rows.push({
        key: startsBefore ? `${item.id}@${iso}` : item.id,
        type: "fixed", item, ...span, hidden: isHidden, startsBefore, endsAfter,
      });
    }

    let plannedMinutes = 0;
    for (const block of blocks) {
      if (toISODate(new Date(block.start)) !== iso) continue;
      const span = onDay(block.start, block.end, date);
      if (!span) continue;
      plannedMinutes += span.end - span.start;
      rows.push({ key: blockKey(block.id), type: "block", block, ...span });
    }

    rows.sort((a, b) => {
      if (a.type === "empty" || b.type === "empty") return 0;
      return a.start - b.start
        || (a.type === b.type ? 0 : a.type === "fixed" ? -1 : 1)
        || a.end - b.end;
    });
    out.push({ iso, date, chips, rows: rows.length ? rows : [{ key: emptyKey(iso), type: "empty" }], hiddenCount, plannedMinutes });
  }
  return out;
}

/** Every row the arrow keys can land on, in reading order. */
export function navKeys(days: PlanDay[]): string[] {
  return days.flatMap((d) => d.rows.map((r) => r.key));
}

/**
 * The row a key points at now. A new block is shown under a temporary id
 * until the server answers, then swapped for the real one; `alias` maps
 * real → temporary, and a key held from either side of the swap (the
 * cursor, or an open composer's anchor) is followed to whichever is on
 * screen. Null if it's gone.
 */
export function followKey(key: string | null, keys: readonly string[], alias: ReadonlyMap<string, string>): string | null {
  if (!key) return null;
  if (keys.includes(key)) return key;
  const temp = alias.get(key);
  if (temp && keys.includes(temp)) return temp;
  for (const [real, t] of alias) if (t === key && keys.includes(real)) return real;
  return null;
}

/** Where ← / → go: the first row of the previous or next day. */
export function dayJump(days: PlanDay[], key: string | null, dir: -1 | 1): string | null {
  if (!days.length) return null;
  const at = key ? days.findIndex((d) => d.rows.some((r) => r.key === key)) : -1;
  const target = days[Math.min(days.length - 1, Math.max(0, at === -1 ? 0 : at + dir))];
  return target.rows[0].key;
}

/**
 * A row's real times, not the day's slice of them: a shift from 16:00 to
 * 00:30 reads "16:00–00:30 +1" on its first day and "until 00:30" the next.
 */
export function timeLabel(row: Row): string {
  if (row.type === "empty") return "";
  const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  if (row.type === "block") return `${hm(row.start)}–${row.end === 1440 ? "24:00" : hm(row.end)}`;
  const clock = (iso: string) => { const d = new Date(iso); return hm(d.getHours() * 60 + d.getMinutes()); };
  const next = row.endsAfter ? " +1" : "";
  return row.startsBefore ? `until ${clock(row.item.end)}${next}` : `${clock(row.item.start)}–${clock(row.item.end)}${next}`;
}

/* ── Sleep ───────────────────────────────────────────────────────────────── */

export type Sleep = { on: boolean; from: number; to: number };
export const DEFAULT_SLEEP: Sleep = { on: true, from: 0, to: 8 * 60 };

/**
 * One sleep per night across the range, as calendar items so they sit in
 * the days like any fixed event. A night that starts before midnight
 * (23:30–07:30) belongs to the evening it starts; the night before the
 * range is included so the first morning isn't missing its sleep.
 */
export function sleepItems(from: Date, days: number, sleep: Sleep): CalendarItem[] {
  if (!sleep.on || sleep.from === sleep.to) return [];
  const wraps = sleep.to <= sleep.from;
  const out: CalendarItem[] = [];
  for (let i = wraps ? -1 : 0; i < days; i++) {
    const day = addDays(startOfDay(from), i);
    const start = new Date(day.getTime() + sleep.from * 60_000);
    const end = new Date(addDays(day, wraps ? 1 : 0).getTime() + sleep.to * 60_000);
    out.push({
      id: `sleep-${toISODate(day)}`, source: "sleep", title: "Sleep",
      start: start.toISOString(), end: end.toISOString(), allDay: false,
      colour: null, courseShort: null, courseId: null, href: null, blocked: false, done: false,
      kind: null, gradeWeight: null, location: null, editable: false, onGoogle: false, notes: null,
    });
  }
  return out;
}

/* ── Project tasks ───────────────────────────────────────────────────────── */

export type ProjectTask = {
  id: string;
  title: string;
  kind: string;
  gradeWeight: number | null;
  /** YYYY-MM-DD, both inclusive. */
  span: { start: string; end: string };
  /** Null when only the plan's own dates are left. */
  dueAt: Date | null;
  course: { id: string; shortName: string; colour: string } | null;
  epic: { number: number; title: string } | null;
  onGoogle: boolean;
};

/**
 * One item per day a project task runs, the last of them its deadline. They
 * share an id, so leaving the task off the plan takes it off every day.
 */
export function projectTaskItems(tasks: ProjectTask[], from: Date, days: number): CalendarItem[] {
  const out: CalendarItem[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(startOfDay(from), i);
    const iso = toISODate(day);
    for (const task of tasks) {
      if (iso < task.span.start || iso > task.span.end) continue;
      const isDueDay = iso === task.span.end;
      out.push({
        id: `task-${task.id}`, source: isDueDay ? "deadline" : "project", title: task.title,
        start: (isDueDay ? task.dueAt ?? endOfPlanDay(iso) : day).toISOString(),
        end: addDays(day, 1).toISOString(), allDay: true,
        colour: task.course?.colour ?? null, courseShort: task.course?.shortName ?? null, courseId: task.course?.id ?? null,
        href: `/tasks/${task.id}`, blocked: isDueDay && isBlocked(task.kind, task.gradeWeight), done: false,
        kind: task.kind, gradeWeight: task.gradeWeight, location: null, editable: false, onGoogle: task.onGoogle, notes: null,
        epic: task.epic,
      });
    }
  }
  return out;
}

/** 23:59, which the calendar reads as "sometime that day". */
function endOfPlanDay(iso: string): Date {
  const day = parseLocalDate(iso);
  day.setHours(23, 59);
  return day;
}

/**
 * The row on today closest to `now`: the one in progress, else the nearest
 * start or end. Sleep and hidden events don't count. Null if today isn't shown.
 */
export function nowKey(days: PlanDay[], now: Date): string | null {
  const day = days.find((d) => d.iso === toISODate(now));
  if (!day) return null;
  const mins = now.getHours() * 60 + now.getMinutes();
  let best: { key: string; dist: number } | null = null;
  for (const r of day.rows) {
    if (r.type === "empty" || (r.type === "fixed" && (r.hidden || r.item.source === "sleep"))) continue;
    const dist = mins >= r.start && mins < r.end ? 0 : Math.min(Math.abs(mins - r.start), Math.abs(mins - r.end));
    if (!best || dist < best.dist) best = { key: r.key, dist };
  }
  return best?.key ?? day.rows[0].key;
}

/** Minutes of free time between two rows worth pointing out. */
export const GAP_WORTH_SHOWING = 60;
