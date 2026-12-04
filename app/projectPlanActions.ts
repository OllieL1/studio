"use server";

/**
 * Saving the project plan (/project, Plan tab). An entry that has become a
 * task is edited through the task's own actions, so its calendar event and
 * every other page follow.
 */
import { revalidatePath } from "next/cache";
import { updateTask } from "@/app/actions";
import { db } from "@/lib/db";
import { parseLocalDate, toISODate } from "@/lib/dates";
import { taskEditFor, type PlanEntry, type PlanEpic } from "@/lib/projectPlan";
import { createPlanTasks } from "@/lib/projectPlanData";

export type PlanResult = { ok: true; warning?: string | null } | { ok: false; error: string };
export type EntryInput = Pick<PlanEntry, "id" | "title" | "start" | "end" | "epicId">;

function refresh() {
  revalidatePath("/", "layout");
}

const isDate = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && toISODate(parseLocalDate(iso)) === iso;

function problemWith(entry: EntryInput): string | null {
  if (!entry.title.trim()) return "Give it a name.";
  if (!isDate(entry.start) || !isDate(entry.end)) return "Those dates aren't valid.";
  if (entry.end < entry.start) return "It ends before it starts.";
  return null;
}

/** Add an entry, or change one. The id is made in the browser, so it's the same on both sides from the start. */
export async function saveEntry(input: EntryInput): Promise<PlanResult> {
  return saveEntries([input]);
}

/** Several at once - moving an epic moves everything in it. */
export async function saveEntries(inputs: EntryInput[]): Promise<PlanResult> {
  for (const input of inputs) {
    const error = problemWith(input);
    if (error) return { ok: false, error };
  }

  let warning: string | null = null;
  for (const input of inputs) {
    const title = input.title.trim().slice(0, 200);
    const data = { title, startsOn: input.start, endsOn: input.end, epicId: input.epicId };
    const entry = await db.projectPlanEntry.upsert({
      where: { id: input.id },
      create: { id: input.id, ...data },
      update: data,
      include: { task: true },
    });
    if (!entry.task) continue;
    const edit = taskEditFor(entry.task, { title, start: input.start, end: input.end });
    if (Object.keys(edit).length === 0) continue;
    const result = await updateTask(entry.task.id, edit);
    if (!result.ok) { refresh(); return result; }
    warning = result.calendarWarning ?? warning;
  }
  refresh();
  return { ok: true, warning };
}

/** Take an entry off the plan. A draft just goes; a task is cancelled, which keeps its time and notes. */
export async function removeEntry(id: string): Promise<PlanResult> {
  const entry = await db.projectPlanEntry.findUnique({ where: { id } });
  if (entry?.taskId) return updateTask(entry.taskId, { cancelled: true });
  await db.projectPlanEntry.deleteMany({ where: { id } });
  refresh();
  return { ok: true };
}

/** Undo a removal. */
export async function restoreEntry(input: EntryInput): Promise<PlanResult> {
  const entry = await db.projectPlanEntry.findUnique({ where: { id: input.id } });
  if (entry?.taskId) return updateTask(entry.taskId, { cancelled: false });
  return saveEntry(input);
}

/** Add an epic, or rename one. A number is given once and never changes. */
export async function saveEpic(input: PlanEpic): Promise<PlanResult> {
  const title = input.title.trim().slice(0, 120);
  if (!title) return { ok: false, error: "Give the epic a name." };
  if (!isDate(input.start)) return { ok: false, error: "That date isn't valid." };
  await db.projectEpic.upsert({
    where: { id: input.id },
    create: { id: input.id, number: input.number, title, startsOn: input.start },
    update: { title, startsOn: input.start },
  });
  refresh();
  return { ok: true };
}

/** Remove an epic. Its entries stay on the plan, in no epic. */
export async function removeEpic(id: string): Promise<PlanResult> {
  await db.projectEpic.deleteMany({ where: { id } });
  refresh();
  return { ok: true };
}

/** Undo removing an epic, with the entries that were in it. */
export async function restoreEpic(epic: PlanEpic, entryIds: string[]): Promise<PlanResult> {
  const saved = await saveEpic(epic);
  if (!saved.ok) return saved;
  await db.projectPlanEntry.updateMany({ where: { id: { in: entryIds } }, data: { epicId: epic.id } });
  refresh();
  return saved;
}

export async function createTasks(): Promise<{ ok: true; created: number } | { ok: false; error: string }> {
  const course = await db.course.findFirst({ where: { isProject: true }, select: { id: true } });
  if (!course) return { ok: false, error: "No project course found." };
  const created = await createPlanTasks(db, course.id);
  refresh();
  return { ok: true, created };
}
