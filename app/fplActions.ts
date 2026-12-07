"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { clearFplCache, FPL_VIEW_COOKIE, FplError, getEntry, getFplEntryId, getPlayerSummary } from "@/lib/fpl";
import type { PlanKind } from "@/lib/livio/fpl";

const KINDS: PlanKind[] = ["transfer", "swap", "captain", "vice"];

/**
 * FPL mutations - all of them Livio's own records. Nothing here writes to
 * FPL: the planner's moves are a sketch, made for real in the FPL app.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function refresh() {
  revalidatePath("/livio/fpl", "layout");
}

/** A bare team ID or a pasted link like fantasy.premierleague.com/entry/165213/event/14. */
function parseEntryId(raw: string): number | null {
  const id = Number(raw.trim().match(/entry\/(\d+)/)?.[1] ?? raw.trim());
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function saveFplEntryId(raw: string): Promise<Result<{ name: string }>> {
  const id = parseEntryId(raw);
  if (!id) return { ok: false, error: "That isn't a team ID - it's the number after /entry/ in your FPL points link." };
  let name: string;
  try {
    name = (await getEntry(id)).data.name;
  } catch (e) {
    return { ok: false, error: e instanceof FplError ? e.message : "Couldn't check that team." };
  }
  const previous = await db.fplEntry.findUnique({ where: { id: "singleton" } });
  await db.fplEntry.upsert({ where: { id: "singleton" }, create: { id: "singleton", entryId: id }, update: { entryId: id } });
  // A plan made for another team means nothing for this one.
  if (previous && previous.entryId !== id) await db.fplPlanMove.deleteMany();
  refresh();
  revalidatePath("/livio/preferences");
  return { ok: true, name };
}

/**
 * Look at someone else's team in the FPL tab. Your own team ID and plan stay
 * as they are; this only lasts until you go back to yours.
 */
export async function viewFplTeam(raw: string): Promise<Result<{ name: string }>> {
  const id = parseEntryId(raw);
  if (!id) return { ok: false, error: "Enter a team ID, or paste their points link." };
  let name: string;
  try {
    name = (await getEntry(id)).data.name;
  } catch (e) {
    return { ok: false, error: e instanceof FplError ? e.message : "Couldn't find that team." };
  }
  const jar = await cookies();
  if (id === (await getFplEntryId())) jar.delete(FPL_VIEW_COOKIE);
  else jar.set(FPL_VIEW_COOKIE, String(id), { path: "/", httpOnly: true, sameSite: "lax" });
  refresh();
  return { ok: true, name };
}

/** Back to your own team. */
export async function viewMyFplTeam(): Promise<void> {
  (await cookies()).delete(FPL_VIEW_COOKIE);
  refresh();
}

export async function forgetFplEntry(): Promise<void> {
  await db.fplEntry.deleteMany();
  await db.fplPlanMove.deleteMany();
  refresh();
  revalidatePath("/livio/preferences");
}

/**
 * Plan a change from `gw` on. The page checks the rules before offering a
 * player; this only guards the shape, since the plan is re-checked against
 * the squad every time it's shown.
 */
export async function addPlanMove(gw: number, kind: PlanKind, outId: number, inId: number): Promise<Result<{ id: string }>> {
  if (!KINDS.includes(kind)) return { ok: false, error: "That change doesn't look right." };
  const armband = kind === "captain" || kind === "vice";
  if (![gw, inId].every((n) => Number.isInteger(n) && n > 0) || (!armband && !(Number.isInteger(outId) && outId > 0))) {
    return { ok: false, error: "That change doesn't look right." };
  }
  if (outId === inId) return { ok: false, error: "That's the same player." };
  const row = await db.fplPlanMove.create({ data: { gw, kind, outId: armband ? 0 : outId, inId } });
  refresh();
  return { ok: true, id: row.id };
}

/**
 * Take a planned move back. Moves in later weeks that only make sense
 * because of it (selling the player it bought) go with it.
 */
export async function removePlanMove(id: string): Promise<void> {
  const move = await db.fplPlanMove.findUnique({ where: { id } });
  if (!move) return;
  if (move.kind !== "transfer") {
    await db.fplPlanMove.delete({ where: { id } });
    refresh();
    return;
  }
  const later = await db.fplPlanMove.findMany({ where: { gw: { gte: move.gw }, id: { not: id } } });
  const dependent = new Set<string>();
  const boughtBy = new Set([move.inId]);
  for (const m of later.sort((a, b) => a.gw - b.gw || a.createdAt.getTime() - b.createdAt.getTime())) {
    if (m.createdAt < move.createdAt && m.gw === move.gw) continue;
    // A later change that sells, subs or captains a player this one bought goes too.
    if (boughtBy.has(m.outId) || (m.kind !== "transfer" && boughtBy.has(m.inId))) {
      dependent.add(m.id);
      if (m.kind === "transfer") boughtBy.add(m.inId);
    }
  }
  await db.fplPlanMove.deleteMany({ where: { id: { in: [id, ...dependent] } } });
  refresh();
}

/** Clear the plan for one gameweek and everything after it, or all of it. */
export async function resetPlan(fromGw?: number): Promise<void> {
  await db.fplPlanMove.deleteMany({ where: fromGw ? { gw: { gte: fromGw } } : {} });
  refresh();
}

export async function refreshFpl(): Promise<void> {
  await clearFplCache();
  refresh();
}

/** A player's recent gameweeks, for the drawer - fetched when it opens, not for all 700. */
export async function fplPlayerRecent(playerId: number) {
  if (!Number.isInteger(playerId) || playerId <= 0) return null;
  try {
    return (await getPlayerSummary(playerId)).data;
  } catch {
    return null;
  }
}
