/**
 * The project plan: reading typed lines, the week-by-week list, the Gantt, and
 * turning drafts into tasks (against the dev database, inside a throwaway
 * course that's removed afterwards).
 */
import assert from "node:assert/strict";
import { db } from "../lib/db";
import {
  buildRows, daysLate, fmtSpan, ganttGroups, ganttRange, milestonesCrossed, parseLine, readDate, resolveSpan,
  stops, summariseEpic, taskEditFor, taskSpan, todayKey, weekJump, type PlanEntry, type PlanEpic,
} from "../lib/projectPlan";
import { createPlanTasks } from "../lib/projectPlanData";
import { buildTaskPatch } from "../lib/taskEdit";

const tests: [string, () => void | Promise<void>][] = [];
const test = (name: string, run: () => void | Promise<void>) => tests.push([name, run]);

const TODAY = "2026-12-03"; // a Thursday
const EPICS: PlanEpic[] = [
  { id: "core", number: 1, title: "Core engine", start: "2026-12-07" },
  { id: "study", number: 2, title: "Study", start: "2027-01-18" },
];
const entry = (id: string, start: string, end: string, more: Partial<PlanEntry> = {}): PlanEntry =>
  ({ id, title: id, start, end, epicId: null, taskId: null, done: false, ...more });
const build = (entries: PlanEntry[], more: Partial<Parameters<typeof buildRows>[0]> = {}) =>
  buildRows({ entries, epics: [], meetings: [], today: TODAY, showDone: false, keep: new Set(), ...more });

/* ── Typing ── */

test("a date range comes out of the title, however it's spaced", () => {
  for (const line of ["Diff parser 11/11 - 14/11", "Diff parser 11/11-14/11", "diff parser 11-14/11", "11/11 to 14/11 diff parser"]) {
    const p = parseLine(line, EPICS);
    assert.deepEqual([p.title, p.start, p.end], ["Diff parser", "2026-11-11", "2026-11-14"], line);
  }
});

test("the year is the one the project runs through", () => {
  assert.equal(readDate("11/11"), "2026-11-11");
  assert.equal(readDate("13/1"), "2027-01-13");
  assert.equal(readDate("1/2/27"), "2027-02-01");
  assert.equal(readDate("31/02"), null);
  const p = parseLine("Over new year 28/12 - 03/01", EPICS);
  assert.deepEqual([p.start, p.end, p.backwards], ["2026-12-28", "2027-01-03", false]);
});

test("a range the wrong way round is flagged", () => {
  assert.equal(parseLine("Oops 14/12 - 11/12", EPICS).backwards, true);
});

test("lengths, and numbers that aren't dates", () => {
  assert.equal(parseLine("Write up 3d", EPICS).days, 3);
  assert.equal(parseLine("Write up 2 weeks", EPICS).days, 14);
  const p = parseLine("Test 20 PRs", EPICS);
  assert.deepEqual([p.title, p.start, p.days], ["Test 20 PRs", null, null]);
});

test("epic makes an epic; #1 puts a task in one; an unknown number stays in the title", () => {
  assert.deepEqual([parseLine("epic core engine", EPICS).kind, parseLine("epic core engine", EPICS).title], ["epic", "Core engine"]);
  assert.equal(parseLine("An epic refactor", EPICS).kind, "task");
  const p = parseLine("#1 Diff parser 11/12", EPICS);
  assert.deepEqual([p.epicId, p.title], ["core", "Diff parser"]);
  const unknown = parseLine("Fix #7", EPICS);
  assert.deepEqual([unknown.epicId, unknown.unknownEpic, unknown.title], [null, 7, "Fix #7"]);
});

test("with no dates it follows the entry above, or leads up to the one below", () => {
  const span = { start: "2026-12-07", end: "2026-12-09" };
  const none = { start: null, end: null, days: null };
  assert.deepEqual(resolveSpan(none, { span, direction: "below" }), { start: "2026-12-10", end: "2026-12-10" });
  assert.deepEqual(resolveSpan({ ...none, days: 3 }, { span, direction: "above" }), { start: "2026-12-04", end: "2026-12-06" });
  assert.deepEqual(resolveSpan({ ...none, days: 7 }, { day: "2026-12-14" }), { start: "2026-12-14", end: "2026-12-20" });
  assert.deepEqual(resolveSpan({ start: "2026-12-11", end: null, days: 3 }, { day: TODAY }), { start: "2026-12-11", end: "2026-12-13" });
});

test("running past a deadline is noticed, finishing on it isn't", () => {
  assert.deepEqual(milestonesCrossed({ start: "2027-01-11", end: "2027-01-13" }), []);
  assert.deepEqual(milestonesCrossed({ start: "2027-01-11", end: "2027-01-14" }).map((m) => m.date), ["2027-01-13"]);
});

/* ── The list ── */

test("an empty plan has a line per week and both deadlines, with one pointer a week", () => {
  const { rows } = build([]);
  assert.equal(rows[0].week, "2026-11-30");
  assert.equal(rows.filter((r) => r.type === "week").length, 17);
  assert.deepEqual(rows.filter((r) => r.type === "milestone").map((r) => r.date), ["2027-01-13", "2027-03-26"]);
  const pointers = rows.filter((r) => r.startsWeek).map((r) => r.week);
  assert.equal(new Set(pointers).size, pointers.length);
  assert.equal(pointers.length, 17);
});

test("rows are in date order and a week with work in it has no empty line", () => {
  const { rows } = build([entry("b", "2026-12-09", "2026-12-11"), entry("a", "2026-12-07", "2026-12-08")]);
  const week = rows.filter((r) => r.week === "2026-12-07");
  assert.deepEqual(week.map((r) => r.key), ["entry-a", "entry-b"]);
});

test("late means unticked and past its last day", () => {
  assert.equal(daysLate(entry("a", "2026-11-30", "2026-12-03"), TODAY), 0);
  assert.equal(daysLate(entry("a", "2026-11-30", "2026-12-01"), TODAY), 2);
  assert.equal(daysLate(entry("a", "2026-11-30", "2026-12-01", { done: true }), TODAY), 0);
});

test("finished work from past weeks folds away, but late work never does", () => {
  const entries = [
    entry("done", "2026-11-16", "2026-11-18", { done: true, taskId: "t" }),
    entry("late", "2026-11-16", "2026-11-18"),
    entry("thisWeek", "2026-11-30", "2026-12-01", { done: true, taskId: "u" }),
  ];
  const { rows, folded } = build(entries);
  assert.equal(folded, 1);
  assert.deepEqual(rows.flatMap((r) => (r.type === "entry" ? [r.entry.id] : [])), ["late", "thisWeek"]);
  assert.equal(build(entries, { keep: new Set(["done"]) }).folded, 0);
  assert.equal(build(entries, { showDone: true }).rows[0].week, "2026-11-16");
});

test("a meeting sits beside what had started by then, in its own week", () => {
  const meetings = [{ id: "m1", title: "Supervisor meeting", date: "2026-12-08" }, { id: "m2", title: "Supervisor meeting", date: "2026-12-15" }];
  const { rows } = build([entry("a", "2026-12-07", "2026-12-11"), entry("b", "2026-12-09", "2026-12-11")], { meetings });
  assert.deepEqual(rows.find((r) => r.key === "entry-a")!.meetings.map((m) => m.id), ["m1"]);
  assert.deepEqual(rows.find((r) => r.key === "week-2026-12-14")!.meetings.map((m) => m.id), ["m2"]);
});

test("an epic takes its dates and progress from its work and leads it in the list", () => {
  const entries = [
    entry("a", "2026-12-09", "2026-12-11", { epicId: "core", done: true, taskId: "t" }),
    entry("b", "2026-12-14", "2026-12-18", { epicId: "core" }),
  ];
  const s = summariseEpic(EPICS[0], entries, TODAY);
  assert.deepEqual([fmtSpan(s.span), s.done, s.total], ["09/12 - 18/12", 1, 2]);
  const { rows } = build(entries, { epics: EPICS });
  assert.deepEqual(rows.filter((r) => r.week === "2026-12-07").map((r) => r.key), ["epic-core", "entry-a"]);
  // The empty one waits where it was made.
  assert.equal(rows.find((r) => r.key === "epic-study")!.week, "2027-01-18");
});

test("left and right move a week, and the arrows skip the deadline bands", () => {
  const { rows } = build([entry("a", "2026-12-07", "2026-12-08")]);
  assert.equal(weekJump(rows, "entry-a", 1), "week-2026-12-14");
  assert.equal(weekJump(rows, "entry-a", -1), "week-2026-11-30");
  assert.equal(weekJump(rows, "week-2026-11-30", -1), "week-2026-11-30");
  assert.ok(!stops(rows).some((r) => r.key.startsWith("milestone")));
});

test("it opens on the work under way today", () => {
  const entries = [entry("late", "2026-11-16", "2026-11-18"), entry("now", "2026-12-01", "2026-12-04")];
  assert.equal(todayKey(build(entries).rows, TODAY), "entry-now");
  assert.equal(todayKey(build([]).rows, TODAY), "week-2026-11-30");
});

/* ── Gantt ── */

test("every entry has one row in the Gantt, under its epic, inside the range", () => {
  const entries = [
    entry("a", "2026-11-11", "2026-12-20", { epicId: "core" }), entry("b", "2026-11-11", "2026-12-20", { epicId: "core" }), entry("c", "2026-12-01", "2027-04-02"),
  ];
  const groups = ganttGroups(entries, EPICS, TODAY);
  assert.deepEqual(groups.map((g) => [g.epic?.number ?? null, g.entries.map((e) => e.id)]), [[1, ["a", "b"]], [null, ["c"]]]);
  const range = ganttRange(entries, TODAY);
  assert.equal(range.from, "2026-11-09");
  assert.equal(range.days, 147); // to Sunday 4 April
});

/* ── Tasks ── */

test("a task's dates show on the plan, and clearing them falls back to the plan's", () => {
  const own = { start: "2026-12-07", end: "2026-12-08" };
  assert.deepEqual(taskSpan({ title: "", startsAt: new Date(2026, 11, 9), dueAt: new Date(2026, 11, 11, 11) }, own), { start: "2026-12-09", end: "2026-12-11" });
  assert.deepEqual(taskSpan({ title: "", startsAt: null, dueAt: new Date(2026, 11, 11, 23, 59) }, own), { start: "2026-12-11", end: "2026-12-11" });
  assert.deepEqual(taskSpan({ title: "", startsAt: null, dueAt: null }, own), own);
});

test("editing a line only sends what changed, so a task due at a meeting keeps its time", () => {
  const task = { title: "Prep", startsAt: new Date(2026, 11, 7), dueAt: new Date(2026, 11, 8, 11), startMin: null, endMin: null };
  assert.deepEqual(taskEditFor(task, { title: "Prep", start: "2026-12-07", end: "2026-12-08" }), {});
  const edit = taskEditFor(task, { title: "Prep", start: "2026-12-14", end: "2026-12-16" });
  const built = buildTaskPatch(task, edit);
  assert.ok(built.ok);
  assert.equal(built.patch.dueAt!.getDate(), 16);
  assert.equal(built.patch.startsAt!.getDate(), 14);
});

test("drafts become tasks once, with their dates, and deleting the task clears its line", async () => {
  // createPlanTasks takes every draft, so real ones in the dev database would be swept up.
  if (await db.projectPlanEntry.count({ where: { taskId: null } })) {
    console.log("    (skipped: the dev database has drafts of its own)");
    return;
  }
  const course = await db.course.create({ data: { code: "TEST-PLAN", name: "Plan test", shortName: "PLT", colour: "#000000" } });
  try {
    await db.projectPlanEntry.create({ data: { id: "test-plan-1", title: "Diff parser", startsOn: "2099-12-07", endsOn: "2099-12-09" } });
    assert.equal(await createPlanTasks(db, course.id), 1);
    assert.equal(await createPlanTasks(db, course.id), 0);
    const tasks = await db.task.findMany({ where: { courseId: course.id }, include: { planEntry: true } });
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].planEntry?.id, "test-plan-1");
    assert.deepEqual(taskSpan(tasks[0], { start: "", end: "" }), { start: "2099-12-07", end: "2099-12-09" });
    await db.task.delete({ where: { id: tasks[0].id } });
    assert.equal(await db.projectPlanEntry.count({ where: { id: "test-plan-1" } }), 0);
  } finally {
    await db.projectPlanEntry.deleteMany({ where: { id: "test-plan-1" } });
    await db.course.delete({ where: { id: course.id } });
  }
});

async function main() {
  let failed = 0;
  for (const [name, run] of tests) {
    try { await run(); console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
    catch (e) { failed++; console.log(`  \x1b[31m✗\x1b[0m ${name}\n    ${(e as Error).message}`); }
  }
  console.log(`\n  ${tests.length - failed} passed, ${failed} failed`);
  await db.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}
void main();
