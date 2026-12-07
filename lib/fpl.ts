import { cache } from "react";
import { cookies } from "next/headers";
import { db } from "./db";
import type {
  FplBootstrap, FplChipPlay, FplFixture, FplGwHistory, FplPick, FplPlayer, FplTransfer, Position,
} from "./livio/fpl";

/**
 * Fantasy Premier League - read-only, from the public API.
 *
 * Only endpoints that need no login are used: the team as it stood at the
 * last deadline, its history and transfers, leagues and fixtures. The live,
 * pending team (/my-team/) wants FPL's session cookie, which Livio doesn't
 * keep; the planner stands in for it.
 *
 * Like GitHub (lib/github.ts), every answer is kept in FplCache:
 *  - inside `maxAge` it's served without touching the network;
 *  - with no network, or FPL down (it is, for an hour or so as each
 *    gameweek's scores are finalised), the last answer is served as stale.
 * Answers are trimmed before they're stored: bootstrap-static is 1.8 MB raw
 * and well under a tenth of that once only the fields used are kept.
 */

const API = "https://fantasy.premierleague.com/api";
const TIMEOUT_MS = 8000;

export type FplFetched<T> = { data: T; fetchedAt: Date; stale: boolean };

export class FplError extends Error {
  constructor(
    public kind: "not-found" | "offline" | "other",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Bumped whenever a trimmed shape gains or loses a field, so answers cached in
 * the old shape are never read as the new one.
 */
const SHAPE = "v2";

const inflight = new Map<string, Promise<FplFetched<unknown>>>();
/** Parsed answers, so a big body isn't re-parsed on every request. */
const parsed = new Map<string, { fetchedAt: number; data: unknown }>();

async function fpl<T>(path: string, maxAge: number, trim: (raw: never) => T): Promise<FplFetched<T>> {
  const key = `${SHAPE}:${path}`;
  const pending = inflight.get(path);
  if (pending) return pending as Promise<FplFetched<T>>;

  const run = (async (): Promise<FplFetched<T>> => {
    const cached = await db.fplCache.findUnique({ where: { key } });
    const fromCache = (stale: boolean): FplFetched<T> => {
      const at = cached!.fetchedAt.getTime();
      const memo = parsed.get(path);
      const data = memo && memo.fetchedAt === at ? (memo.data as T) : (JSON.parse(cached!.body) as T);
      parsed.set(path, { fetchedAt: at, data });
      return { data, fetchedAt: cached!.fetchedAt, stale };
    };
    if (cached && Date.now() - cached.fetchedAt.getTime() < maxAge * 1000) return fromCache(false);

    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      if (cached) return fromCache(true);
      throw new FplError("offline", "Couldn't reach Fantasy Premier League.");
    }
    if (!res.ok) {
      if (res.status === 404) throw new FplError("not-found", "FPL doesn't know that team or league.");
      // FPL answers 503 "The game is being updated" while it finalises a week.
      if (cached) return fromCache(true);
      throw new FplError("other", res.status === 503 ? "FPL is updating - try again shortly." : `FPL answered ${res.status}.`);
    }

    let data: T;
    try {
      data = trim((await res.json()) as never);
    } catch {
      if (cached) return fromCache(true);
      throw new FplError("other", "FPL sent something unreadable.");
    }
    const fetchedAt = new Date();
    const body = JSON.stringify(data);
    await db.fplCache.upsert({ where: { key }, create: { key, body, fetchedAt }, update: { body, fetchedAt } });
    parsed.set(path, { fetchedAt: fetchedAt.getTime(), data });
    return { data, fetchedAt, stale: false };
  })();

  inflight.set(path, run);
  try {
    return await run;
  } finally {
    inflight.delete(path);
  }
}

/** Forget everything, so the next load asks FPL afresh. */
export async function clearFplCache(): Promise<void> {
  parsed.clear();
  await db.fplCache.deleteMany();
}

/* ── Raw shapes (only what's read) ──────────────────────────────────────── */

type Raw = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

/* ── Endpoints ───────────────────────────────────────────────────────────── */

export function getBootstrap() {
  return fpl<FplBootstrap>("/bootstrap-static/", 15 * 60, (raw: {
    elements: Raw[]; teams: Raw[]; events: Raw[]; chips: Raw[]; total_players: number;
  }) => ({
    players: raw.elements.map((e): FplPlayer => ({
      id: num(e.id),
      webName: String(e.web_name),
      fullName: `${e.first_name} ${e.second_name}`,
      team: num(e.team),
      position: num(e.element_type) as Position,
      cost: num(e.now_cost),
      costChangeStart: num(e.cost_change_start),
      costChangeEvent: num(e.cost_change_event),
      status: String(e.status),
      chance: e.chance_of_playing_next_round == null ? null : num(e.chance_of_playing_next_round),
      news: String(e.news ?? ""),
      form: num(e.form),
      totalPoints: num(e.total_points),
      eventPoints: num(e.event_points),
      pointsPerGame: num(e.points_per_game),
      selectedBy: num(e.selected_by_percent),
      minutes: num(e.minutes),
      goals: num(e.goals_scored),
      assists: num(e.assists),
      cleanSheets: num(e.clean_sheets),
      xg: num(e.expected_goals),
      xa: num(e.expected_assists),
      epNext: num(e.ep_next),
      defcon: num(e.defensive_contribution),
      defconPer90: num(e.defensive_contribution_per_90),
      saves: num(e.saves),
      price: {
        progress: num(e.price_change_percent),
        hourly: num(e.price_change_hourly_rate),
        projections: ((e.price_change_projections as Raw[] | null) ?? []).map((p) => ({
          offset: num(p.offset),
          progress: num(p.projected_percent),
          likelihood: num(p.likelihood),
        })),
        lockedUntil: e.price_change_locked_until == null ? null : String(e.price_change_locked_until),
      },
      netTransfers: num(e.transfers_in_event) - num(e.transfers_out_event),
    })),
    teams: raw.teams.map((t) => ({ id: num(t.id), name: String(t.name), short: String(t.short_name) })),
    events: raw.events.map((e) => ({
      id: num(e.id),
      name: String(e.name),
      deadline: String(e.deadline_time),
      finished: !!e.finished,
      isCurrent: !!e.is_current,
      isNext: !!e.is_next,
      average: e.average_entry_score == null ? null : num(e.average_entry_score),
      highest: e.highest_score == null ? null : num(e.highest_score),
    })),
    chips: raw.chips.map((c) => ({ name: String(c.name), startEvent: num(c.start_event), stopEvent: num(c.stop_event) })),
    totalManagers: num(raw.total_players),
  }));
}

export function getFixtures() {
  return fpl<FplFixture[]>("/fixtures/", 60 * 60, (raw: Raw[]) =>
    raw.map((f) => ({
      id: num(f.id),
      event: f.event == null ? null : num(f.event),
      kickoff: f.kickoff_time == null ? null : String(f.kickoff_time),
      home: num(f.team_h),
      away: num(f.team_a),
      homeScore: f.team_h_score == null ? null : num(f.team_h_score),
      awayScore: f.team_a_score == null ? null : num(f.team_a_score),
      homeDifficulty: num(f.team_h_difficulty),
      awayDifficulty: num(f.team_a_difficulty),
      finished: !!f.finished,
    })),
  );
}

export type FplLeagueRef = { id: number; name: string; rank: number | null; lastRank: number | null; size: number | null; system: boolean };

export type FplEntryInfo = {
  id: number;
  name: string;
  manager: string;
  currentEvent: number | null;
  overallPoints: number;
  overallRank: number | null;
  eventPoints: number;
  leagues: FplLeagueRef[];
};

export function getEntry(entryId: number) {
  return fpl<FplEntryInfo>(`/entry/${entryId}/`, 10 * 60, (raw: Raw & { leagues: { classic: Raw[] } }) => ({
    id: num(raw.id),
    name: String(raw.name),
    manager: `${raw.player_first_name} ${raw.player_last_name}`,
    currentEvent: raw.current_event == null ? null : num(raw.current_event),
    overallPoints: num(raw.summary_overall_points),
    overallRank: raw.summary_overall_rank == null ? null : num(raw.summary_overall_rank),
    eventPoints: num(raw.summary_event_points),
    leagues: raw.leagues.classic.map((l) => ({
      id: num(l.id),
      name: String(l.name),
      rank: l.entry_rank == null ? null : num(l.entry_rank),
      lastRank: l.entry_last_rank == null ? null : num(l.entry_last_rank),
      size: l.rank_count == null ? null : num(l.rank_count),
      // "s" leagues are FPL's own (Overall, your country, the broadcasters').
      system: l.league_type === "s",
    })),
  }));
}

export type FplHistory = {
  current: FplGwHistory[];
  chips: FplChipPlay[];
  past: { season: string; points: number; rank: number; topPct: number | null }[];
};

export function getHistory(entryId: number) {
  return fpl<FplHistory>(`/entry/${entryId}/history/`, 10 * 60, (raw: { current: Raw[]; chips: Raw[]; past: Raw[] }) => ({
    current: raw.current.map((h) => ({
      event: num(h.event),
      points: num(h.points),
      totalPoints: num(h.total_points),
      rank: h.rank == null ? null : num(h.rank),
      overallRank: h.overall_rank == null ? null : num(h.overall_rank),
      bank: num(h.bank),
      value: num(h.value),
      transfers: num(h.event_transfers),
      transfersCost: num(h.event_transfers_cost),
      benchPoints: num(h.points_on_bench),
    })),
    chips: raw.chips.map((c) => ({ name: String(c.name), event: num(c.event) })),
    past: raw.past.map((p) => ({
      season: String(p.season_name),
      points: num(p.total_points),
      rank: num(p.rank),
      topPct: p.rank_percentage == null ? null : num(p.rank_percentage),
    })),
  }));
}

export function getTransfers(entryId: number) {
  return fpl<FplTransfer[]>(`/entry/${entryId}/transfers/`, 10 * 60, (raw: Raw[]) =>
    raw.map((t) => ({
      event: num(t.event),
      in: num(t.element_in),
      inCost: num(t.element_in_cost),
      out: num(t.element_out),
      outCost: num(t.element_out_cost),
      time: String(t.time),
    })),
  );
}

export type FplPicks = { event: number; chip: string | null; bank: number; value: number; picks: FplPick[] };

/** A gameweek's team. Picks never change once the deadline's passed, so they're kept for a day. */
export function getPicks(entryId: number, gw: number) {
  return fpl<FplPicks>(`/entry/${entryId}/event/${gw}/picks/`, 24 * 60 * 60, (raw: Raw & { picks: Raw[]; entry_history: Raw }) => ({
    event: gw,
    chip: raw.active_chip == null ? null : String(raw.active_chip),
    bank: num(raw.entry_history.bank),
    value: num(raw.entry_history.value),
    picks: raw.picks.map((p) => ({
      element: num(p.element),
      slot: num(p.position),
      multiplier: num(p.multiplier),
      captain: !!p.is_captain,
      vice: !!p.is_vice_captain,
    })),
  }));
}

export type FplStanding = {
  entry: number;
  teamName: string;
  manager: string;
  rank: number;
  lastRank: number;
  eventTotal: number;
  total: number;
};

export type FplLeague = { id: number; name: string; standings: FplStanding[]; hasMore: boolean };

export function getLeague(leagueId: number) {
  return fpl<FplLeague>(`/leagues-classic/${leagueId}/standings/`, 10 * 60, (raw: { league: Raw; standings: { has_next: boolean; results: Raw[] } }) => ({
    id: num(raw.league.id),
    name: String(raw.league.name),
    hasMore: !!raw.standings.has_next,
    standings: raw.standings.results.map((r) => ({
      entry: num(r.entry),
      teamName: String(r.entry_name),
      manager: String(r.player_name),
      rank: num(r.rank),
      lastRank: num(r.last_rank),
      eventTotal: num(r.event_total),
      total: num(r.total),
    })),
  }));
}

export type FplPlayerSummary = {
  recent: { round: number; opponent: number; home: boolean; points: number; minutes: number; goals: number; assists: number; bonus: number; defcon: number }[];
  /** Defensive contribution in every game played this season, for counting the ones that scored. */
  defconGames: number[];
};

export function getPlayerSummary(playerId: number) {
  return fpl<FplPlayerSummary>(`/element-summary/${playerId}/`, 60 * 60, (raw: { history: Raw[] }) => ({
    recent: raw.history.slice(-6).map((h) => ({
      round: num(h.round),
      opponent: num(h.opponent_team),
      home: !!h.was_home,
      points: num(h.total_points),
      minutes: num(h.minutes),
      goals: num(h.goals_scored),
      assists: num(h.assists),
      bonus: num(h.bonus),
      defcon: num(h.defensive_contribution),
    })),
    defconGames: raw.history.filter((h) => num(h.minutes) > 0).map((h) => num(h.defensive_contribution)),
  }));
}

/* ── Settings ────────────────────────────────────────────────────────────── */

/** The saved team ID, or null before one's been set. */
export const getFplEntryId = cache(async (): Promise<number | null> => {
  try {
    const row = await db.fplEntry.findUnique({ where: { id: "singleton" } });
    return row?.entryId ?? null;
  } catch {
    return null;
  }
});

/** The cookie holding a team ID being looked at that isn't your own. */
export const FPL_VIEW_COOKIE = "livio_fpl_view";

export type FplViewed = {
  /** The team the tab shows. */
  entryId: number;
  /** Your own team ID from Preferences, if set. */
  mine: number | null;
  /** True when the tab is showing your own team (so the plan is saved). */
  own: boolean;
};

/**
 * Which team the FPL tab is showing: one looked up from the tab's search, or
 * otherwise your own. Null with neither.
 */
export const getViewedEntry = cache(async (): Promise<FplViewed | null> => {
  const mine = await getFplEntryId();
  const raw = Number((await cookies()).get(FPL_VIEW_COOKIE)?.value);
  if (Number.isInteger(raw) && raw > 0 && raw !== mine) return { entryId: raw, mine, own: false };
  return mine ? { entryId: mine, mine, own: true } : null;
});
