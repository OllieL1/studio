import { fmtWeight } from "../format";
import { fmtDateLongYear, fmtDayDate, parseLocalDate, startOfWeek } from "../dates";
import { stackRows } from "../project";
import {
  daysBetween, daysLate, epicColour, fmtSpan as fmtPlanSpan, ganttGroups, ganttRange, MILESTONES, shiftDay, spanDays,
  type GanttGroup, type PlanEntry, type PlanEpic, type PlanMeeting,
} from "../projectPlan";
import { contentWidth, footers, newDoc, FAINT, INK, MARGIN, MUTED, RULE, RUST } from "./doc";

/**
 * The project schedule as a real document: what the project is, where it
 * stands, the whole runway drawn as a chart, then every item week by week.
 *
 * The chart is drawn from the same plan maths as the screen's Gantt
 * (lib/projectPlan.ts), so the paper copy and the app can't drift apart.
 */

export type SchedItem = {
  id: string;
  row: "meeting" | "deadline" | "task";
  title: string;
  /** ISO. For points, start === end. */
  start: string;
  end: string;
  done: boolean;
  weight: number | null;
};

export type SchedInput = {
  course: { name: string; code: string; colour: string; hoursTarget: number };
  pace: { loggedHours: number; neededPerWeek: number | null; recentPerWeek: number; weeksLeft: number };
  progress: { percent: number; tasksDone: number; tasksTotal: number };
  timeline: { items: SchedItem[]; from: Date; to: Date };
  /** The project plan, drawn as the Gantt chart on the Plan card. */
  plan?: SchedPlan;
  /** Open tasks with neither a start nor a due date. */
  undated: string[];
  generatedAt: Date;
};

export type SchedPlan = { entries: PlanEntry[]; epics: PlanEpic[]; meetings: PlanMeeting[]; today: string };

const KIND_LABEL = { meeting: "Meeting", deadline: "Deadline", task: "Task" } as const;

export async function buildSchedulePdf(input: SchedInput): Promise<Buffer> {
  const { doc, done } = newDoc({
    title: "Project schedule",
    subject: `${input.course.name} · ${input.course.code}`,
    orientation: "landscape",
    createdAt: input.generatedAt,
  });

  header(doc, input);
  outline(doc, input);
  gantt(doc, input.plan);
  byWeek(doc, input);
  footers(doc, `Studio  ·  ${input.course.code}  ·  ${fmtDateLongYear(input.generatedAt)}`);

  doc.end();
  return done;
}

/* ── Header and outline ──────────────────────────────────────────────────── */

function header(doc: PDFKit.PDFDocument, { course, timeline, generatedAt }: SchedInput) {
  const width = contentWidth(doc);
  const daysLeft = Math.max(0, Math.ceil((timeline.to.getTime() - generatedAt.getTime()) / 86_400_000));

  doc.font("body").fontSize(9).fillColor(MUTED).text(course.code.toUpperCase(), MARGIN, MARGIN, { characterSpacing: 0.8 });
  doc.font("display").fontSize(26).fillColor(INK).text("Project schedule", MARGIN, doc.y + 2);

  // Right-hand deadline block, aligned to the title's baseline.
  const top = MARGIN + 2;
  doc
    .font("body")
    .fontSize(9.5)
    .fillColor(MUTED)
    .text(`Final submission  ${fmtDayDate(timeline.to)} ${timeline.to.getFullYear()}`, MARGIN + width / 2, top, {
      width: width / 2,
      align: "right",
    });
  doc
    .font("bold")
    .fontSize(9.5)
    .fillColor(RUST)
    .text(`${daysLeft} days to go`, MARGIN + width / 2, doc.y + 1, { width: width / 2, align: "right" });

  const y = Math.max(doc.y, top + 34) + 10;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(1).strokeColor(RUST).stroke();
  doc.y = y + 16;
}

/** The "what this project is" band: the handful of numbers worth printing. */
function outline(doc: PDFKit.PDFDocument, { course, pace, progress, timeline }: SchedInput) {
  const width = contentWidth(doc);
  const tiles = [
    { label: "Progress", value: `${progress.percent.toFixed(0)}%`, wide: false },
    { label: "Hours logged", value: `${pace.loggedHours.toFixed(1)} / ${course.hoursTarget}h`, wide: true },
    { label: "Needed / week", value: pace.neededPerWeek != null ? `${pace.neededPerWeek.toFixed(1)}h` : "-" },
    { label: "Recent / week", value: `${pace.recentPerWeek.toFixed(1)}h` },
    { label: "Weeks left", value: pace.weeksLeft.toFixed(0) },
    { label: "Tasks done", value: `${progress.tasksDone} / ${progress.tasksTotal}` },
    { label: "Scheduled items", value: String(timeline.items.length) },
  ];

  // The name needs more room than a number does.
  const units = tiles.reduce((n, t) => n + (t.wide ? 2 : 1), 0);
  const unit = width / units;
  const top = doc.y;

  let x = MARGIN;
  for (const t of tiles) {
    const w = unit * (t.wide ? 2 : 1);
    doc.font("body").fontSize(7.5).fillColor(FAINT).text(t.label.toUpperCase(), x, top, { width: w - 10, characterSpacing: 0.6 });
    doc.font("bold").fontSize(12).fillColor(INK).text(t.value, x, top + 11, { width: w - 10, lineBreak: false, ellipsis: true });
    x += w;
  }

  doc.y = top + 32;
  doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + width, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
  doc.y += 18;
}

/* ── The plan, as on screen ──────────────────────────────────────────────── */

// The screen's colours (app/globals.css, light theme), so paper and app match.
const N50 = "#f5f3ef";
const N100 = "#ece8e2";
const N200 = "#dcd7ce";
const N500 = "#756e63";
const N900 = "#1a1714";
const RUST_100 = "#f3e5da";
const RUST_500 = "#b06740";
const DANGER = "#a8556a";
const DANGER_INK = "#7a3245";

const TITLE_COL = 196; // the sticky title column on screen
const TITLE_PT = 8.5;
const TITLE_LINE = 10.5;
const ROW_PAD = 4; // above and below a row's title
const BAR_H = 9;
const SPAN_PT = 6.3;

/** A hex colour mixed toward white: `amount` 1 is the colour, 0 is white. */
function mix(hex: string, amount: number) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return hex;
  const c = (v: string) => Math.round(255 + (parseInt(v, 16) - 255) * amount).toString(16).padStart(2, "0");
  return `#${c(m[1])}${c(m[2])}${c(m[3])}`;
}

type GanttRowLayout =
  | { kind: "epic"; group: GanttGroup; lines: string[]; h: number }
  | { kind: "entry"; entry: PlanEntry; colour: string; lines: string[]; h: number };

/**
 * The plan drawn the way the Plan card draws it (components/project/plan/
 * PlanGantt.tsx): one group per epic in its colour, every entry on a row of
 * its own with its full title on the left, so nothing overlaps; drafts
 * dashed, finished work faded and struck through, late work in red; week
 * lines, today's column and the milestones behind the bars. The date header
 * repeats on every page the chart runs onto.
 */
function gantt(doc: PDFKit.PDFDocument, plan: SchedPlan | undefined) {
  const width = contentWidth(doc);
  const bottomLimit = () => doc.page.height - MARGIN - 16;

  sectionHead(doc, width);
  if (!plan || plan.entries.length === 0) {
    doc.font("body").fontSize(9.5).fillColor(FAINT).text("Nothing planned yet.", MARGIN, doc.y);
    doc.y += 24;
    return;
  }

  const { entries, epics, meetings, today } = plan;
  const range = ganttRange(entries, today);
  const groups = ganttGroups(entries, epics, today);
  const left = MARGIN + TITLE_COL;
  const plot = width - TITLE_COL;
  const perDay = plot / range.days;
  const end = shiftDay(range.from, range.days - 1);
  const x = (iso: string) => left + daysBetween(range.from, iso) * perDay;
  const weeks = Array.from({ length: range.days / 7 }, (_, i) => shiftDay(range.from, i * 7));

  // Rows first, measured, so a long title wraps and its row grows to fit.
  const textW = TITLE_COL - 16;
  const rows: GanttRowLayout[] = [];
  for (const group of groups) {
    if (group.epic || groups.length > 1) {
      doc.font("bold").fontSize(TITLE_PT);
      const lines = wrap(doc, group.epic ? `#${group.epic.number}  ${group.epic.title}` : "No epic", textW);
      rows.push({ kind: "epic", group, lines, h: lines.length * TITLE_LINE + ROW_PAD * 2 });
    }
    const colour = group.epic ? epicColour(group.epic.number) : N500;
    for (const entry of group.entries) {
      doc.font(daysLate(entry, today) > 0 ? "bold" : "body").fontSize(TITLE_PT);
      const lines = wrap(doc, entry.title, textW);
      rows.push({ kind: "entry", entry, colour, lines, h: Math.max(lines.length * TITLE_LINE, BAR_H + 2) + ROW_PAD * 2 });
    }
  }

  // The header: months, week-start days, then milestone tags and meeting diamonds.
  doc.font("bold").fontSize(6.8);
  const tags = MILESTONES.filter((m) => m.date >= range.from && m.date <= end).map((m) => {
    const w = doc.widthOfString(m.label) + 8;
    const lineX = x(m.date) + perDay;
    const tx = Math.max(left, lineX - w);
    return { m, w, lineX, tx };
  });
  const tagLanes = stackRows(tags.map((t) => ({ start: t.tx, end: t.tx + t.w + 3 })));
  const tagLaneCount = tags.length ? Math.max(...tagLanes) + 1 : 0;
  const shownMeetings = meetings.filter((m) => m.date >= range.from && m.date <= end);
  const headH = 22 + tagLaneCount * 12 + (shownMeetings.length ? 11 : 0) + 3;

  const drawHeader = (top: number) => {
    const perWeek = perDay * 7;
    const every = perWeek < 13 ? 2 : 1;
    let lastMonth = -1;
    weeks.forEach((week, i) => {
      const d = parseLocalDate(week);
      const wx = x(week);
      if (d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        doc.font("bold").fontSize(7.5).fillColor(MUTED).text(SHORT_MONTHS[d.getMonth()].toUpperCase(), wx + 1.5, top, { lineBreak: false, characterSpacing: 0.5 });
      }
      if (i % every === 0) doc.font("body").fontSize(6.5).fillColor(FAINT).text(String(d.getDate()), wx + 1.5, top + 10, { lineBreak: false });
    });
    let y = top + 22;
    tags.forEach((t, i) => {
      const ty = y + tagLanes[i] * 12;
      doc.roundedRect(t.tx, ty, t.w, 10, 2).fillColor(t.m.final ? N900 : RUST_500).fill();
      doc.font("bold").fontSize(6.8).fillColor("#ffffff").text(t.m.label, t.tx + 4, ty + 2, { lineBreak: false });
    });
    y += tagLaneCount * 12;
    for (const m of shownMeetings) {
      doc.save().translate(x(m.date) + perDay / 2, y + 4.5).rotate(45).roundedRect(-2.6, -2.6, 5.2, 5.2, 0.8).fillColor(N500).fill().restore();
    }
    doc.moveTo(MARGIN, top + headH).lineTo(MARGIN + width, top + headH).lineWidth(0.6).strokeColor(N200).stroke();
  };

  // Lay the rows onto pages; an epic heading never ends a page on its own.
  const pages: GanttRowLayout[][] = [];
  let page: GanttRowLayout[] = [];
  let y = doc.y + headH;
  if (y + 60 > bottomLimit()) { doc.addPage(); sectionHead(doc, width, true); y = doc.y + headH; }
  const firstTop = doc.y;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const keepWith = row.kind === "epic" && rows[i + 1] ? rows[i + 1].h : 0;
    if (page.length && y + row.h + keepWith > bottomLimit()) {
      pages.push(page);
      page = [];
      y = MARGIN + 20 + headH;
      // Mid-epic: carry its heading over, so the colour still has a name.
      const group = row.kind === "entry" ? groups.find((g) => g.entries.includes(row.entry)) : undefined;
      const heading = group && rows.find((r) => r.kind === "epic" && r.group === group);
      if (heading) {
        const carried = { ...heading, lines: [...heading.lines.slice(0, -1), `${heading.lines[heading.lines.length - 1]} (cont.)`] };
        page.push(carried);
        y += carried.h;
      }
    }
    page.push(row);
    y += row.h;
  }
  pages.push(page);

  pages.forEach((list, p) => {
    if (p > 0) { doc.addPage(); sectionHead(doc, width, true); }
    const headTop = p === 0 ? firstTop : doc.y;
    const top = headTop + headH;
    const bottom = top + list.reduce((n, r) => n + r.h, 0);

    // Behind the bars: week lines, today's column, the milestone lines.
    for (const week of weeks) doc.moveTo(x(week), headTop).lineTo(x(week), bottom).lineWidth(0.4).strokeColor(N100).stroke();
    if (today >= range.from && today <= end) doc.rect(x(today), top, perDay, bottom - top).fillColor(RUST_100).fill();
    for (const t of tags) doc.rect(t.lineX - 1.4, top, 1.4, bottom - top).fillColor(t.m.final ? N900 : RUST_500).fill();

    drawHeader(headTop);

    let ry = top;
    for (const row of list) {
      if (row.kind === "epic") {
        doc.rect(MARGIN, ry, TITLE_COL, row.h).fillColor(N50).fill();
        const e = row.group.epic;
        row.lines.forEach((line, i) => {
          doc.font("bold").fontSize(TITLE_PT).fillColor(INK).text(line, MARGIN + 8, ry + ROW_PAD + i * TITLE_LINE, { lineBreak: false });
        });
        if (e) {
          const ex = x(e.span.start);
          doc.roundedRect(ex, ry + row.h / 2 - 1.5, spanDays(e.span) * perDay, 3, 1.5).fillColor(epicColour(e.number)).fill();
          const label = `${e.done}/${e.total} done${e.late ? `  ·  ${e.late} late` : ""}`;
          spanLabel(doc, label, ex, spanDays(e.span) * perDay, ry + row.h / 2 - 3, left, MARGIN + width, e.late ? DANGER_INK : MUTED);
        }
      } else {
        const { entry } = row;
        const late = daysLate(entry, today) > 0;
        const tone = late ? DANGER : row.colour;
        const titleColour = entry.done ? FAINT : late ? DANGER_INK : INK;
        row.lines.forEach((line, i) => {
          const ly = ry + ROW_PAD + i * TITLE_LINE;
          doc.font(late && !entry.done ? "bold" : "body").fontSize(TITLE_PT).fillColor(titleColour).text(line, MARGIN + 8, ly, { lineBreak: false });
          if (entry.done && line) {
            const mid = ly + doc.heightOfString(line, { lineBreak: false }) * 0.5 + 0.5;
            doc.moveTo(MARGIN + 8, mid).lineTo(MARGIN + 8 + doc.widthOfString(line), mid).lineWidth(0.5).strokeColor(FAINT).stroke();
          }
        });

        const bx = x(entry.start) + 0.5;
        const bw = Math.max(spanDays(entry) * perDay - 1, 2);
        const by = ry + row.h / 2 - BAR_H / 2;
        doc.save();
        if (entry.done) doc.opacity(0.45);
        if (entry.taskId) {
          doc.roundedRect(bx, by, bw, BAR_H, 2).fillColor(tone).fill();
        } else {
          doc.roundedRect(bx, by, bw, BAR_H, 2).lineWidth(1).dash(2, { space: 1.5 }).fillAndStroke(mix(tone, 0.16), tone).undash();
        }
        doc.restore();
        const span = `${fmtPlanSpan(entry)}${late ? `  ·  ${daysLate(entry, today)}d late` : entry.done ? "  ·  done" : ""}`;
        spanLabel(doc, span, bx, bw, by + 1.6, left, MARGIN + width, late ? DANGER_INK : entry.done ? FAINT : MUTED);
      }
      ry += row.h;
      doc.moveTo(MARGIN, ry).lineTo(MARGIN + width, ry).lineWidth(0.3).strokeColor(N100).stroke();
    }

    // The title column's edge, as on screen.
    doc.moveTo(left, headTop).lineTo(left, bottom).lineWidth(0.6).strokeColor(N200).stroke();
    doc.y = bottom + 14;
  });

  doc.y += 10;
}

/** A bar's dates, beside it on whichever side has room - never over another row. */
function spanLabel(doc: PDFKit.PDFDocument, text: string, bx: number, bw: number, y: number, min: number, max: number, colour: string) {
  doc.font("body").fontSize(SPAN_PT).fillColor(colour);
  const w = doc.widthOfString(text);
  const after = bx + bw + 4;
  const lx = after + w <= max ? after : bx - 4 - w >= min ? bx - 4 - w : null;
  if (lx !== null) doc.text(text, lx, y, { lineBreak: false });
}

/** The chart's heading, with the key to its marks on the right. */
function sectionHead(doc: PDFKit.PDFDocument, width: number, continued = false) {
  const y = doc.y;
  doc.font("body").fontSize(8).fillColor(FAINT).text(continued ? "THE PLAN (CONTINUED)" : "THE PLAN", MARGIN, y, { characterSpacing: 0.6, lineBreak: false });

  const key: [string, (kx: number, ky: number) => void][] = [
    ["Task", (kx, ky) => doc.roundedRect(kx, ky, 14, 7, 1.5).fillColor(epicColour(2)).fill()],
    ["Draft", (kx, ky) => doc.roundedRect(kx, ky, 14, 7, 1.5).lineWidth(0.8).dash(2, { space: 1.5 }).fillAndStroke(mix(epicColour(2), 0.16), epicColour(2)).undash()],
    ["Done", (kx, ky) => { doc.save().opacity(0.45).roundedRect(kx, ky, 14, 7, 1.5).fillColor(epicColour(2)).fill().restore(); }],
    ["Late", (kx, ky) => doc.roundedRect(kx, ky, 14, 7, 1.5).fillColor(DANGER).fill()],
    ["Meeting", (kx, ky) => { doc.save().translate(kx + 4, ky + 3.5).rotate(45).rect(-2.6, -2.6, 5.2, 5.2).fillColor(N500).fill().restore(); }],
    ["Today", (kx, ky) => doc.rect(kx, ky - 1, 7, 9).fillColor(RUST_100).fill()],
  ];
  doc.font("body").fontSize(7);
  const items = key.map(([label, draw]) => ({ label, draw, w: (label === "Meeting" ? 8 : label === "Today" ? 7 : 14) + 4 + doc.widthOfString(label) }));
  const total = items.reduce((n, it) => n + it.w, 0) + (items.length - 1) * 12;
  let kx = MARGIN + width - total;
  for (const it of items) {
    it.draw(kx, y + 1);
    const sw = it.label === "Meeting" ? 8 : it.label === "Today" ? 7 : 14;
    doc.font("body").fontSize(7).fillColor(MUTED).text(it.label, kx + sw + 4, y, { lineBreak: false });
    kx += it.w + 12;
  }
  doc.y = y + 18;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ── Week by week ────────────────────────────────────────────────────────── */

function byWeek(doc: PDFKit.PDFDocument, { timeline, undated }: SchedInput) {
  const width = contentWidth(doc);
  const items = [...timeline.items].sort((a, b) => a.end.localeCompare(b.end) || a.title.localeCompare(b.title));

  const weeks = new Map<number, SchedItem[]>();
  for (const it of items) {
    const k = startOfWeek(new Date(it.end)).getTime();
    weeks.set(k, [...(weeks.get(k) ?? []), it]);
  }

  doc.font("display").fontSize(15).fillColor(INK).text("Week by week", MARGIN, doc.y);
  doc.y += 6;

  if (weeks.size === 0) {
    doc.font("body").fontSize(9.5).fillColor(FAINT).text("Nothing scheduled yet.", MARGIN, doc.y);
    doc.y += 14;
  }

  const cols = { week: 96, kind: 58, when: 128 };
  const titleWidth = width - cols.week - cols.kind - cols.when - 24;
  let headerDrawn = false;

  const columnHeads = () => {
    // Every text call advances the cursor, so the four headings share one y.
    const y = doc.y;
    doc.font("bold").fontSize(7).fillColor(FAINT);
    doc.text("WEEK", MARGIN, y, { width: cols.week, lineBreak: false, characterSpacing: 0.5 });
    doc.text("TYPE", MARGIN + cols.week, y, { width: cols.kind, lineBreak: false, characterSpacing: 0.5 });
    doc.text("ITEM", MARGIN + cols.week + cols.kind, y, { width: titleWidth, lineBreak: false, characterSpacing: 0.5 });
    doc.text("DATES", MARGIN + width - cols.when, y, { width: cols.when, align: "right", lineBreak: false, characterSpacing: 0.5 });
    doc.y = y + 11;
    doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + width, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.y += 5;
  };

  for (const [week, list] of [...weeks.entries()].sort((a, b) => a[0] - b[0])) {
    // Keep a week's first row with its heading: start a page if it would split.
    const needed = 16 + list.length * 13;
    if (!headerDrawn || doc.y + Math.min(needed, 60) > doc.page.height - MARGIN - 10) {
      if (headerDrawn) doc.addPage();
      columnHeads();
      headerDrawn = true;
    }

    const weekStart = new Date(week);
    list.forEach((it, i) => {
      // A long title wraps onto further lines, so the row is as tall as it needs to be.
      doc.font("body").fontSize(9);
      const lines = wrap(doc, it.title, titleWidth);
      const rowHeight = lines.length * LINE + 2;
      if (doc.y + rowHeight > doc.page.height - MARGIN - 16) {
        doc.addPage();
        columnHeads();
      }
      const y = doc.y;
      if (i === 0) {
        doc.font("bold").fontSize(8.5).fillColor(MUTED).text(`w/b ${fmtDayDate(weekStart)}`, MARGIN, y, { width: cols.week, lineBreak: false });
      }
      doc.font("body").fontSize(8).fillColor(FAINT).text(KIND_LABEL[it.row], MARGIN + cols.week, y, { width: cols.kind, lineBreak: false });

      const titleX = MARGIN + cols.week + cols.kind;
      drawLines(doc, lines, titleX, y - 0.5, it.done);

      const span =
        it.row === "task" && it.start !== it.end
          ? `${fmtDayDate(new Date(it.start))} → ${fmtDayDate(new Date(it.end))}`
          : fmtDayDate(new Date(it.end));
      const extra = it.weight != null ? `  ·  ${fmtWeight(it.weight)}%` : "";
      doc.font("body").fontSize(8).fillColor(MUTED).text(span + extra, MARGIN + width - cols.when, y, {
        width: cols.when,
        align: "right",
        lineBreak: false,
      });

      doc.y = y + rowHeight;
    });

    doc.moveTo(MARGIN, doc.y - 3).lineTo(MARGIN + width, doc.y - 3).lineWidth(0.3).strokeColor(RULE).stroke();
    doc.y += 3;
  }

  if (undated.length > 0) {
    if (doc.y > doc.page.height - MARGIN - 60) doc.addPage();
    doc.y += 10;
    doc.font("bold").fontSize(9).fillColor(INK).text("Not scheduled yet", MARGIN, doc.y);
    doc.y += 4;
    for (const title of undated) {
      doc.font("body").fontSize(9);
      const lines = wrap(doc, title, width - 10);
      if (doc.y + lines.length * LINE > doc.page.height - MARGIN - 16) doc.addPage();
      const y = doc.y;
      doc.font("body").fontSize(8).fillColor(FAINT).text("·", MARGIN, y, { width: 8, lineBreak: false });
      drawLines(doc, lines, MARGIN + 10, y, false);
      doc.y = y + lines.length * LINE + 1;
    }
  }
}

/* ── Wrapped, struck-through titles ──────────────────────────────────────── */

const LINE = 12; // pt between wrapped lines

/** Break `text` to fit `width` in the current font - on spaces, and inside a
 *  word only when it alone is wider than the column (or has no spaces, as in
 *  Japanese). Measured through pdfkit, so the CJK fallback face is respected. */
function wrap(doc: PDFKit.PDFDocument, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  const push = (piece: string) => {
    const next = line ? `${line} ${piece}` : piece;
    if (doc.widthOfString(next) <= width) { line = next; return; }
    if (line) lines.push(line);
    line = "";
    if (doc.widthOfString(piece) <= width) { line = piece; return; }
    for (const ch of piece) {
      if (line && doc.widthOfString(line + ch) > width) { lines.push(line); line = ""; }
      line += ch;
    }
  };
  text.split(/\s+/).filter(Boolean).forEach(push);
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** Draw wrapped lines, each struck through on its own when `done`. The strike
 *  is placed from the line's measured height, not a fixed offset, so it lands
 *  mid-letter in Inter and in the Japanese fallback face alike. */
function drawLines(doc: PDFKit.PDFDocument, lines: string[], x: number, y: number, done: boolean) {
  lines.forEach((text, i) => {
    const top = y + i * LINE;
    doc.font("body").fontSize(9).fillColor(done ? FAINT : INK).text(text, x, top, { lineBreak: false });
    if (done && text) {
      const mid = top + doc.heightOfString(text, { lineBreak: false }) * 0.5 + 0.6;
      doc.moveTo(x, mid).lineTo(x + doc.widthOfString(text), mid).lineWidth(0.5).strokeColor(FAINT).stroke();
    }
  });
}
