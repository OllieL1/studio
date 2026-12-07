"use client";

import { useEffect, useMemo, useState } from "react";
import { fplPlayerRecent } from "@/app/fplActions";
import { clsx } from "@/lib/clsx";
import { fmtDayDate, fmtHM } from "@/lib/dates";
import {
  availability, checkMove, DEFCON_THRESHOLD, fixturesFor, fmtPrice, POSITIONS, priceCall,
  type FplEvent, type FplFixture, type FplPick, type FplPlayer, type FplTeam, type PlanMove, type PriceMeter,
} from "@/lib/livio/fpl";
import { Drawer } from "../Drawer";
import { Eyebrow, Pill } from "../../ui";
import { fdrClass, Fixtures, PriceArrow } from "./bits";

type Summary = NonNullable<Awaited<ReturnType<typeof fplPlayerRecent>>>;

/** How many weeks the "Coming up" tiles and the replacement list look ahead. */
const AHEAD = 3;

/**
 * One player: how they're doing, what's coming, and - the point of opening it
 * from the pitch - the changes you can plan for them this week: a transfer
 * out, a substitution, or the armband.
 */
export function PlayerDrawer({
  player, players, playerMap, teams, events, fixtures, gw, pick, picks, bank, sellPrice, priceOf, plannedMove,
  onPlan, onArmband, onSub, onUndo, onClose,
}: {
  player: FplPlayer;
  players: FplPlayer[];
  playerMap: Map<number, FplPlayer>;
  teams: Map<number, FplTeam>;
  events: FplEvent[];
  fixtures: FplFixture[];
  gw: number;
  /** This player's place in the squad this week. */
  pick: FplPick;
  picks: FplPick[];
  bank: number;
  sellPrice: number;
  priceOf: (id: number) => number;
  /** The move this week that bought this player, which can be undone here. */
  plannedMove: PlanMove | null;
  onPlan: (outId: number, inId: number) => void;
  onArmband: (kind: "captain" | "vice") => void;
  onSub: () => void;
  onUndo: (moveId: string) => void;
  onClose: () => void;
}) {
  const [summary, setSummary] = useState<Summary | null | "loading">("loading");
  const [replacing, setReplacing] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let live = true;
    setSummary("loading");
    fplPlayerRecent(player.id).then((r) => live && setSummary(r));
    return () => {
      live = false;
    };
  }, [player.id]);

  const team = teams.get(player.team);
  const flag = availability(player);
  const threshold = DEFCON_THRESHOLD[player.position];
  const ahead = events.filter((e) => e.id >= gw).slice(0, AHEAD);
  const starting = pick.slot <= 11;

  // Every game left from this week on, in order - doubles as two rows, blanks as one.
  const season = useMemo(() => {
    const gws = [...new Set(fixtures.map((f) => f.event!).filter((e) => e >= gw))].sort((a, b) => a - b);
    return gws.map((e) => ({ gw: e, opps: fixturesFor(fixtures, player.team, e) }));
  }, [fixtures, gw, player.team]);

  const candidates = useMemo(() => {
    if (!replacing) return [];
    const q = query.trim().toLowerCase();
    return players
      .filter((p) => p.position === player.position && !picks.some((k) => k.element === p.id) && p.status !== "u" && p.status !== "n")
      .filter((p) => !q || p.webName.toLowerCase().includes(q) || p.fullName.toLowerCase().includes(q) || teams.get(p.team)?.short.toLowerCase() === q)
      .map((p) => ({ p, problem: checkMove(picks, player.id, p.id, bank, playerMap, priceOf) }))
      .filter((c) => showAll || !c.problem)
      .sort((a, b) => b.p.form - a.p.form || b.p.totalPoints - a.p.totalPoints)
      .slice(0, 40);
  }, [replacing, query, showAll, players, player, picks, bank, playerMap, priceOf, teams]);

  const defconHits = summary && summary !== "loading" && threshold ? summary.defconGames.filter((d) => d >= threshold).length : null;
  const games = summary && summary !== "loading" ? summary.defconGames.length : null;

  return (
    <Drawer label={player.webName} onClose={onClose}>
      <div className="border-b border-n-100 px-5 pt-5 pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Eyebrow>
              {team?.name} · {POSITIONS[player.position]}
            </Eyebrow>
            <h2 className="font-display mt-1 truncate text-[24px] leading-8 font-semibold text-n-900">{player.webName}</h2>
            <p className="text-[12.5px] text-n-500">
              {player.fullName}
              {pick.captain && <span className="ml-2 font-semibold text-n-800">· Captain</span>}
              {pick.vice && <span className="ml-2 font-semibold text-n-800">· Vice</span>}
              {!starting && <span className="ml-2">· On the bench</span>}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md px-2 text-[20px] leading-7 text-n-400 hover:bg-n-50 hover:text-n-700">
            ×
          </button>
        </div>
        {flag && (
          <p className={clsx("mt-3 rounded-md px-3 py-2 text-[12.5px] leading-5", flag.tone === "warn" ? "bg-warn-soft text-warn-ink" : "bg-danger-soft text-danger-ink")}>
            {flag.text}
          </p>
        )}

        {/* This week's line-up changes. */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <LineupButton disabled={!starting || pick.captain} onClick={() => onArmband("captain")} title={!starting ? "Bring them into the XI first" : undefined}>
            {pick.captain ? "Captain" : "Make captain"}
          </LineupButton>
          <LineupButton disabled={!starting || pick.vice} onClick={() => onArmband("vice")} title={!starting ? "Bring them into the XI first" : undefined}>
            {pick.vice ? "Vice-captain" : "Make vice"}
          </LineupButton>
          <LineupButton onClick={onSub}>{starting ? "Substitute" : "Bring on / reorder"}</LineupButton>
        </div>
      </div>

      <div className="space-y-5 px-5 py-4">
        <dl className="grid grid-cols-4 gap-x-3 gap-y-3">
          <Num label="Price" value={fmtPrice(player.cost)} sub={player.costChangeStart ? `${player.costChangeStart > 0 ? "+" : "−"}${fmtPrice(Math.abs(player.costChangeStart)).slice(1)} season` : undefined} />
          <Num label="Sells for" value={fmtPrice(sellPrice)} />
          <Num label="Points" value={String(player.totalPoints)} />
          <Num label="Form" value={player.form.toFixed(1)} />
          <Num label="Per game" value={player.pointsPerGame.toFixed(1)} />
          <Num label="Owned" value={`${player.selectedBy.toFixed(1)}%`} />
          <Num label="xG" value={player.xg.toFixed(1)} sub={`${player.goals} scored`} />
          {threshold ? (
            <Num
              label="DefCon"
              value={String(player.defcon)}
              sub={defconHits != null && games ? `${threshold}+ in ${defconHits}/${games}` : `${player.defconPer90.toFixed(1)} per 90`}
              title={`Defensive contribution: ${player.defconPer90.toFixed(1)} per 90. ${threshold}+ in a game earns 2 points.`}
            />
          ) : (
            <Num label="Saves" value={String(player.saves)} sub={`${player.cleanSheets} clean sheets`} />
          )}
        </dl>

        <PriceSection meter={player.price} net={player.netTransfers} />

        <section>
          <Eyebrow className="mb-2">Coming up</Eyebrow>
          <div className="grid grid-cols-3 gap-2">
            {ahead.map((ev) => {
              const opps = fixturesFor(fixtures, player.team, ev.id);
              return (
                <div
                  key={ev.id}
                  className={clsx(
                    "rounded-md border px-2 py-2 text-center",
                    opps.length === 0 ? "border-dashed border-n-300 text-n-400" : fdrClass(Math.round(opps.reduce((s, o) => s + o.difficulty, 0) / opps.length)),
                  )}
                >
                  <p className="font-num text-[10.5px] font-semibold opacity-75">GW{ev.id}</p>
                  {opps.length === 0 ? (
                    <p className="mt-0.5 text-[13px] font-semibold">Blank</p>
                  ) : (
                    opps.map((o) => (
                      <p key={o.fixtureId} className="mt-0.5 font-num text-[13px] font-semibold">
                        {teams.get(o.opponent)?.short} {o.home ? "(H)" : "(a)"}
                      </p>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section>
          <Eyebrow className="mb-2">Recent gameweeks</Eyebrow>
          {summary === "loading" ? (
            <p className="text-[12px] text-n-400">Loading…</p>
          ) : !summary || summary.recent.length === 0 ? (
            <p className="text-[12px] text-n-400">Nothing played yet.</p>
          ) : (
            <div className="flex items-end gap-1.5">
              {summary.recent.map((r, i) => {
                const hit = threshold != null && r.defcon >= threshold;
                return (
                  <div
                    key={`${r.round}-${i}`}
                    className="flex flex-1 flex-col items-center"
                    title={`${r.minutes}′ · ${r.goals}G ${r.assists}A · ${r.bonus} bonus${threshold ? ` · DefCon ${r.defcon}` : ""}`}
                  >
                    <span className="font-num text-[11.5px] font-semibold text-n-800">{r.points}</span>
                    <span
                      className="mt-1 w-full rounded-t-[4px] bg-rust-400"
                      style={{ height: Math.max(3, Math.min(60, r.points * 4)), opacity: r.minutes ? 1 : 0.3 }}
                    />
                    <span className="mt-1 font-num text-[10px] text-n-400">
                      {teams.get(r.opponent)?.short}
                      {r.home ? "" : "*"}
                    </span>
                    <span className="font-num text-[9.5px] text-n-300">GW{r.round}</span>
                    {threshold != null && (
                      <span className={clsx("mt-0.5 font-num text-[9.5px]", hit ? "font-bold text-ok-ink" : "text-n-300")}>DC {r.defcon}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <p className="mt-1.5 text-[10.5px] text-n-400">* away{threshold ? ` · DC: defensive contribution, ${threshold}+ scores 2` : ""}</p>
        </section>

        <section className="border-t border-n-100 pt-4">
          {plannedMove ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12.5px] text-n-600">
                Planned in for <strong className="font-semibold text-n-800">{playerMap.get(plannedMove.outId)?.webName}</strong> this week.
              </p>
              <button
                type="button"
                onClick={() => onUndo(plannedMove.id)}
                className="rounded-md border border-n-200 px-3 py-1.5 text-[12.5px] font-semibold text-n-600 hover:bg-n-50"
              >
                Undo
              </button>
            </div>
          ) : !replacing ? (
            <button
              type="button"
              onClick={() => setReplacing(true)}
              className="w-full rounded-md bg-rust-500 px-3.5 py-2.5 text-[13px] font-semibold text-white transition-colors duration-[120ms] hover:bg-rust-600"
            >
              Plan a transfer out for GW{gw}
            </button>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <Eyebrow>Replace {player.webName}</Eyebrow>
                <span className="font-num text-[11.5px] text-n-500">Up to {fmtPrice(bank + sellPrice)}</span>
              </div>
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name or club (e.g. ARS)"
                className="block w-full rounded-md border border-n-200 bg-n-0 px-3 py-2 text-[13px] text-n-800 outline-none placeholder:text-n-400 focus:border-rust-400"
              />
              <label className="mt-2 flex items-center gap-2 text-[11.5px] text-n-500">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Show players I can&apos;t afford or fit
              </label>
              <ul className="mt-2 divide-y divide-n-100">
                {candidates.length === 0 && <li className="py-3 text-[12px] text-n-400">No one fits - try showing everyone.</li>}
                {candidates.map(({ p, problem }) => {
                  const f = availability(p);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        disabled={!!problem}
                        onClick={() => onPlan(player.id, p.id)}
                        title={problem ?? f?.text}
                        className="flex w-full items-center gap-2 py-2 text-left transition-colors hover:bg-n-50 disabled:opacity-50 disabled:hover:bg-transparent"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-[13px] font-semibold text-n-800">
                            <span className="truncate">{p.webName}</span>
                            {f && <Pill tone={f.tone === "warn" ? "warn" : "danger"} className="px-1.5 py-0 text-[9.5px]">!</Pill>}
                          </span>
                          <span className="font-num text-[11px] text-n-400">
                            {teams.get(p.team)?.short} · {fmtPrice(p.cost)} <PriceArrow call={priceCall(p.price)} /> · form {p.form.toFixed(1)} · {p.totalPoints} pts
                          </span>
                          {problem && <span className="block text-[11px] text-danger-ink">{problem}</span>}
                        </span>
                        <span className="flex shrink-0 gap-0.5">
                          {ahead.map((ev) => (
                            <Fixtures key={ev.id} opps={fixturesFor(fixtures, p.team, ev.id)} teams={teams} size="sm" />
                          ))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* The rest of the season, below a divider. */}
        <section className="border-t border-n-100 pt-4">
          <Eyebrow className="mb-2">Fixtures</Eyebrow>
          {season.length === 0 ? (
            <p className="text-[12px] text-n-400">No games left.</p>
          ) : (
            <ul className="divide-y divide-n-50">
              {season.flatMap(({ gw: e, opps }) =>
                opps.length === 0
                  ? [
                      <li key={`b${e}`} className="flex items-center gap-3 py-1.5 text-[12.5px] text-n-400">
                        <span className="w-10 font-num text-[11px]">GW{e}</span>
                        <span className="flex-1">Blank</span>
                      </li>,
                    ]
                  : opps.map((o) => {
                      const t = teams.get(o.opponent);
                      const when = o.kickoff ? new Date(o.kickoff) : null;
                      return (
                        <li key={o.fixtureId} className="flex items-center gap-3 py-1.5 text-[12.5px]">
                          <span className="w-10 font-num text-[11px] text-n-400">GW{e}</span>
                          <span className="min-w-0 flex-1 truncate text-n-800">
                            {t?.name} <span className="text-n-400">{o.home ? "(H)" : "(a)"}</span>
                          </span>
                          <span className="font-num text-[11px] text-n-400">{when ? `${fmtDayDate(when)} ${fmtHM(when)}` : "TBC"}</span>
                          <span className={clsx("inline-flex h-5 w-5 items-center justify-center rounded border font-num text-[10.5px] font-semibold", fdrClass(o.difficulty))} title={`Difficulty ${o.difficulty}`}>
                            {o.difficulty}
                          </span>
                        </li>
                      );
                    }),
              )}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}

/**
 * FPL's price meter: how far towards a change the player is (±100% and it
 * happens overnight), and what the next three nights look like.
 */
function PriceSection({ meter, net }: { meter: PriceMeter; net: number }) {
  const call = priceCall(meter, 1);
  const locked = meter.lockedUntil && new Date(meter.lockedUntil).getTime() > Date.now() ? new Date(meter.lockedUntil) : null;
  const pct = Math.max(-100, Math.min(100, meter.progress));
  const nights = ["Tonight", "Tomorrow", "Night after"];
  const fmtNet = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n) >= 1000 ? `${(Math.abs(n) / 1000).toFixed(1)}k` : Math.abs(n)}`;
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between">
        <Eyebrow>Price change</Eyebrow>
        <span className="font-num text-[11px] text-n-400">{fmtNet(net)} net transfers this GW</span>
      </div>
      {/* A centred meter: falls fill left, rises fill right. */}
      <div className="relative h-2 rounded-full bg-n-100">
        <span className="absolute inset-y-0 left-1/2 w-px bg-n-300" />
        <span
          className={clsx("absolute inset-y-0 rounded-full", pct >= 0 ? "left-1/2 bg-ok" : "right-1/2 bg-danger")}
          style={{ width: `${Math.abs(pct) / 2}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between font-num text-[10px] text-n-400">
        <span>Fall</span>
        <span className="font-semibold text-n-700">
          {meter.progress > 0 ? "+" : ""}
          {meter.progress.toFixed(1)}%
        </span>
        <span>Rise</span>
      </div>
      {locked ? (
        <p className="mt-2 text-[12px] text-n-500">Just changed - locked until {fmtDayDate(locked)} {fmtHM(locked)}.</p>
      ) : (
        <div className="mt-2 grid grid-cols-3 gap-2">
          {[...meter.projections].sort((a, b) => a.offset - b.offset).slice(0, 3).map((p) => (
            <div key={p.offset} className="rounded-md bg-n-50 px-2 py-1.5 text-center">
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-n-400">{nights[p.offset] ?? `+${p.offset}`}</p>
              <p className={clsx("font-num text-[12.5px] font-semibold", p.likelihood >= 3 ? "text-ok-ink" : p.likelihood <= -3 ? "text-danger-ink" : "text-n-700")}>
                {p.likelihood >= 3 ? "▲ " : p.likelihood <= -3 ? "▼ " : ""}
                {p.progress > 0 ? "+" : ""}
                {p.progress.toFixed(0)}%
              </p>
            </div>
          ))}
        </div>
      )}
      {call && !locked && (
        <p className="mt-2 text-[12px] text-n-500">
          A {call.dir} looks <strong className="font-semibold text-n-700">{call.strength}</strong> {call.when}
          {call.dir === "rise" ? " - you'd only keep half of it when selling." : "."}
        </p>
      )}
    </section>
  );
}

function LineupButton({ children, disabled, onClick, title }: { children: React.ReactNode; disabled?: boolean; onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-8 rounded-md border border-n-200 bg-n-0 px-3 text-[12.5px] font-semibold text-n-700 transition-colors duration-[120ms] hover:border-rust-300 hover:text-rust-700 disabled:border-n-100 disabled:text-n-400 disabled:hover:text-n-400"
    >
      {children}
    </button>
  );
}

function Num({ label, value, sub, title }: { label: string; value: string; sub?: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-[10px] font-semibold uppercase tracking-[0.06em] text-n-400">{label}</dt>
      <dd className="font-num text-[15px] leading-6 font-semibold text-n-900">{value}</dd>
      {sub && <dd className="truncate font-num text-[10.5px] text-n-400">{sub}</dd>}
    </div>
  );
}
