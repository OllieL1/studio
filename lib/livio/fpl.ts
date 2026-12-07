/**
 * Fantasy Premier League - the pure half. Shapes trimmed from the public API,
 * and the reasoning over them: fixtures by gameweek, the squad a plan leaves
 * you with, selling prices and free transfers.
 *
 * No database or network here, so the planner (a client component) can run
 * the same rules the page renders with. Fetching lives in lib/fpl.ts.
 *
 * Prices are in tenths of a million, as FPL sends them: 1029 is £102.9m.
 */

export const POSITIONS = { 1: "GKP", 2: "DEF", 3: "MID", 4: "FWD" } as const;
export type Position = keyof typeof POSITIONS;

/** How many of each position a squad holds. */
export const SQUAD_SHAPE: Record<Position, number> = { 1: 2, 2: 5, 3: 5, 4: 3 };
export const MAX_PER_CLUB = 3;
export const HIT = 4;
export const MAX_FREE_TRANSFERS = 5;

/* ── Shapes ──────────────────────────────────────────────────────────────── */

export type FplPlayer = {
  id: number;
  webName: string;
  fullName: string;
  team: number;
  position: Position;
  /** Price now. */
  cost: number;
  /** Price change since the season started, so `cost - costChangeStart` is the opening price. */
  costChangeStart: number;
  costChangeEvent: number;
  /** "a" available, "d" doubtful, "i" injured, "s" suspended, "u" unavailable, "n" not in squad. */
  status: string;
  chance: number | null;
  news: string;
  form: number;
  totalPoints: number;
  eventPoints: number;
  pointsPerGame: number;
  selectedBy: number;
  minutes: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  xg: number;
  xa: number;
  epNext: number;
  /** Clearances, blocks, interceptions, tackles (and recoveries for MID/FWD) - the defensive contribution count. */
  defcon: number;
  defconPer90: number;
  saves: number;
  /** FPL's own price-change meter: progress to the next change, where ±100 means it happens. */
  price: PriceMeter;
  /** Transfers in minus out this gameweek. */
  netTransfers: number;
};

export type PriceMeter = {
  progress: number;
  /** Change in `progress` per hour. */
  hourly: number;
  /** Tonight (offset 0), tomorrow night, the night after. Likelihood runs -5 (a fall's near certain) to 5. */
  projections: { offset: number; progress: number; likelihood: number }[];
  /** After a change the price is frozen until this time. */
  lockedUntil: string | null;
};

export type FplTeam = { id: number; name: string; short: string };

export type FplEvent = {
  id: number;
  name: string;
  deadline: string;
  finished: boolean;
  isCurrent: boolean;
  isNext: boolean;
  average: number | null;
  highest: number | null;
};

export type FplChipRule = { name: string; startEvent: number; stopEvent: number };

export type FplBootstrap = {
  players: FplPlayer[];
  teams: FplTeam[];
  events: FplEvent[];
  chips: FplChipRule[];
  totalManagers: number;
};

export type FplFixture = {
  id: number;
  event: number | null;
  kickoff: string | null;
  home: number;
  away: number;
  homeScore: number | null;
  awayScore: number | null;
  homeDifficulty: number;
  awayDifficulty: number;
  finished: boolean;
};

export type FplPick = {
  element: number;
  /** 1-11 the starting XI, 12-15 the bench in order. */
  slot: number;
  multiplier: number;
  captain: boolean;
  vice: boolean;
};

export type FplGwHistory = {
  event: number;
  points: number;
  totalPoints: number;
  rank: number | null;
  overallRank: number | null;
  bank: number;
  value: number;
  transfers: number;
  transfersCost: number;
  benchPoints: number;
};

export type FplChipPlay = { name: string; event: number };

export type FplTransfer = { event: number; in: number; inCost: number; out: number; outCost: number; time: string };

/**
 * A planned change, applied from its gameweek on, in the order made:
 *  - transfer: sell `outId`, buy `inId`;
 *  - swap: `outId` and `inId` trade places (a substitution, or bench order);
 *  - captain / vice: `inId` takes the armband (`outId` unused).
 */
export type PlanKind = "transfer" | "swap" | "captain" | "vice";
export type PlanMove = { id: string; gw: number; kind: PlanKind; outId: number; inId: number };

/** Defensive contribution needed in a game for its 2 points. Keepers can't earn them. */
export const DEFCON_THRESHOLD: Partial<Record<Position, number>> = { 2: 10, 3: 12, 4: 12 };

/* ── Chips ───────────────────────────────────────────────────────────────── */

export const CHIP_LABELS: Record<string, string> = {
  wildcard: "Wildcard",
  freehit: "Free Hit",
  bboost: "Bench Boost",
  "3xc": "Triple Captain",
};

/** Chips not yet played, one entry per half-season window that's still open. */
export function chipsRemaining(rules: FplChipRule[], played: FplChipPlay[], nextGw: number): FplChipRule[] {
  return rules.filter(
    (r) =>
      r.stopEvent >= nextGw &&
      !played.some((p) => p.name === r.name && p.event >= r.startEvent && p.event <= r.stopEvent),
  );
}

/* ── Fixtures ────────────────────────────────────────────────────────────── */

export type Opponent = { fixtureId: number; opponent: number; home: boolean; difficulty: number; kickoff: string | null };

/** A club's games in a gameweek: none (a blank), one, or two (a double). */
export function fixturesFor(fixtures: FplFixture[], teamId: number, gw: number): Opponent[] {
  return fixtures
    .filter((f) => f.event === gw && (f.home === teamId || f.away === teamId))
    .sort((a, b) => (a.kickoff ?? "").localeCompare(b.kickoff ?? ""))
    .map((f) =>
      f.home === teamId
        ? { fixtureId: f.id, opponent: f.away, home: true, difficulty: f.homeDifficulty, kickoff: f.kickoff }
        : { fixtureId: f.id, opponent: f.home, home: false, difficulty: f.awayDifficulty, kickoff: f.kickoff },
    );
}

/** How many deadlines ahead the Team view plans. */
export const PLAN_WEEKS = 5;

/** The gameweeks still to come, starting with the next deadline. */
export function upcomingEvents(events: FplEvent[], n = PLAN_WEEKS): FplEvent[] {
  const next = events.find((e) => e.isNext);
  if (!next) return [];
  return events.filter((e) => e.id >= next.id).slice(0, n);
}

/* ── Squad and plan ──────────────────────────────────────────────────────── */

export type MoveOutcome = { move: PlanMove; ok: true } | { move: PlanMove; ok: false; reason: string };

export type PlannedSquad = {
  picks: FplPick[];
  bank: number;
  /** Players bought by the plan, who sell at the price paid. */
  bought: Set<number>;
  outcomes: MoveOutcome[];
};

/**
 * The squad for a gameweek: the last deadline's picks with every planned move
 * up to and including `gw` applied in order. A bought player takes the slot,
 * and so the captaincy, of the one sold. A move that no longer makes sense
 * (the player sold is gone, say, after real transfers went through) is
 * skipped and reported, rather than wrecking the moves after it.
 */
export function squadForGw(
  base: FplPick[],
  bank: number,
  moves: PlanMove[],
  gw: number,
  players: Map<number, FplPlayer>,
  sellPrice: (id: number) => number,
): PlannedSquad {
  let picks = base.map((p) => ({ ...p }));
  const bought = new Set<number>();
  const outcomes: MoveOutcome[] = [];
  // Stable, so changes within a week keep the order they were made in.
  const ordered = moves.filter((m) => m.gw <= gw).sort((a, b) => a.gw - b.gw);

  for (const move of ordered) {
    if (move.kind !== "transfer") {
      const res = move.kind === "swap" ? applySwap(picks, move.outId, move.inId, players) : applyArmband(picks, move.inId, move.kind, players);
      if (typeof res === "string") outcomes.push({ move, ok: false, reason: res });
      else {
        picks = res;
        outcomes.push({ move, ok: true });
      }
      continue;
    }
    const price = (id: number) => (bought.has(id) ? players.get(id)?.cost ?? 0 : sellPrice(id));
    const problem = checkMove(picks, move.outId, move.inId, bank, players, price);
    if (problem) {
      outcomes.push({ move, ok: false, reason: problem });
      continue;
    }
    bank += price(move.outId) - players.get(move.inId)!.cost;
    picks = picks.map((p) => (p.element === move.outId ? { ...p, element: move.inId } : p));
    bought.delete(move.outId);
    bought.add(move.inId);
    outcomes.push({ move, ok: true });
  }
  return { picks, bank, bought, outcomes };
}

/** Why a swap isn't allowed, or null when it is. */
export function checkMove(
  picks: FplPick[],
  outId: number,
  inId: number,
  bank: number,
  players: Map<number, FplPlayer>,
  sellPrice: (id: number) => number,
): string | null {
  const out = players.get(outId);
  const inn = players.get(inId);
  if (!out || !inn) return "That player isn't in the game any more.";
  if (!picks.some((p) => p.element === outId)) return `${out.webName} isn't in the squad by then.`;
  if (picks.some((p) => p.element === inId)) return `${inn.webName} is already in the squad.`;
  if (out.position !== inn.position) return `${inn.webName} plays ${POSITIONS[inn.position]}, not ${POSITIONS[out.position]}.`;
  const sameClub = picks.filter((p) => p.element !== outId && players.get(p.element)?.team === inn.team).length;
  if (sameClub >= MAX_PER_CLUB) return `That would be a fourth player from one club.`;
  const left = bank + sellPrice(outId) - inn.cost;
  if (left < 0) return `${fmtPrice(-left)} short.`;
  return null;
}

/* ── Line-up ─────────────────────────────────────────────────────────────── */

const XI_MIN = { 2: 3, 3: 2, 4: 1 } as const;

/**
 * Two players trade places - a substitution between the XI and the bench, or
 * a change of bench order. Returns the new picks, or why it isn't allowed:
 * FPL wants one keeper in goal and one first on the bench, at least three
 * defenders, two midfielders and a forward, and the captain and vice on the
 * pitch.
 */
export function applySwap(picks: FplPick[], a: number, b: number, players: Map<number, FplPlayer>): FplPick[] | string {
  const pa = picks.find((p) => p.element === a);
  const pb = picks.find((p) => p.element === b);
  if (!pa || !pb) return "One of those players isn't in the squad by then.";
  if (a === b) return "That's the same player.";
  const next = picks.map((p) =>
    p.element === a ? { ...p, slot: pb.slot } : p.element === b ? { ...p, slot: pa.slot } : p,
  );
  const xi = next.filter((p) => p.slot <= 11);
  const pos = (p: FplPick) => players.get(p.element)?.position;
  const benched = next.filter((p) => p.slot > 11 && (p.captain || p.vice));
  if (benched.length) return `${players.get(benched[0].element)?.webName} has the ${benched[0].captain ? "captaincy" : "vice-captaincy"} - give it to someone else first.`;
  if (pos(next.find((p) => p.slot === 1)!) !== 1 || pos(next.find((p) => p.slot === 12)!) !== 1) return "Keepers can only swap with keepers.";
  for (const p of [2, 3, 4] as const) {
    if (xi.filter((x) => pos(x) === p).length < XI_MIN[p]) return `The XI needs at least ${XI_MIN[p]} ${POSITIONS[p]}.`;
  }
  return withMultipliers(next);
}

/** Hand the captaincy or vice-captaincy to a starter; the two trade if they already hold the other. */
export function applyArmband(picks: FplPick[], id: number, kind: "captain" | "vice", players: Map<number, FplPlayer>): FplPick[] | string {
  const pick = picks.find((p) => p.element === id);
  const name = players.get(id)?.webName ?? "That player";
  if (!pick) return `${name} isn't in the squad by then.`;
  if (pick.slot > 11) return `${name} is on the bench.`;
  const other = kind === "captain" ? "vice" : "captain";
  const holder = picks.find((p) => p[kind]);
  const next = picks.map((p) => {
    if (p.element === id) return { ...p, [kind]: true, [other]: false };
    // Whoever had it takes the role this player gave up, if any.
    if (p === holder) return { ...p, [kind]: false, [other]: pick[other] };
    return p;
  });
  return withMultipliers(next);
}

function withMultipliers(picks: FplPick[]): FplPick[] {
  return picks.map((p) => ({ ...p, multiplier: p.slot > 11 ? 0 : p.captain ? 2 : 1 }));
}

/* ── Money ───────────────────────────────────────────────────────────────── */

/**
 * What FPL pays for a player: the price paid plus half of any rise, rounded
 * down; a fall is passed on in full. The price paid comes from the last time
 * the player was bought (ignoring Free Hit weeks, which revert), or for a
 * player held since the first squad, the season's opening price.
 */
export function sellingPrice(player: FplPlayer, transfers: FplTransfer[], freeHitGws: number[]): number {
  const bought = transfers
    .filter((t) => t.in === player.id && !freeHitGws.includes(t.event))
    .sort((a, b) => b.time.localeCompare(a.time))[0];
  const paid = bought ? bought.inCost : player.cost - player.costChangeStart;
  if (player.cost <= paid) return player.cost;
  return paid + Math.floor((player.cost - paid) / 2);
}

/**
 * Free transfers banked for the next deadline - an estimate, since FPL only
 * tells you through the login-only my-team endpoint. Each week adds one (up to
 * five); a week's transfers spend them, and any hit taken shows how many
 * weren't free. Wildcard and Free Hit weeks neither spend nor add one, which
 * is what FPL's own numbers for this team bear out.
 */
export function estimateFreeTransfers(history: FplGwHistory[], chips: FplChipPlay[]): number {
  const unlimited = new Set(chips.filter((c) => c.name === "wildcard" || c.name === "freehit").map((c) => c.event));
  const weeks = [...history].sort((a, b) => a.event - b.event);
  const first = weeks[0]?.event ?? 1;
  let ft = 1;
  for (const w of weeks) {
    // The first squad and chip weeks are free; nothing banks either.
    if (w.event === first || unlimited.has(w.event)) continue;
    const free = Math.max(0, w.transfers - w.transfersCost / HIT);
    ft = Math.min(MAX_FREE_TRANSFERS, Math.max(0, ft - free) + 1);
  }
  return ft;
}

/** £7.9m from 79. */
export function fmtPrice(tenths: number): string {
  return `£${(tenths / 10).toFixed(1)}m`;
}

/** 1,086,228 → "1.09m", 22,756 → "22.8k". */
export function fmtRank(rank: number | null | undefined): string {
  if (rank == null) return "-";
  if (rank >= 1_000_000) return `${(rank / 1_000_000).toFixed(2)}m`;
  if (rank >= 10_000) return `${(rank / 1000).toFixed(1)}k`;
  return rank.toLocaleString("en-GB");
}

/** Formation of the starting XI, e.g. "3-4-3". */
export function formation(picks: FplPick[], players: Map<number, FplPlayer>): string {
  const xi = picks.filter((p) => p.slot <= 11).map((p) => players.get(p.element)?.position);
  return ([2, 3, 4] as const).map((pos) => xi.filter((x) => x === pos).length).join("-");
}

export type PriceCall = { dir: "rise" | "fall"; when: string; strength: "possible" | "likely" | "very likely" };

const NIGHTS = ["tonight", "tomorrow night", "in two nights"];

/**
 * The nearest night a price change looks likely, from FPL's own projections
 * (likelihood 3 and up, either way), or null when nothing's close.
 */
export function priceCall(m: PriceMeter, min = 3): PriceCall | null {
  if (m.lockedUntil && new Date(m.lockedUntil).getTime() > Date.now()) return null;
  const p = [...m.projections].sort((a, b) => a.offset - b.offset).find((x) => Math.abs(x.likelihood) >= min);
  if (!p) return null;
  const n = Math.abs(p.likelihood);
  return {
    dir: p.likelihood > 0 ? "rise" : "fall",
    when: NIGHTS[p.offset] ?? `in ${p.offset} nights`,
    strength: n >= 5 ? "very likely" : n >= 3 ? "likely" : "possible",
  };
}

/** A short line for the injury flag, or null for a fit player. */
export function availability(p: FplPlayer): { tone: "warn" | "danger"; text: string } | null {
  if (p.status === "a") return null;
  const text = p.news || (p.chance != null ? `${p.chance}% chance of playing` : "Unavailable");
  return { tone: p.status === "d" ? "warn" : "danger", text };
}
