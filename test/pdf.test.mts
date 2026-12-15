/** The PDF exports: they build, they're valid PDFs, and they paginate. */
import assert from "node:assert/strict";
import { buildPapersPdf } from "../lib/pdf/papers";
import { buildSchedulePdf, type SchedItem } from "../lib/pdf/schedule";
import { buildStatsPdf } from "../lib/pdf/stats";
import { buildLecturesPdf, type PdfLecture } from "../lib/pdf/lectures";
import { buildNotesPdf, type PdfNote } from "../lib/pdf/notes";
import { buildSovranoPdf } from "../lib/pdf/sovrano";
import { measureMath } from "../lib/pdf/math";
import { newDoc, MARGIN } from "../lib/pdf/doc";
import { listDepth, listMarker, notesStyle, parseInline, renderMarkdown, taskItem, wrapCode } from "../lib/pdf/markdown";
import { byDayOfWeek, byHourOfDay, byLocation, bySubject, focusByLength, focusDistribution, headline, rollingMean, type StatSession } from "../lib/stats";

const tests: [string, () => Promise<void>][] = [];
const test = (n: string, f: () => Promise<void>) => tests.push([n, f]);

const pages = (buf: Buffer) => buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g)?.length ?? 0;
const isPdf = (buf: Buffer) => buf.subarray(0, 4).toString() === "%PDF";

const paper = (over: Record<string, unknown> = {}) => ({
  title: "A paper", authors: "Surname, A.; Other, B.", year: 2026, venue: "Venue",
  url: null, doi: "10.1234/x", arxivId: null, kind: "article", status: "read",
  tags: ["one", "two"], notes: null, notesAt: null, citeKey: "surname2026a", ...over,
});

test("papers: builds a valid PDF", async () => {
  const buf = await buildPapersPdf([paper()], { subtitle: "Project", generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("papers: markdown notes don't break the build", async () => {
  const notes = "## Heading\n\n**bold** and *em* and `code` and [link](https://example.com)\n\n- bullet\n1. numbered\n\n> quote\n\n```\nfenced code\n```\n";
  const buf = await buildPapersPdf([paper({ notes, notesAt: new Date(2026, 8, 18) })], {
    subtitle: "Project", generatedAt: new Date(2026, 8, 20),
  });
  assert.ok(isPdf(buf));
});

test("papers: a long library runs to several pages", async () => {
  const many = Array.from({ length: 30 }, (_, i) => paper({ title: `Paper ${i}`, citeKey: `k${i}`, notes: "A note.\n\n- one\n- two" }));
  const buf = await buildPapersPdf(many, { subtitle: "Project", generatedAt: new Date(2026, 8, 20) });
  assert.ok(pages(buf) > 1, `expected multiple pages, got ${pages(buf)}`);
});

const schedInput = (items: SchedItem[], undated: string[] = []) => ({
  course: { name: "MSci Project", code: "COMPSCI5082", colour: "#b4532a", hoursTarget: 400 },
  pace: { loggedHours: 12, neededPerWeek: 14.2, recentPerWeek: 3, weeksLeft: 27 },
  progress: { percent: 22, tasksDone: 4, tasksTotal: 18 },
  timeline: { items, from: new Date(2026, 8, 21), to: new Date(2027, 2, 26, 23, 59) },
  undated,
  generatedAt: new Date(2026, 10, 12),
});

const item = (over: Partial<SchedItem> & { id: string; row: SchedItem["row"] }): SchedItem => ({
  title: "Item", start: new Date(2026, 9, 5).toISOString(), end: new Date(2026, 9, 12).toISOString(),
  done: false, weight: null, ...over,
});

test("schedule: builds a valid landscape PDF", async () => {
  const buf = await buildSchedulePdf(schedInput([
    item({ id: "m", row: "meeting" }),
    item({ id: "d", row: "deadline", title: "Status report", weight: 15 }),
    item({ id: "t", row: "task", title: "Literature review" }),
  ]));
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
  // A4 landscape is 842 x 595pt.
  assert.match(buf.toString("latin1"), /\/MediaBox \[0 0 841\.89 595\.28\]/);
});

test("schedule: an empty project still produces a page", async () => {
  const buf = await buildSchedulePdf(schedInput([], ["Decide the evaluation metric"]));
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("schedule: a busy project spills onto more pages", async () => {
  const items: SchedItem[] = [];
  for (let i = 0; i < 40; i++) {
    const d = new Date(2026, 8, 21 + i * 4);
    items.push(item({ id: `m${i}`, row: "meeting", title: `Meeting ${i}`, start: d.toISOString(), end: d.toISOString() }));
  }
  const buf = await buildSchedulePdf(schedInput(items));
  assert.ok(pages(buf) > 1, `expected multiple pages, got ${pages(buf)}`);
});

const planEntry = (i: number, over: Record<string, unknown> = {}) => ({
  id: `p${i}`, title: `Plan entry ${i} with a title long enough to wrap onto a second line`,
  start: "2026-10-05", end: "2026-10-20", epicId: "e1", taskId: i % 3 ? "t" : null, done: i % 4 === 0, ...over,
});
const planOf = (entries: ReturnType<typeof planEntry>[]) => ({
  entries, epics: [{ id: "e1", number: 1, title: "Core engine", start: "2026-10-05" }],
  meetings: [{ id: "m", title: "Supervisor", date: "2026-10-14" }], today: "2026-10-12",
});

test("schedule: the plan Gantt fits a small plan on one page", async () => {
  const buf = await buildSchedulePdf({ ...schedInput([]), plan: planOf([planEntry(1), planEntry(2, { epicId: null })]) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("schedule: a long plan Gantt runs onto more pages", async () => {
  const buf = await buildSchedulePdf({ ...schedInput([]), plan: planOf(Array.from({ length: 60 }, (_, i) => planEntry(i))) });
  assert.ok(pages(buf) > 2, `expected several pages, got ${pages(buf)}`);
});

/* ── Stats ── */

const statsSessions = (n: number): StatSession[] =>
  Array.from({ length: n }, (_, i) => {
    const startedAt = new Date(2026, 8, 1 + (i % 28), 9 + (i % 8), 0);
    const minutes = 30 + (i % 5) * 25;
    return {
      id: `s${i}`, name: `Session ${i}`, startedAt,
      endedAt: new Date(startedAt.getTime() + minutes * 60000),
      minutes, rawMinutes: minutes + (i % 3), focus: 50 + (i % 5) * 10,
      courses: [{ courseId: i % 2 ? "c1" : "c2", minutes }], tasks: [],
      location: ["library", "flat", "coffee", null][i % 4],
    };
  });

const statsInput = (sessions: StatSession[]) => {
  const daily = Array.from({ length: 28 }, (_, i) => {
    const date = new Date(2026, 8, 1 + i);
    const day = sessions.filter((s) => s.startedAt.toDateString() === date.toDateString());
    const mins = day.reduce((t, s) => t + s.minutes, 0);
    return { date, minutes: mins, focus: mins > 0 ? day.reduce((t, s) => t + s.focus * s.minutes, 0) / mins : null };
  });
  return {
    rangeLabel: "All time", generatedAt: new Date(2026, 8, 30),
    headline: headline(sessions), byHour: byHourOfDay(sessions), byDay: byDayOfWeek(sessions),
    daily, focusTrend: rollingMean(daily.map((d) => d.focus), 7),
    focusBands: focusDistribution(sessions), focusByLength: focusByLength(sessions),
    subjects: bySubject(sessions, [
      { id: "c1", name: "Coaching Software Teams", shortName: "Coaching", colour: "#5b7c99" },
      { id: "c2", name: "MSci Project", shortName: "Project", colour: "#b4532a" },
    ]),
    places: byLocation(sessions),
    music: null,
  };
};

test("stats: builds a valid PDF without music", async () => {
  const buf = await buildStatsPdf(statsInput(statsSessions(40)));
  assert.ok(isPdf(buf));
  assert.ok(pages(buf) >= 1);
});

test("stats: a single session still renders every section it can", async () => {
  const buf = await buildStatsPdf(statsInput(statsSessions(1)));
  assert.ok(isPdf(buf));
});

test("stats: sections flow onto more pages as they fill", async () => {
  const buf = await buildStatsPdf(statsInput(statsSessions(200)));
  assert.ok(pages(buf) > 1, `expected multiple pages, got ${pages(buf)}`);
});

/* ── Lectures ── */

const lecture = (over: Partial<PdfLecture> = {}): PdfLecture => ({
  id: "l1", title: "Lecture 1: Modularity", dueAt: new Date(2026, 8, 28),
  notesMd: "# Overview\n\nSome notes.", notebook: null, notebookPages: null,
  parts: [{ label: "Attendance", done: true }, { label: "Typed notes", done: true }],
  ...over,
});

const course = { name: "Coaching Software Teams", code: "COMPSCI5079", colour: "#5b7c99" };

test("lectures: a single lecture is one document, no cover", async () => {
  const buf = await buildLecturesPdf({ course, lectures: [lecture()], generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("lectures: a bundle gets a cover, contents and a page per lecture", async () => {
  const lectures = Array.from({ length: 4 }, (_, i) => lecture({ id: `l${i}`, title: `Lecture ${i + 1}` }));
  const buf = await buildLecturesPdf({ course, lectures, generatedAt: new Date(2026, 8, 20) });
  // cover + contents + one page each, at least.
  assert.ok(pages(buf) >= 6, `expected 6+ pages, got ${pages(buf)}`);
});

test("lectures: a lecture with no typed notes still gets its page", async () => {
  const buf = await buildLecturesPdf({
    course,
    lectures: [lecture({ notesMd: null }), lecture({ id: "l2", title: "Second" })],
    generatedAt: new Date(2026, 8, 20),
  });
  assert.ok(isPdf(buf));
  assert.ok(pages(buf) >= 4);
});

test("lectures: code fences with arrows and operators don't crash the font", async () => {
  // JetBrains Mono's ligatures for "->" and ">=" broke fontkit outright, so
  // this is a regression guard on whichever mono face is bundled.
  const notesMd = [
    "```haskell",
    "compose :: (b -> c) -> (a -> b) -> a -> c",
    "compose g f = \\x -> g (f x)",
    "```",
    "",
    "Inline `a -> b`, `x >= y`, `p != q`, `<!-- c -->` and `|>`.",
  ].join("\n");
  const buf = await buildLecturesPdf({ course, lectures: [lecture({ notesMd })], generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
});

const note = (over: Partial<PdfNote> = {}): PdfNote => ({
  id: "n1",
  title: "Key links",
  body: "Some notes.\n\n- @u[https://example.com|Example] - a link chip\n- tagged @#[motive]\n",
  tags: ["motive"],
  pinned: false,
  updatedAt: new Date(2026, 8, 28),
  ...over,
});

test("notes: a single note is one document, no cover", async () => {
  const buf = await buildNotesPdf({ notes: [note()], course: { name: "Project", code: "CS5" }, generatedAt: new Date(2026, 8, 28) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("notes: a bundle gets a cover, contents and a page per note", async () => {
  const notes = Array.from({ length: 5 }, (_, i) => note({ id: `n${i}`, title: `Note ${i + 1}` }));
  const buf = await buildNotesPdf({ notes, course: { name: "Project", code: "CS5" }, generatedAt: new Date(2026, 8, 28) });
  assert.ok(pages(buf) >= 7, `expected 7+ pages, got ${pages(buf)}`);
});

test("notes: an empty note and one with no project still build", async () => {
  const buf = await buildNotesPdf({
    notes: [note({ body: "" }), note({ id: "n2", title: "Second", tags: [] })],
    course: null,
    generatedAt: new Date(2026, 8, 28),
  });
  assert.ok(isPdf(buf));
  assert.ok(pages(buf) >= 4);
});

test("notes: headed by course and task, with no app branding", async () => {
  const notes = [
    note({ course: { name: "Functional Programming", code: "COMPSCI4021" }, work: "Coursework 2" }),
    note({ id: "n2", title: "Second", course: { name: "Functional Programming", code: "COMPSCI4021" }, work: "Coursework 2" }),
  ];
  for (const set of [notes.slice(0, 1), notes]) {
    const buf = await buildNotesPdf({ notes: set, course: null, generatedAt: new Date(2026, 9, 30) });
    assert.ok(isPdf(buf));
    // The info dictionary is plain text; page content is compressed, so the
    // header and footer are checked by eye (see the commit) rather than here.
    const raw = buf.toString("latin1");
    assert.ok(!/Studio|Nexus/.test(raw), "no Studio or Nexus in the metadata");
  }
});

test("notes: markdown, mentions and maths all render", async () => {
  const body = "# Heading\n\n$$x^2$$\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> quote\n\n- one\n  - nested\n- two\n\n@r[hu2021lora|LoRA] and @t[abc|A task]\n";
  const buf = await buildNotesPdf({ notes: [note({ body })], course: null, generatedAt: new Date(2026, 8, 28) });
  assert.ok(isPdf(buf));
});

test("maths: LaTeX is measured as a drawable box", async () => {
  const m = measureMath("T(n) = 2T(n/2) + O(n)", 10, true);
  assert.ok(m, "should typeset");
  assert.ok(m!.width > 10 && m!.height > 5, `got ${m!.width} x ${m!.height}`);
  // The size has to be in user units: "pt" is re-scaled by svg-to-pdfkit and
  // the equation comes out 4/3 too wide.
  assert.match(m!.svg, /width="[\d.]+"/);
  assert.ok(!/width="[\d.]+(ex|pt)"/.test(m!.svg), "size must be unitless");
  assert.ok(m!.svg.includes("<path"), "glyphs should be paths, not font references");
});

test("maths: inline is smaller than display, and sits on the baseline", async () => {
  const inline = measureMath("x^2", 10, false)!;
  const display = measureMath("x^2", 11.5, true)!;
  assert.ok(display.width > inline.width);
  assert.ok(inline.descent >= 0);
});

test("maths: LaTeX that doesn't parse gives nothing back, so callers fall back", async () => {
  assert.equal(measureMath("\\frac{1}", 10, false), null);
  assert.equal(measureMath("\\begin{nope}x\\end{nope}", 10, true), null);
});

test("lectures: equations are typeset into the page", async () => {
  const notesMd = "Inline $O(n \\log n)$ cost.\n\n$$\nT(n) = 2T(n/2) + O(n)\n$$\n\n$$x^2$$\n";
  const buf = await buildLecturesPdf({ course, lectures: [lecture({ notesMd })], generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
  // Typeset maths is drawn as filled paths; the plain version has none.
  const plain = await buildLecturesPdf({
    course,
    lectures: [lecture({ notesMd: "Inline cost.\n\nT(n) = 2T(n/2)\n" })],
    generatedAt: new Date(2026, 8, 20),
  });
  assert.ok(buf.length > plain.length + 2000, `maths should add vector content (${buf.length} vs ${plain.length})`);
});

test("lectures: tables, quotes, rules and nested lists all render", async () => {
  const notesMd = [
    "# Heading", "", "| Term | Meaning |", "| --- | --- |", "| Cohesion | Related parts |", "",
    "## Sub", "", "- one", "  - nested", "1. first", "", "> quoted", "", "---", "",
    "**bold**, *em*, `code`, [link](https://example.com), ![pic](https://example.com/a.png)",
  ].join("\n");
  const buf = await buildLecturesPdf({ course, lectures: [lecture({ notesMd })], generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
});

test("lectures: a bundle with no course still builds", async () => {
  const buf = await buildLecturesPdf({ course: null, lectures: [lecture(), lecture({ id: "l2" })], generatedAt: new Date(2026, 8, 20) });
  assert.ok(isPdf(buf));
});


/* ── Code blocks ─────────────────────────────────────────────────────────── */

/** Render markdown the way the exports do, recording every row of text drawn and where. */
async function drawn(md: string, opts: { ensure?: boolean } = {}) {
  const { doc, done } = newDoc({ title: "t", subject: "t", createdAt: new Date(2026, 9, 1) });
  const calls: { page: number; text: string; x: number; y: number }[] = [];
  /** Vertical strokes (the quote bar), as drawn: which page, from where to where. */
  const bars: { page: number; from: number; to: number }[] = [];
  let page = 0;
  let pen = { x: 0, y: 0 };
  const moveTo = doc.moveTo.bind(doc);
  doc.moveTo = ((x: number, y: number) => { pen = { x, y }; return moveTo(x, y); }) as typeof doc.moveTo;
  const lineTo = doc.lineTo.bind(doc);
  doc.lineTo = ((x: number, y: number) => {
    if (x === pen.x && y !== pen.y) {
      const buffer = (doc as unknown as { _pageBuffer: unknown[] })._pageBuffer;
      bars.push({ page: buffer.indexOf((doc as unknown as { page: unknown }).page), from: pen.y, to: y });
    }
    return lineTo(x, y);
  }) as typeof doc.lineTo;
  const addPage = doc.addPage.bind(doc);
  doc.addPage = ((...a: Parameters<typeof addPage>) => { page++; return addPage(...a); }) as typeof doc.addPage;
  const text = doc.text.bind(doc) as (...a: unknown[]) => unknown;
  (doc as unknown as { text: (...a: unknown[]) => unknown }).text = (...a: unknown[]) => {
    const [t, x, y] = a;
    if (typeof x === "number" && typeof y === "number") calls.push({ page, text: String(t), x, y });
    return text(...a);
  };
  const style = notesStyle(doc);
  const ensure = (h: number) => { if (doc.y + h > doc.page.height - MARGIN) doc.addPage(); };
  renderMarkdown(doc, md, opts.ensure === false ? style : { ...style, ensure });
  const size = style.size * 0.86;
  const measure = (s: string) => doc.font("mono").fontSize(size).widthOfString(s);
  const measureBody = (s: string) => doc.font("body").fontSize(style.size).widthOfString(s);
  const dims = { width: doc.page.width, height: doc.page.height };
  doc.end();
  await done;
  return { calls, bars, pages: page + 1, measure, measureBody, ...dims };
}

/* ── Sovrano ───────────────────────────────────────────────────────────────── */

const sovSessions = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `s${i}`, name: i % 7 ? `Batch ${i}` : `A very long session name that would never fit in its column ${i}`,
  projectId: i % 3 ? "a" : "b", platform: i % 2 ? "SOVRANO" : "DATAANNOTATION",
  startedAt: new Date(2026, 9, 1 + (i % 28), 9), endedAt: new Date(2026, 9, 1 + (i % 28), 10),
  minutes: 45 + (i % 4) * 10, rawMinutes: 90, paidAt: i % 5 ? null : new Date(2026, 10, 1), paidCents: i % 5 ? null : 1800,
}));
const sovProjects = [{ id: "a", name: "Alpha", rateCents: 2400 }, { id: "b", name: "Beta", rateCents: null }];

test("sovrano: a work log builds, unrated projects and all", async () => {
  const buf = await buildSovranoPdf(sovSessions(6), sovProjects, { title: "Sovrano work log", generatedAt: new Date(2026, 10, 13) });
  assert.ok(isPdf(buf));
  assert.equal(pages(buf), 1);
});

test("sovrano: a long log runs onto more pages", async () => {
  const buf = await buildSovranoPdf(sovSessions(140), sovProjects, { title: "Sovrano work log", generatedAt: new Date(2026, 10, 13) });
  assert.ok(isPdf(buf));
  assert.ok(pages(buf) >= 3, `expected several pages, got ${pages(buf)}`);
});

/* ── Task lists ──────────────────────────────────────────────────────────── */

test("tasks: [ ] and [x] are read as checkboxes, anything else is plain", async () => {
  assert.deepEqual(taskItem("[ ] open"), { checked: false, text: "open" });
  assert.deepEqual(taskItem("[x] done"), { checked: true, text: "done" });
  assert.deepEqual(taskItem("[X] done"), { checked: true, text: "done" });
  assert.deepEqual(taskItem("[ ]"), { checked: false, text: "" });
  assert.deepEqual(taskItem("plain"), { checked: null, text: "plain" });
  assert.deepEqual(taskItem("[link](x) not a task"), { checked: null, text: "[link](x) not a task" });
});

test("tasks: boxes are drawn, never the raw [ ] or a bullet, at every depth", async () => {
  const r = await drawn(["- [ ] buy milk", "- [x] post letter", "  - [ ] nested one", "- plain"].join("\n"));
  const text = r.calls.map((c) => c.text).join("|");
  assert.ok(!/\[\s?\]|\[x\]/i.test(text), `raw checkbox printed: ${text}`);
  for (const w of ["buy milk", "post letter", "nested one", "plain"]) assert.ok(text.includes(w), `missing "${w}"`);
  assert.equal(r.calls.filter((c) => c.text === "•").length, 1, "only the plain item gets a bullet");
  const x = (w: string) => r.calls.find((c) => c.text.includes(w))!.x;
  assert.ok(x("nested one") > x("buy milk"), "the nested task still steps in");
});

/** A quote long enough to span pages, after enough prose to start it low on page one. */
const longQuote = (words: number) =>
  `${Array.from({ length: 38 }, (_, i) => `Line ${i} of preamble.`).join("\n\n")}\n\n> ${Array.from({ length: words }, (_, i) => `word${i}`).join(" ")}\n\nAfter.`;

/** A bar for every page the quote's text is on: the first runs from the quote's start to the foot, the rest from the top. */
function assertBarFollowsText(r: Awaited<ReturnType<typeof drawn>>, startPage: number) {
  const bars = [...r.bars].sort((a, b) => a.page - b.page);
  const foot = r.height - MARGIN;
  assert.ok(bars.length >= 2, `a quote this long spans pages, got ${bars.length} bar(s)`);
  assert.deepEqual(bars.map((b) => b.page), bars.map((_, i) => bars[0].page + i), "one bar per consecutive page");
  assert.equal(bars[0].page, startPage, "the bar starts on the page the quote starts on");
  bars.forEach((b, i) => {
    assert.ok(b.to > b.from, `bar on page ${b.page} runs backwards: ${b.from} -> ${b.to}`);
    assert.ok(b.from >= MARGIN - 1 && b.to <= foot + 1, `bar on page ${b.page} leaves the text area: ${b.from} -> ${b.to}`);
    if (i > 0) assert.ok(Math.abs(b.from - MARGIN) <= 4, `page ${b.page}'s bar should start at the top margin, not ${b.from}`);
    if (i < bars.length - 1) assert.ok(foot - b.to <= 16, `page ${b.page}'s bar should run to the foot, not ${b.to}`);
  });
}

test("quote: without page-break handling (papers, callouts) the bar follows the text onto the next page", async () => {
  const r = await drawn(longQuote(900), { ensure: false });
  assertBarFollowsText(r, 0);
});

test("quote: one taller than a page gets a bar on every page it fills", async () => {
  const r = await drawn(longQuote(3200));
  assertBarFollowsText(r, r.bars.length ? Math.min(...r.bars.map((b) => b.page)) : 0);
  assert.ok(r.bars.length >= 3);
});

test("quote: a short quote near the foot of a page moves whole, bar and all", async () => {
  const r = await drawn(longQuote(12));
  assert.equal(r.bars.length, 1);
  const quoted = r.calls.filter((c) => c.text.includes("word0"));
  assert.equal(quoted.length, 1);
  assert.equal(quoted[0].page, r.bars[0].page, "bar is on the same page as its words");
});

/* ── Lists ───────────────────────────────────────────────────────────────── */

/** A numbered list long enough to run past 10, crossing the page break among the two-digit items. */
const longList = `${Array.from({ length: 20 }, (_, i) => `Para ${i}.`).join("\n\n")}\n\n${Array.from({ length: 40 }, (_, i) => `${i + 1}. Item ${i + 1}`).join("\n")}`;

test("lists: a two-digit number is drawn whole, and its dot lines up with the single digits", async () => {
  const r = await drawn(longList);
  const marker = (n: number) => r.calls.find((c) => c.text === `${n}.`);
  for (let n = 1; n <= 40; n++) assert.ok(marker(n), `marker ${n}. drawn as one run`);
  // Single characters would mean pdfkit broke "10." a character per line.
  assert.ok(!r.calls.some((c) => c.text === "0" || c.text === "."), "no marker split into characters");
  const textX = (n: number) => r.calls.find((c) => c.text === `Item ${n}`)!.x;
  assert.equal(textX(9), textX(10), "item text doesn't shift at 10");
  const right = (n: number) => marker(n)!.x + r.measureBody(`${n}.`);
  assert.ok(Math.abs(right(9) - right(10)) < 0.5, "markers are right-aligned");
});

test("lists: a list crossing a page carries on at the top of the next, not the foot", async () => {
  const r = await drawn(longList);
  const items = r.calls.filter((c) => /^Item \d+$/.test(c.text));
  const next = items.filter((c) => c.page === 1);
  assert.ok(next.length > 0 && items.some((c) => c.page === 0), "the list spans both pages");
  assert.equal(r.pages, 2);
  assert.ok(Math.abs(next[0].y - MARGIN) <= 2, `first item on the new page sits at the top margin, not ${next[0].y}`);
  const marker = r.calls.find((c) => c.text === next[0].text.replace("Item ", "") + ".")!;
  assert.equal(marker.page, 1, "its marker came with it");
  assert.equal(marker.y, next[0].y);
});

test("lists: four levels of nesting each step in, with a marker of their own", async () => {
  const r = await drawn("- one\n  - two\n    - three\n      - four\n    - back to three");
  const at = (t: string) => r.calls.find((c) => c.text === t)!;
  const xs = ["one", "two", "three", "four"].map((t) => at(t).x);
  xs.slice(1).forEach((x, i) => assert.ok(x > xs[i], `level ${i + 2} is further in than level ${i + 1}: ${xs}`));
  assert.equal(at("back to three").x, xs[2], "coming back out lines up with its level");
  const markers = r.calls.filter((c) => c.x < xs[3] && c.text.length === 1).map((c) => c.text);
  assert.deepEqual(markers, ["•", "◦", "▪", "–", "▪"]);
});

test("lists: depth counts indent steps, whatever the step", async () => {
  const depths = (leads: string[]) => { const s: number[] = []; return leads.map((l) => listDepth(s, l)); };
  assert.deepEqual(depths(["", "  ", "    ", "      "]), [0, 1, 2, 3], "the editor's two spaces");
  assert.deepEqual(depths(["", "   ", "      "]), [0, 1, 2], "three under a number");
  assert.deepEqual(depths(["", "    ", "        ", "    ", ""]), [0, 1, 2, 1, 0], "four, and back out");
  assert.deepEqual(depths(["", "\t", "\t\t"]), [0, 1, 2], "tabs");
});

// #43: bullets directly under a numbered item are i, ii, iii, as in the editor.
test("list markers: bullets under a number count in roman numerals", async () => {
  const levels: { ordered: boolean; bullets: number }[] = [];
  const marks = ([[0, "1"], [1, null], [1, null], [2, null], [0, "2"], [1, null]] as const)
    .map(([depth, n]) => listMarker(levels, depth, n));
  assert.deepEqual(marks, ["1.", "i.", "ii.", "▪", "2.", "i."]);
  const plain: { ordered: boolean; bullets: number }[] = [];
  assert.deepEqual([0, 1].map((d) => listMarker(plain, d, null)), ["•", "◦"], "bullets under bullets are unchanged");
});

// #45: a lettered item prints its letter.
test("list markers: a letter prints as itself", async () => {
  const levels: { ordered: boolean; bullets: number }[] = [];
  assert.deepEqual(([[0, "a"], [1, null], [0, "b"]] as const).map(([d, n]) => listMarker(levels, d, n)), ["a.", "i.", "b."]);
});

const squash = (s: string) => s.replace(/\s+/g, "");

test("code: wrapping keeps a short line whole and trims what trails it", async () => {
  assert.deepEqual(wrapCode("let x = 1;", 40), ["let x = 1;"]);
  assert.deepEqual(wrapCode("let x = 1;   ", 40), ["let x = 1;"]);
  assert.deepEqual(wrapCode("", 40), [""]);
});

test("code: tabs become spaces, so indentation survives", async () => {
  assert.deepEqual(wrapCode("\t\treturn x;", 40), ["        return x;"]);
});

test("code: a long line breaks at a space and hangs under its own indent", async () => {
  const rows = wrapCode("    call(alpha, beta, gamma, delta, epsilon, zeta, eta, theta)", 30);
  assert.ok(rows.length > 1);
  for (const r of rows) assert.ok(r.length <= 30, `"${r}" is ${r.length} wide`);
  assert.ok(rows[1].startsWith("      "), "continuation hangs two in from the line's indent");
  assert.ok(!/^ {7}/.test(rows[1]), "...and no further");
  assert.equal(squash(rows.join("")), squash("    call(alpha, beta, gamma, delta, epsilon, zeta, eta, theta)"));
});

test("code: with no space to break at, a long token is cut to fit - and nothing is lost", async () => {
  const line = "x".repeat(250);
  const rows = wrapCode(line, 40);
  for (const r of rows) assert.ok(r.length <= 40);
  assert.equal(squash(rows.join("")), line);
});

test("code: a line indented past the width still terminates and still fits", async () => {
  const line = " ".repeat(60) + "deeplyNested(" + "y".repeat(100) + ")";
  const rows = wrapCode(line, 20);
  for (const r of rows) assert.ok(r.length <= 20, `"${r}"`);
  assert.equal(squash(rows.join("")), squash(line));
});

test("code: a long line wraps inside the page instead of running onto the next line", async () => {
  const long = "callSomething(" + "argument, ".repeat(40) + "last);";
  const md = ["Before.", "", "```", "first line", long, "final line", "```", "", "After."].join("\n");
  const r = await drawn(md);
  const code = r.calls.filter((c) => c.x === MARGIN + 8);
  assert.ok(code.length >= 5, `the long line should wrap onto extra rows, got ${code.length} rows`);
  for (const c of code) {
    assert.ok(c.x + r.measure(c.text) <= r.width - MARGIN, `"${c.text.slice(0, 20)}..." runs off the right margin`);
  }
  const ys = code.map((c) => `${c.page}:${c.y.toFixed(2)}`);
  assert.equal(new Set(ys).size, ys.length, "two rows drawn at the same spot - one is on top of the other");
  assert.equal(squash(code.map((c) => c.text).join("")), squash(["first line", long, "final line"].join("")), "nothing lost");
});

test("code: a block taller than a page flows across pages rather than piling up", async () => {
  const body = Array.from({ length: 140 }, (_, i) => `  step${i}(); // number ${i}`);
  const r = await drawn(["Intro.", "", "```", ...body, "```", "", "Outro."].join("\n"));
  const code = r.calls.filter((c) => c.x === MARGIN + 8);
  assert.equal(code.length, 140);
  // The old renderer made a page per line past the first: 140 rows came to ~100 pages.
  assert.ok(r.pages >= 2 && r.pages <= 5, `expected 2-5 pages, got ${r.pages}`);
  for (const c of code) {
    assert.ok(c.y >= MARGIN && c.y <= r.height - MARGIN, `row at y=${c.y} on page ${c.page} is outside the margins`);
  }
  const spots = code.map((c) => `${c.page}:${c.y.toFixed(2)}`);
  assert.equal(new Set(spots).size, spots.length, "rows overlap");
  const order = code.map((c) => Number(/number (\d+)/.exec(c.text)![1]));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "rows came out of order");
});

test("code: the page break never leaves a block's first row stranded alone", async () => {
  // Fill a page with prose so the block starts close to the foot of it.
  const prose = Array.from({ length: 44 }, (_, i) => `Paragraph ${i} of filler text.`).join("\n\n");
  const body = Array.from({ length: 12 }, (_, i) => `row${i}();`);
  const r = await drawn([prose, "", "```", ...body, "```"].join("\n"));
  const code = r.calls.filter((c) => c.x === MARGIN + 8);
  assert.equal(code.length, 12);
  const firstPage = code[0].page;
  const onFirst = code.filter((c) => c.page === firstPage).length;
  assert.ok(onFirst >= 3 || onFirst === 12, `the block opened with just ${onFirst} row(s) at the foot of a page`);
});

test("inline: code, maths and links inside bold and italic keep their own look", async () => {
  const runs = (s: string) => parseInline(s).map((r) => [r.text, r.font]);
  assert.deepEqual(runs("**the `foo` function** next"), [["the ", "bold"], ["foo", "mono"], [" function", "bold"], [" next", "body"]]);
  assert.deepEqual(runs("*it $x^2$ is*"), [["it ", "italic"], ["x^2", "maths"], [" is", "italic"]]);
  assert.deepEqual(runs("**see [docs](https://a.b)**").map(([, f]) => f), ["bold", "bold"]);
  assert.equal(parseInline("**see [docs](https://a.b)**")[1].link, "https://a.b");
  // No bold-italic face: italic inside bold stays bold.
  assert.deepEqual(runs("**very _much_ so**").map(([, f]) => f), ["bold", "bold", "bold"]);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  catch (e) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n    ${(e as Error).message}`); }
}
console.log(`\n  ${tests.length - failed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
