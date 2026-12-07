/** FPL planner rules: fixtures by week, plans carrying forward, prices and free transfers. */
import assert from "node:assert/strict";
import {
  applyArmband, applySwap, checkMove, chipsRemaining, priceCall, estimateFreeTransfers, fixturesFor, fmtRank, formation, sellingPrice, squadForGw, upcomingEvents,
  type FplEvent, type FplFixture, type FplGwHistory, type FplPick, type FplPlayer, type Position,
} from "../lib/livio/fpl";

const tests: [string, () => void][] = [];
const test = (n: string, f: () => void) => tests.push([n, f]);

const player = (id: number, team: number, position: Position, cost: number, over: Partial<FplPlayer> = {}): FplPlayer => ({
  id, webName: `P${id}`, fullName: `Player ${id}`, team, position, cost,
  costChangeStart: 0, costChangeEvent: 0, status: "a", chance: null, news: "", form: 0, totalPoints: 0,
  eventPoints: 0, pointsPerGame: 0, selectedBy: 0, minutes: 0, goals: 0, assists: 0, cleanSheets: 0, xg: 0, xa: 0, epNext: 0,
  defcon: 0, defconPer90: 0, saves: 0, netTransfers: 0,
  price: { progress: 0, hourly: 0, projections: [], lockedUntil: null },
  ...over,
});

// A 15-man squad: 2 GKP, 5 DEF, 5 MID, 3 FWD, every player from a different club but two.
const squadPlayers: FplPlayer[] = [
  player(1, 1, 1, 50), player(2, 2, 1, 45),
  player(3, 3, 2, 55), player(4, 4, 2, 50), player(5, 5, 2, 45), player(6, 6, 2, 45), player(7, 7, 2, 40),
  player(8, 8, 3, 80), player(9, 9, 3, 70), player(10, 10, 3, 65), player(11, 11, 3, 60), player(12, 12, 3, 55),
  player(13, 13, 4, 150), player(14, 8, 4, 70), player(15, 8, 4, 60),
];
const pool: FplPlayer[] = [...squadPlayers, player(20, 14, 4, 90), player(21, 8, 4, 65), player(22, 15, 3, 70), player(23, 16, 4, 75)];
const players = new Map(pool.map((p) => [p.id, p]));
// XI: GK 1, DEF 3-5, MID 8-11, FWD 13-15 → 3-4-3. Bench: 2, 6, 7, 12.
const xi = [1, 3, 4, 5, 8, 9, 10, 11, 13, 14, 15];
const bench = [2, 6, 7, 12];
const base: FplPick[] = [...xi, ...bench].map((element, i) => ({
  element, slot: i + 1, multiplier: element === 13 ? 2 : i < 11 ? 1 : 0, captain: element === 13, vice: element === 8,
}));
const sell = (id: number) => players.get(id)!.cost;

test("fixturesFor finds blanks, singles and doubles, home or away", () => {
  const fx: FplFixture[] = [
    { id: 1, event: 15, kickoff: "2026-12-13T15:00:00Z", home: 1, away: 2, homeScore: null, awayScore: null, homeDifficulty: 2, awayDifficulty: 4, finished: false },
    { id: 2, event: 15, kickoff: "2026-12-12T12:30:00Z", home: 3, away: 1, homeScore: null, awayScore: null, homeDifficulty: 3, awayDifficulty: 5, finished: false },
    { id: 3, event: null, kickoff: null, home: 4, away: 1, homeScore: null, awayScore: null, homeDifficulty: 3, awayDifficulty: 3, finished: false },
  ];
  const double = fixturesFor(fx, 1, 15);
  assert.equal(double.length, 2);
  // In kickoff order: away at 3 first, then home to 2.
  assert.deepEqual(double.map((o) => [o.opponent, o.home, o.difficulty]), [[3, false, 5], [2, true, 2]]);
  assert.equal(fixturesFor(fx, 4, 15).length, 0, "a postponed game with no gameweek is a blank");
  assert.deepEqual(fixturesFor(fx, 2, 15).map((o) => [o.opponent, o.home, o.difficulty]), [[1, false, 4]]);
});

test("upcomingEvents starts at the next deadline", () => {
  const ev = (id: number, over: Partial<FplEvent> = {}): FplEvent => ({
    id, name: `Gameweek ${id}`, deadline: "", finished: false, isCurrent: false, isNext: false, average: null, highest: null, ...over,
  });
  const events = [ev(13, { finished: true }), ev(14, { isCurrent: true, finished: true }), ev(15, { isNext: true }), ev(16), ev(17), ev(18)];
  assert.deepEqual(upcomingEvents(events).map((e) => e.id), [15, 16, 17, 18], "up to five");
  assert.deepEqual(upcomingEvents(events, 3).map((e) => e.id), [15, 16, 17]);
  assert.deepEqual(upcomingEvents(events.slice(0, 2)), [], "no next gameweek once the season's over");
});

test("a move planned for one week carries into the weeks after, not before", () => {
  const moves = [{ id: "a", gw: 15, kind: "transfer" as const, outId: 14, inId: 20 }];
  const gw15 = squadForGw(base, 30, moves, 15, players, sell);
  const gw17 = squadForGw(base, 30, moves, 17, players, sell);
  const before = squadForGw(base, 30, moves, 14, players, sell);
  assert.ok(gw15.picks.some((p) => p.element === 20));
  assert.ok(gw17.picks.some((p) => p.element === 20));
  assert.ok(!before.picks.some((p) => p.element === 20));
  // 3.0 in the bank + 7.0 sold - 9.0 bought.
  assert.equal(gw15.bank, 10);
  assert.equal(gw17.bank, 10);
  assert.equal(before.bank, 30);
});

test("a move keeps the slot, bank and captaincy of the player sold", () => {
  const { picks, bank, outcomes } = squadForGw(base, 30, [{ id: "a", gw: 15, kind: "transfer" as const, outId: 13, inId: 20 }], 15, players, sell);
  // 30 + 150 - 90.
  assert.equal(bank, 90);
  assert.ok(outcomes[0].ok);
  const slot = picks.find((p) => p.element === 20)!;
  assert.equal(slot.slot, 9);
  assert.ok(slot.captain);
});

test("a later week's move can sell a player the plan bought, at the price paid", () => {
  const moves = [
    { id: "a", gw: 15, kind: "transfer" as const, outId: 13, inId: 20 },
    { id: "b", gw: 16, kind: "transfer" as const, outId: 20, inId: 23 },
  ];
  const r = squadForGw(base, 0, moves, 16, players, (id) => (id === 13 ? 140 : sell(id)));
  // 0 + 140 - 90 = 50, then + 90 - 75 = 65.
  assert.equal(r.bank, 65);
  assert.ok(r.picks.some((p) => p.element === 23));
  assert.ok(r.bought.has(23) && !r.bought.has(20));
});

test("rules: same position, three per club, enough money", () => {
  assert.match(checkMove(base, 13, 22, 100, players, sell)!, /plays MID/);
  // Club 8 already has 8, 14 and 15; selling 13 for 21 (club 8) makes four.
  assert.match(checkMove(base, 13, 21, 100, players, sell)!, /fourth player/);
  // Selling a club-8 player for another club-8 player is fine.
  assert.equal(checkMove(base, 15, 21, 5, players, sell), null);
  assert.match(checkMove(base, 15, 20, 0, players, sell)!, /£3\.0m short/);
  assert.match(checkMove(base, 99, 20, 0, players, sell)!, /isn't in the game/);
  assert.match(checkMove(base, 14, 13, 0, players, sell)!, /already in the squad/);
});

test("a move that no longer fits is skipped, not fatal", () => {
  const moves = [
    { id: "a", gw: 15, kind: "transfer" as const, outId: 20, inId: 23 }, // 20 was never in the squad
    { id: "b", gw: 15, kind: "transfer" as const, outId: 14, inId: 23 },
  ];
  const r = squadForGw(base, 10, moves, 15, players, sell);
  assert.equal(r.outcomes[0].ok, false);
  assert.equal(r.outcomes[1].ok, true);
  assert.ok(r.picks.some((p) => p.element === 23));
});

test("selling price: half the rise rounded down, a fall in full, opening price for day-one players", () => {
  const p = player(1, 1, 3, 79, { costChangeStart: 4 });
  const bought = [{ event: 9, in: 1, inCost: 74, out: 2, outCost: 60, time: "2026-10-30T10:00:00Z" }];
  // Paid 7.4, now 7.9: +0.5 → +0.2.
  assert.equal(sellingPrice(p, bought, []), 76);
  // Never transferred in: paid the opening 7.5, +0.4 → +0.2.
  assert.equal(sellingPrice(p, [], []), 77);
  // Bought at 8.2, now 7.9: the fall passes through.
  assert.equal(sellingPrice(p, [{ ...bought[0], inCost: 82 }], []), 79);
  // A Free Hit purchase reverted, so it doesn't count.
  assert.equal(sellingPrice(p, [{ ...bought[0], event: 12 }], [12]), 77);
});

test("free transfers match this season's real history (WC in 5, FH in 12, hits in 9, 10 and 13)", () => {
  const rows: [number, number, number][] = [
    [1, 0, 0], [2, 1, 0], [3, 0, 0], [4, 2, 0], [5, 0, 0], [6, 0, 0], [7, 2, 0],
    [8, 1, 0], [9, 2, 4], [10, 2, 4], [11, 1, 0], [12, 0, 0], [13, 2, 4], [14, 1, 0],
  ];
  const history: FplGwHistory[] = rows.map(([event, transfers, transfersCost]) => ({
    event, transfers, transfersCost, points: 0, totalPoints: 0, rank: null, overallRank: null, bank: 0, value: 0, benchPoints: 0,
  }));
  const chips = [{ name: "wildcard", event: 5 }, { name: "3xc", event: 7 }, { name: "freehit", event: 12 }];
  assert.equal(estimateFreeTransfers(history, chips), 1);
  assert.equal(estimateFreeTransfers(history.slice(0, 6), chips), 2);
  // Rolling every week caps at five.
  const idle = Array.from({ length: 10 }, (_, i) => ({ ...history[0], event: i + 1 }));
  assert.equal(estimateFreeTransfers(idle, []), 5);
});

test("chips left are per half, and played chips are spent only in their own half", () => {
  const rules = [
    { name: "wildcard", startEvent: 2, stopEvent: 19 }, { name: "wildcard", startEvent: 20, stopEvent: 38 },
    { name: "bboost", startEvent: 1, stopEvent: 19 }, { name: "bboost", startEvent: 20, stopEvent: 38 },
  ];
  const left = chipsRemaining(rules, [{ name: "wildcard", event: 5 }], 15);
  assert.deepEqual(left.map((c) => `${c.name}${c.startEvent}`), ["wildcard20", "bboost1", "bboost20"]);
  // Once the first half's over, its unused chips are gone.
  assert.deepEqual(chipsRemaining(rules, [], 20).map((c) => c.startEvent), [20, 20]);
});

test("formation and rank formatting", () => {
  assert.equal(formation(base, players), "3-4-3");
  assert.equal(fmtRank(1_086_228), "1.09m");
  assert.equal(fmtRank(22_756), "22.8k");
  assert.equal(fmtRank(26), "26");
  assert.equal(fmtRank(null), "-");
});

test("subs: a bench player swaps into the XI, formation rules hold", () => {
  // Bench DEF 6 for MID 11 → 4-3-3, fine.
  const r = applySwap(base, 6, 11, players);
  assert.ok(Array.isArray(r));
  const after = r as FplPick[];
  assert.equal(after.find((p) => p.element === 6)!.slot, 8);
  assert.equal(after.find((p) => p.element === 11)!.slot, 13);
  assert.equal(after.find((p) => p.element === 11)!.multiplier, 0);
  assert.equal(formation(after, players), "4-3-3");
  // Benching a defender for a midfielder leaves two DEF.
  assert.match(applySwap(base, 3, 12, players) as string, /at least 3 DEF/);
  assert.match(applySwap(base, 1, 6, players) as string, /Keepers/);
  assert.equal(Array.isArray(applySwap(base, 1, 2, players)), true, "keeper for keeper is fine");
  assert.match(applySwap(base, 13, 12, players) as string, /captaincy/);
  // Bench order among outfielders.
  assert.ok(Array.isArray(applySwap(base, 6, 12, players)));
});

test("armbands move between starters, and trade when swapped", () => {
  const r = applyArmband(base, 8, "captain", players) as FplPick[];
  // 8 was vice: now captain, and 13 (old captain) becomes vice.
  assert.ok(r.find((p) => p.element === 8)!.captain);
  assert.ok(r.find((p) => p.element === 13)!.vice);
  assert.equal(r.find((p) => p.element === 8)!.multiplier, 2);
  assert.equal(r.filter((p) => p.captain).length, 1);
  const v = applyArmband(base, 9, "vice", players) as FplPick[];
  assert.ok(v.find((p) => p.element === 9)!.vice && !v.find((p) => p.element === 8)!.vice);
  assert.ok(v.find((p) => p.element === 13)!.captain);
  assert.match(applyArmband(base, 2, "captain", players) as string, /bench/);
});

test("line-up changes carry forward and interleave with transfers", () => {
  const moves = [
    { id: "a", gw: 15, kind: "transfer" as const, outId: 13, inId: 20 },
    { id: "b", gw: 15, kind: "captain" as const, outId: 0, inId: 9 },
    { id: "c", gw: 16, kind: "swap" as const, outId: 20, inId: 12 },
  ];
  const sixteen = squadForGw(base, 30, moves, 16, players, sell);
  assert.ok(sixteen.outcomes.every((o) => o.ok));
  // 20 took 13's slot and armband in GW15, gave the armband to 9, then dropped to the bench in GW16.
  const fifteen = squadForGw(base, 30, moves, 15, players, sell);
  assert.ok(fifteen.picks.find((p) => p.element === 9)!.captain);
  assert.ok(!fifteen.picks.find((p) => p.element === 20)!.captain);
  assert.equal(fifteen.picks.find((p) => p.element === 20)!.slot, 9);
  assert.equal(sixteen.picks.find((p) => p.element === 20)!.slot, 15);
  assert.equal(sixteen.picks.find((p) => p.element === 12)!.slot, 9);
  assert.ok(sixteen.picks.find((p) => p.element === 9)!.captain, "the armband carries on");
  // Subbing the captain off is refused and reported, not applied.
  const bad = squadForGw(base, 30, [{ id: "x", gw: 15, kind: "swap" as const, outId: 13, inId: 12 }], 15, players, sell);
  assert.equal(bad.outcomes[0].ok, false);
  assert.equal(bad.picks.find((p) => p.element === 13)!.slot, 9);
});

test("price calls come from FPL's projections, nearest night first", () => {
  const meter = (likes: number[], lockedUntil: string | null = null) => ({
    progress: 90, hourly: 10, lockedUntil,
    projections: likes.map((likelihood, offset) => ({ offset, progress: 90 + offset * 5, likelihood })),
  });
  assert.deepEqual(priceCall(meter([1, 3, 5])), { dir: "rise", when: "tomorrow night", strength: "likely" });
  assert.deepEqual(priceCall(meter([-5, -5, -5])), { dir: "fall", when: "tonight", strength: "very likely" });
  assert.equal(priceCall(meter([0, 1, 2])), null);
  assert.equal(priceCall(meter([5, 5, 5], "2999-01-01T00:00:00Z")), null, "locked after a change");
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}
console.log(`\nfpl: ${tests.length - failed}/${tests.length} passed`);
if (failed) process.exit(1);
