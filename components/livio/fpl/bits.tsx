import { clsx } from "@/lib/clsx";
import type { FplTeam, Opponent, PriceCall } from "@/lib/livio/fpl";

/**
 * Fixture difficulty, 1 (easiest) to 5, on the app's own semantic colours so
 * it follows the theme: two greens, a neutral, two reds. The number is always
 * printed too - colour never carries it alone.
 */
const FDR: Record<number, string> = {
  1: "bg-ok text-n-0 border-transparent",
  2: "bg-ok-soft text-ok-ink border-[color-mix(in_srgb,var(--color-ok)_30%,transparent)]",
  3: "bg-n-50 text-n-600 border-n-200",
  4: "bg-danger-soft text-danger-ink border-[color-mix(in_srgb,var(--color-danger)_30%,transparent)]",
  5: "bg-danger text-n-0 border-transparent",
};

/** The difficulty colours, for anything that wants to wear them (the drawer's tiles and list). */
export function fdrClass(difficulty: number): string {
  return FDR[difficulty] ?? FDR[3];
}

/** ▲ / ▼ when FPL's projections say a price change is close. */
export function PriceArrow({ call, className }: { call: PriceCall | null; className?: string }) {
  if (!call) return null;
  return (
    <span
      title={`Price ${call.dir} ${call.strength} ${call.when}`}
      aria-label={`Price ${call.dir} ${call.strength} ${call.when}`}
      className={clsx("font-semibold", call.dir === "rise" ? "text-ok-ink" : "text-danger-ink", className)}
    >
      {call.dir === "rise" ? "▲" : "▼"}
    </span>
  );
}

export function FixtureChip({
  opp,
  teams,
  size = "md",
}: {
  opp: Opponent;
  teams: Map<number, FplTeam>;
  size?: "sm" | "md";
}) {
  const t = teams.get(opp.opponent);
  return (
    <span
      title={`${opp.home ? "Home to" : "Away at"} ${t?.name ?? "?"} - difficulty ${opp.difficulty}`}
      className={clsx(
        "inline-flex items-center justify-center whitespace-nowrap rounded border font-num font-semibold",
        size === "sm" ? "px-1 text-[10px] leading-4" : "px-1.5 text-[11px] leading-[18px]",
        FDR[opp.difficulty] ?? FDR[3],
      )}
    >
      {t?.short ?? "?"} {opp.home ? "(H)" : "(a)"}
    </span>
  );
}

/** A blank gameweek: no game, no points. */
export function BlankChip({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      title="No game this gameweek"
      className={clsx(
        "inline-flex items-center justify-center rounded border border-dashed border-n-300 font-num font-semibold text-n-400",
        size === "sm" ? "px-1 text-[10px] leading-4" : "px-1.5 text-[11px] leading-[18px]",
      )}
    >
      Blank
    </span>
  );
}

export function Fixtures({ opps, teams, size }: { opps: Opponent[]; teams: Map<number, FplTeam>; size?: "sm" | "md" }) {
  if (opps.length === 0) return <BlankChip size={size} />;
  return (
    <span className="inline-flex flex-wrap justify-center gap-0.5">
      {opps.map((o) => (
        <FixtureChip key={o.fixtureId} opp={o} teams={teams} size={size} />
      ))}
    </span>
  );
}

export function DifficultyKey() {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-n-400">
      Easier
      {[1, 2, 3, 4, 5].map((d) => (
        <span key={d} className={clsx("inline-flex h-4 w-4 items-center justify-center rounded border font-num text-[9.5px] font-semibold", FDR[d])}>
          {d}
        </span>
      ))}
      Harder
    </span>
  );
}
