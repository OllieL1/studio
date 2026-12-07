import { cache } from "react";
import { db } from "./db";
import { FplError, getBootstrap, getEntry, getFixtures, getHistory, getPicks, getTransfers, type FplEntryInfo, type FplHistory } from "./fpl";
import {
  chipsRemaining, estimateFreeTransfers, sellingPrice, upcomingEvents,
  type FplBootstrap, type FplChipRule, type FplEvent, type FplFixture, type FplPick, type PlanMove,
} from "./livio/fpl";

/**
 * Everything the FPL tab's header and Team view need, gathered in one place
 * so the layout and pages ask FPL the same (cached) questions.
 */

export type FplOverview = {
  entryId: number;
  entry: FplEntryInfo;
  history: FplHistory;
  bootstrap: FplBootstrap;
  /** The current (or last finished) gameweek, and the next five to come. */
  current: FplEvent | null;
  upcoming: FplEvent[];
  freeTransfers: number;
  chipsLeft: FplChipRule[];
  fetchedAt: Date;
  stale: boolean;
};

export type FplLoad<T> = { ok: true; data: T } | { ok: false; error: string };

/** Shared by the layout and the page within one request. */
export const loadOverview = cache(async (entryId: number): Promise<FplLoad<FplOverview>> => {
  try {
    const [entry, history, bootstrap] = await Promise.all([getEntry(entryId), getHistory(entryId), getBootstrap()]);
    const events = bootstrap.data.events;
    const upcoming = upcomingEvents(events);
    const current = events.find((e) => e.isCurrent) ?? null;
    return {
      ok: true,
      data: {
        entryId,
        entry: entry.data,
        history: history.data,
        bootstrap: bootstrap.data,
        current,
        upcoming,
        freeTransfers: estimateFreeTransfers(history.data.current, history.data.chips),
        chipsLeft: chipsRemaining(bootstrap.data.chips, history.data.chips, upcoming[0]?.id ?? 39),
        fetchedAt: [entry, history, bootstrap].map((f) => f.fetchedAt).sort((a, b) => a.getTime() - b.getTime())[0],
        stale: entry.stale || history.stale || bootstrap.stale,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof FplError ? e.message : "Couldn't load your FPL team." };
  }
});

export type FplTeamData = {
  /** The squad the plan starts from: the last deadline's, or the one before a Free Hit. */
  basePicks: FplPick[];
  baseEvent: number;
  bank: number;
  /** What each squad player would sell for now, keyed by player ID. */
  sellPrices: Record<number, number>;
  fixtures: FplFixture[];
  moves: PlanMove[];
};

/** `own`: whether this is your team - only then is the saved plan loaded. */
export async function loadTeam(o: FplOverview, own: boolean): Promise<FplLoad<FplTeamData>> {
  const last = o.current?.id ?? o.entry.currentEvent;
  if (!last) return { ok: false, error: "Your team has no picks yet - check back after the first deadline." };
  try {
    let picks = await getPicks(o.entryId, last);
    // A Free Hit squad lasts one week; the next deadline starts from the one before.
    if (picks.data.chip === "freehit" && last > 1) picks = await getPicks(o.entryId, last - 1);
    const [fixtures, transfers] = await Promise.all([getFixtures(), getTransfers(o.entryId)]);

    const freeHitGws = o.history.chips.filter((c) => c.name === "freehit").map((c) => c.event);
    const byId = new Map(o.bootstrap.players.map((p) => [p.id, p]));
    const sellPrices: Record<number, number> = {};
    for (const pick of picks.data.picks) {
      const player = byId.get(pick.element);
      if (player) sellPrices[pick.element] = sellingPrice(player, transfers.data, freeHitGws);
    }
    // The bank after the last week that wasn't a Free Hit.
    const bank = o.history.current.find((h) => h.event === picks.data.event)?.bank ?? picks.data.bank;

    const first = o.upcoming[0]?.id ?? 39;
    const moves = own ? await planMoves(o.upcoming[0]?.id) : [];

    return {
      ok: true,
      data: {
        basePicks: picks.data.picks,
        baseEvent: picks.data.event,
        bank,
        sellPrices,
        // Every game left, for the drawer's fixture list; the pitch only reads the planned weeks.
        fixtures: fixtures.data.filter((f) => f.event != null && f.event >= first),
        moves,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof FplError ? e.message : "Couldn't load your squad." };
  }
}

/** The saved plan, after clearing moves for deadlines that have passed. */
async function planMoves(nextGw: number | undefined): Promise<PlanMove[]> {
  if (nextGw) await db.fplPlanMove.deleteMany({ where: { gw: { lt: nextGw } } });
  const rows = await db.fplPlanMove.findMany({ orderBy: [{ gw: "asc" }, { createdAt: "asc" }] });
  return rows.map(({ id, gw, kind, outId, inId }) => ({ id, gw, kind: kind as PlanMove["kind"], outId, inId }));
}
