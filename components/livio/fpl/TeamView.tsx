"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addPlanMove, removePlanMove, resetPlan } from "@/app/fplActions";
import { clsx } from "@/lib/clsx";
import { fmtDayDate, fmtHM } from "@/lib/dates";
import {
  applySwap, availability, fixturesFor, fmtPrice, formation, HIT, MAX_FREE_TRANSFERS, POSITIONS, priceCall, squadForGw,
  type FplEvent, type FplFixture, type FplPick, type FplPlayer, type FplTeam, type PlanKind, type PlanMove,
} from "@/lib/livio/fpl";
import { Card, Eyebrow } from "../../ui";
import { DifficultyKey, Fixtures, PriceArrow } from "./bits";
import { PlayerDrawer } from "./PlayerDrawer";

export type TeamViewProps = {
  players: FplPlayer[];
  teams: FplTeam[];
  events: FplEvent[];
  fixtures: FplFixture[];
  basePicks: FplPick[];
  baseEvent: number;
  bank: number;
  sellPrices: Record<number, number>;
  moves: PlanMove[];
  freeTransfers: number;
  /** Someone else's team: changes can be tried out here but aren't saved. */
  scratch?: boolean;
};

/**
 * The squad one gameweek at a time, on a pitch, with each player's opponent
 * coloured by difficulty. Step through the next five deadlines; plan a
 * transfer, a substitution or a new captain from a player's drawer, and it
 * carries into the weeks after.
 */
export function TeamView(props: TeamViewProps) {
  const { events, fixtures, basePicks, bank, sellPrices, freeTransfers, scratch } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [index, setIndex] = useState(0);
  const [moves, setMoves] = useState(props.moves);
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Picking who to swap with: the player being moved. */
  const [subbing, setSubbing] = useState<number | null>(null);

  // The server's copy wins whenever it changes (after a save, a refresh, another tab).
  useEffect(() => setMoves(props.moves), [props.moves]);

  const players = useMemo(() => new Map(props.players.map((p) => [p.id, p])), [props.players]);
  const teams = useMemo(() => new Map(props.teams.map((t) => [t.id, t])), [props.teams]);
  const sell = (id: number) => sellPrices[id] ?? players.get(id)?.cost ?? 0;

  // Free transfers roll week to week as the plan spends them.
  const weeks = useMemo(() => {
    let ft = freeTransfers;
    return events.map((ev) => {
      const squad = squadForGw(basePicks, bank, moves, ev.id, players, (id) => sellPrices[id] ?? players.get(id)?.cost ?? 0);
      const made = squad.outcomes.filter((o) => o.ok && o.move.gw === ev.id && o.move.kind === "transfer").length;
      const hits = Math.max(0, made - ft) * HIT;
      const week = { ev, squad, made, ft, hits };
      ft = Math.min(MAX_FREE_TRANSFERS, Math.max(0, ft - made) + 1);
      return week;
    });
  }, [events, basePicks, bank, moves, players, sellPrices, freeTransfers]);

  if (events.length === 0) {
    return <Card className="p-8 text-center text-[13px] text-n-500">No more deadlines this season.</Card>;
  }

  const week = weeks[index];
  const gw = week.ev.id;
  const deadline = new Date(week.ev.deadline);
  const squad = week.squad;
  const xi = squad.picks.filter((p) => p.slot <= 11);
  const bench = squad.picks.filter((p) => p.slot > 11).sort((a, b) => a.slot - b.slot);
  const rows = ([1, 2, 3, 4] as const).map((pos) => xi.filter((p) => players.get(p.element)?.position === pos));
  const thisWeek = squad.outcomes.filter((o) => o.move.gw === gw);
  const broken = squad.outcomes.filter((o) => !o.ok);
  const opened = open != null ? players.get(open) : undefined;

  const plan = (kind: PlanKind, outId: number, inId: number) => {
    setError(null);
    const temp: PlanMove = { id: `temp-${Date.now()}`, gw, kind, outId, inId };
    setMoves((m) => [...m, temp]);
    setOpen(null);
    setSubbing(null);
    if (scratch) return;
    startTransition(async () => {
      const res = await addPlanMove(gw, kind, outId, inId);
      if (!res.ok) {
        setMoves((m) => m.filter((x) => x.id !== temp.id));
        setError(res.error);
      }
      router.refresh();
    });
  };

  /** While subbing: whether a player can take the moving player's place, and why not. */
  const swapState = (id: number): SwapState | undefined => {
    if (subbing == null) return undefined;
    if (id === subbing) return { role: "source" };
    const res = applySwap(squad.picks, subbing, id, players);
    return typeof res === "string" ? { role: "blocked", reason: res } : { role: "target" };
  };

  const tap = (id: number) => {
    if (subbing == null) return setOpen(id);
    const state = swapState(id);
    if (state?.role === "source") return setSubbing(null);
    if (state?.role === "target") plan("swap", subbing, id);
  };

  const undo = (id: string) => {
    setMoves((m) => m.filter((x) => x.id !== id));
    if (scratch) return;
    startTransition(async () => {
      await removePlanMove(id);
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {/* The week stepper. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <StepButton dir="prev" disabled={index === 0} onClick={() => { setIndex(index - 1); setSubbing(null); }} />
          <div className="min-w-[200px] text-center">
            <p className="font-display text-[20px] leading-7 font-semibold text-n-900">{week.ev.name}</p>
            <p className="text-[12px] text-n-500">
              Deadline {fmtDayDate(deadline)} · {fmtHM(deadline)}
            </p>
          </div>
          <StepButton dir="next" disabled={index === events.length - 1} onClick={() => { setIndex(index + 1); setSubbing(null); }} />
        </div>
        <div className="flex items-center gap-1">
          {events.map((ev, i) => (
            <button
              key={ev.id}
              type="button"
              onClick={() => { setIndex(i); setSubbing(null); }}
              className={clsx(
                "rounded-md px-2.5 py-1 font-num text-[12px] font-semibold transition-colors duration-[120ms]",
                i === index ? "bg-rust-100 text-rust-700" : "text-n-500 hover:bg-n-50 hover:text-n-800",
              )}
            >
              GW{ev.id}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        {/* The pitch: a flat surface with hairline markings, the XI in formation, the bench below. */}
        <Card className="overflow-visible p-0">
          {subbing != null && (
            <div className="animate-fade-in flex items-center justify-between gap-3 rounded-t-[inherit] border-b border-rust-200 bg-rust-50 px-4 py-2.5 text-[12.5px] text-rust-700">
              <span>
                Swap <strong className="font-semibold">{players.get(subbing)?.webName}</strong> with who? Tap a highlighted player.
              </span>
              <button type="button" onClick={() => setSubbing(null)} className="font-semibold hover:underline">
                Cancel
              </button>
            </div>
          )}
          <div className="relative overflow-hidden rounded-t-[inherit] bg-n-50 px-2 py-5 sm:px-4">
            <PitchLines />
            <div className="relative space-y-4 sm:space-y-5">
              {rows.map((row, i) => (
                <div key={i} className="flex justify-center gap-1.5 sm:gap-3">
                  {row.map((pick) => (
                    <PlayerCard
                      key={pick.slot}
                      pick={pick}
                      player={players.get(pick.element)}
                      teams={teams}
                      gw={gw}
                      fixtures={fixtures}
                      planned={squad.bought.has(pick.element)}
                      swap={swapState(pick.element)}
                      onOpen={() => tap(pick.element)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="border-t border-n-100 px-2 py-4 sm:px-4">
            <div className="mb-2 flex items-center justify-between">
              <Eyebrow>Bench</Eyebrow>
              <span className="font-num text-[11.5px] text-n-400">{formation(squad.picks, players)}</span>
            </div>
            <div className="flex justify-center gap-1.5 sm:gap-3">
              {bench.map((pick) => (
                <PlayerCard
                  key={pick.slot}
                  pick={pick}
                  player={players.get(pick.element)}
                  teams={teams}
                  gw={gw}
                  fixtures={fixtures}
                  planned={squad.bought.has(pick.element)}
                  swap={swapState(pick.element)}
                  onOpen={() => tap(pick.element)}
                  muted
                />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-n-100 px-4 py-2.5">
            <DifficultyKey />
            <span className="text-[11px] text-n-400">Tap a player to transfer, sub or captain</span>
          </div>
        </Card>

        {/* This week's plan. */}
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex items-center justify-between">
              <Eyebrow>Plan for GW{gw}</Eyebrow>
              {moves.some((m) => m.gw >= gw) && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (!scratch && !confirm(`Clear the plan from GW${gw} on?`)) return;
                    setMoves((m) => m.filter((x) => x.gw < gw));
                    if (scratch) return;
                    startTransition(async () => {
                      await resetPlan(gw);
                      router.refresh();
                    });
                  }}
                  className="text-[11.5px] font-semibold text-n-400 hover:text-danger"
                >
                  Clear
                </button>
              )}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Figure label="Free" value={String(week.ft)} />
              <Figure label="Made" value={String(week.made)} />
              <Figure label="Hit" value={week.hits ? `−${week.hits}` : "0"} tone={week.hits ? "danger" : undefined} />
            </dl>
            <p className="mt-3 flex items-baseline justify-between border-t border-n-100 pt-3 text-[12.5px] text-n-500">
              In the bank after
              <span className={clsx("font-num text-[15px] font-semibold", squad.bank < 0 ? "text-danger" : "text-n-900")}>{fmtPrice(squad.bank)}</span>
            </p>

            {thisWeek.length === 0 ? (
              <p className="mt-3 text-[12.5px] leading-5 text-n-400">
                No changes planned{index > 0 ? " - this week starts from the weeks before" : ""}.
              </p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {thisWeek.map(({ move, ...o }) => (
                  <li key={move.id} className={clsx("flex items-center gap-2 rounded-md border px-2.5 py-2 text-[12.5px]", o.ok ? "border-n-100" : "border-danger-soft bg-danger-soft")}>
                    <span className="min-w-0 flex-1">
                      <ChangeLine move={move} players={players} />
                      {!o.ok && "reason" in o && <span className="block text-[11.5px] text-danger-ink">{o.reason}</span>}
                    </span>
                    <button
                      type="button"
                      aria-label="Undo this transfer"
                      onClick={() => undo(move.id)}
                      disabled={!scratch && move.id.startsWith("temp-")}
                      className="rounded px-1.5 text-[15px] leading-5 text-n-400 hover:bg-n-100 hover:text-n-700"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="animate-fade-in mt-2 text-[12px] font-medium text-danger">{error}</p>}
          </Card>

          {broken.length > 0 && broken.some((b) => b.move.gw < gw) && (
            <Card className="p-4 text-[12px] leading-5 text-n-500">
              An earlier week&apos;s move no longer fits the squad, so it&apos;s been skipped here. Step back to fix it.
            </Card>
          )}

          {scratch ? (
            <p className="px-1 text-[11.5px] leading-5 text-n-400">
              This is their squad at the GW{props.baseEvent} deadline. You can try changes on it, but they aren&apos;t saved - they&apos;re gone when you leave
              the page. Your own plan is untouched.
            </p>
          ) : (
          <p className="px-1 text-[11.5px] leading-5 text-n-400">
            The squad is your team at the GW{props.baseEvent} deadline. Transfers you&apos;ve already made in the FPL app show up once GW{events[0].id}&apos;s deadline
            passes - until then, plan them here. Free transfers and selling prices are worked out from your history, so treat them as close estimates.
          </p>
          )}
        </div>
      </div>

      {opened && open != null && (
        <PlayerDrawer
          player={opened}
          players={props.players}
          playerMap={players}
          teams={teams}
          events={events}
          fixtures={fixtures}
          gw={gw}
          picks={squad.picks}
          bank={squad.bank}
          sellPrice={squad.bought.has(open) ? opened.cost : sell(open)}
          priceOf={(id) => (squad.bought.has(id) ? players.get(id)?.cost ?? 0 : sell(id))}
          plannedMove={thisWeek.find((o) => o.ok && o.move.kind === "transfer" && o.move.inId === open)?.move ?? null}
          pick={squad.picks.find((p) => p.element === open)!}
          onPlan={(outId, inId) => plan("transfer", outId, inId)}
          onArmband={(kind) => plan(kind, 0, opened.id)}
          onSub={() => {
            setSubbing(opened.id);
            setOpen(null);
          }}
          onUndo={(id) => {
            undo(id);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

type SwapState = { role: "source" } | { role: "target" } | { role: "blocked"; reason: string };

/** One change in the plan, in words. */
function ChangeLine({ move, players }: { move: PlanMove; players: Map<number, FplPlayer> }) {
  const name = (id: number) => players.get(id)?.webName ?? "?";
  if (move.kind === "captain" || move.kind === "vice") {
    return (
      <>
        <span className="text-n-500">{move.kind === "captain" ? "Captain" : "Vice"}</span>
        <span className="mx-1.5 text-n-300">→</span>
        <span className="font-semibold text-n-800">{name(move.inId)}</span>
      </>
    );
  }
  if (move.kind === "swap") {
    return (
      <>
        <span className="text-n-500">Sub</span> <span className="font-semibold text-n-800">{name(move.outId)}</span>
        <span className="mx-1.5 text-n-300">⇄</span>
        <span className="font-semibold text-n-800">{name(move.inId)}</span>
      </>
    );
  }
  return (
    <>
      <span className="text-n-500 line-through decoration-n-300">{name(move.outId)}</span>
      <span className="mx-1.5 text-n-300">→</span>
      <span className="font-semibold text-n-800">{name(move.inId)}</span>
    </>
  );
}

function PlayerCard({
  pick, player, teams, gw, fixtures, planned, muted, swap, onOpen,
}: {
  pick: FplPick;
  player: FplPlayer | undefined;
  teams: Map<number, FplTeam>;
  gw: number;
  fixtures: FplFixture[];
  planned: boolean;
  muted?: boolean;
  swap?: SwapState;
  onOpen: () => void;
}) {
  if (!player) return <div className="w-[76px] sm:w-[104px]" />;
  const flag = availability(player);
  const call = priceCall(player.price);
  const opps = fixturesFor(fixtures, player.team, gw);
  return (
    <button
      type="button"
      onClick={onOpen}
      title={swap?.role === "blocked" ? swap.reason : flag?.text}
      aria-disabled={swap?.role === "blocked"}
      className={clsx(
        "group relative flex w-[76px] flex-col items-center rounded-lg border bg-n-0 px-1 pt-2 pb-1.5 text-center transition-[border-color,transform,opacity] duration-[120ms] sm:w-[104px] sm:px-1.5",
        swap?.role === "blocked" ? "cursor-not-allowed" : "hover:-translate-y-px hover:border-rust-300",
        swap?.role === "source" && "border-rust-500 ring-2 ring-rust-200",
        swap?.role === "target" && "border-rust-400 ring-2 ring-rust-100",
        !swap && (planned ? "border-dashed border-rust-400" : "border-n-100"),
        swap?.role === "blocked" ? "border-n-100 opacity-40" : muted && "opacity-80",
      )}
    >
      {(pick.captain || pick.vice) && (
        <span
          className={clsx(
            "absolute -top-2 -left-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full font-num text-[10px] font-bold",
            pick.captain ? "bg-n-900 text-n-0" : "border border-n-300 bg-n-0 text-n-600",
          )}
        >
          {pick.captain ? "C" : "V"}
        </span>
      )}
      {flag && (
        <span
          aria-label={flag.text}
          className={clsx(
            "absolute -top-2 -right-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full text-[11px] font-bold text-n-0",
            flag.tone === "warn" ? "bg-warn" : "bg-danger",
          )}
        >
          !
        </span>
      )}
      {planned && (
        <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-rust-500 px-1.5 text-[9px] font-bold uppercase leading-4 tracking-wide text-white">
          New
        </span>
      )}
      <span className="font-num text-[9.5px] font-semibold uppercase tracking-[0.08em] text-n-400">
        {teams.get(player.team)?.short} · {POSITIONS[player.position]}
      </span>
      <span className="mt-0.5 w-full truncate text-[12px] font-semibold text-n-900 sm:text-[13px]">{player.webName}</span>
      <span className="mt-1">
        <Fixtures opps={opps} teams={teams} size="sm" />
      </span>
      <span className="mt-1 hidden w-full justify-between px-0.5 font-num text-[10.5px] text-n-400 sm:flex">
        <span>
          {fmtPrice(player.cost)} <PriceArrow call={call} />
        </span>
        <span title="Form: average points over the last 30 days">↗ {player.form.toFixed(1)}</span>
      </span>
    </button>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: "danger" }) {
  return (
    <div className="rounded-md bg-n-50 py-2">
      <dd className={clsx("font-num text-[18px] leading-6 font-semibold", tone === "danger" ? "text-danger" : "text-n-900")}>{value}</dd>
      <dt className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-n-400">{label}</dt>
    </div>
  );
}

function StepButton({ dir, disabled, onClick }: { dir: "prev" | "next"; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={dir === "prev" ? "Previous gameweek" : "Next gameweek"}
      className="flex h-9 w-9 items-center justify-center rounded-full border border-n-200 bg-n-0 text-n-600 transition-colors duration-[120ms] hover:border-rust-300 hover:text-rust-700 disabled:opacity-30"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d={dir === "prev" ? "M10 3L5 8l5 5" : "M6 3l5 5-5 5"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** Halfway line, centre circle and the two boxes - hairlines, nothing more. */
function PitchLines() {
  const line = "var(--color-n-200)";
  return (
    <svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 400 300" preserveAspectRatio="none">
      <rect x="6" y="6" width="388" height="288" fill="none" stroke={line} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <line x1="6" y1="150" x2="394" y2="150" stroke={line} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <ellipse cx="200" cy="150" rx="40" ry="30" fill="none" stroke={line} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <rect x="120" y="6" width="160" height="44" fill="none" stroke={line} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <rect x="120" y="250" width="160" height="44" fill="none" stroke={line} strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
