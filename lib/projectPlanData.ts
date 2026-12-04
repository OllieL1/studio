/**
 * The project plan's database side: loading it, and making its drafts into
 * tasks. Kept out of the server actions (app/projectPlanActions.ts) so it can
 * be tested without a request.
 */
import { db, type Db } from "./db";
import { parseLocalDate, toISODate } from "./dates";
import { isTaskDone } from "./progress";
import { taskSpan, type PlanEntry, type PlanEpic, type PlanMeeting } from "./projectPlan";

export type ProjectPlan = { entries: PlanEntry[]; epics: PlanEpic[]; meetings: PlanMeeting[]; today: string };

export async function getProjectPlan(): Promise<ProjectPlan> {
  const [rows, epics, meetings] = await Promise.all([
    db.projectPlanEntry.findMany({
      // Cancelling a task takes it off the plan; bringing it back returns it.
      where: { OR: [{ taskId: null }, { task: { is: { cancelled: false } } }] },
      include: { task: { include: { items: { select: { doneAt: true } } } } },
    }),
    db.projectEpic.findMany({ orderBy: { number: "asc" } }),
    db.meeting.findMany({ orderBy: { startAt: "asc" }, select: { id: true, title: true, startAt: true } }),
  ]);

  return {
    entries: rows.map(({ task, ...row }) => {
      const own = { start: row.startsOn, end: row.endsOn };
      return {
        id: row.id,
        epicId: row.epicId,
        taskId: row.taskId,
        title: task?.title ?? row.title,
        done: task ? isTaskDone(task) : false,
        ...(task ? taskSpan(task, own) : own),
      };
    }),
    epics: epics.map((e) => ({ id: e.id, number: e.number, title: e.title, start: e.startsOn })),
    meetings: meetings.map((m) => ({ id: m.id, title: m.title, date: toISODate(m.startAt) })),
    today: toISODate(new Date()),
  };
}

/**
 * Make every draft into a project task, all or none. A draft that gained a
 * task in the meantime fails the `taskId: null` check rather than getting a
 * second one.
 */
export async function createPlanTasks(client: Db, courseId: string): Promise<number> {
  const drafts = await client.projectPlanEntry.findMany({ where: { taskId: null } });
  await client.$transaction(drafts.map((draft) => {
    const dueAt = parseLocalDate(draft.endsOn);
    dueAt.setHours(23, 59);
    return client.projectPlanEntry.update({
      where: { id: draft.id, AND: [{ taskId: null }] },
      data: {
        task: { create: { courseId, title: draft.title, kind: "OTHER", startsAt: parseLocalDate(draft.startsOn), dueAt } },
      },
    });
  }));
  return drafts.length;
}
