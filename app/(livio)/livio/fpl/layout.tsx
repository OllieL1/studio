import type { Route } from "next";
import Link from "next/link";
import { getViewedEntry } from "@/lib/fpl";
import { loadOverview } from "@/lib/fplData";
import { CHIP_LABELS, fmtPrice, fmtRank } from "@/lib/livio/fpl";
import { fmtAgo, fmtDayDate, fmtHM, fmtRelative } from "@/lib/dates";
import { Card, EmptyState, Eyebrow, Pill, Stat } from "@/components/ui";
import { FplTabs, RefreshButton, TeamSearch, ViewingBanner, ViewMyTeamButton } from "@/components/livio/fpl/FplChrome";

export const dynamic = "force-dynamic";

/**
 * The FPL tab's frame: the team at a glance, then Team / Season / Leagues.
 * Without a team ID, or with FPL unreachable and nothing saved, it explains
 * that instead of rendering the page below.
 */
export default async function FplLayout({ children }: { children: React.ReactNode }) {
  const viewed = await getViewedEntry();

  if (!viewed) {
    return (
      <div className="space-y-6">
        <Heading />
        <Card>
          <EmptyState
            title="Which team is yours?"
            body="Add your FPL team ID in Preferences - it's the number after /entry/ in your points link. No login needed."
            action={
              <Link href={"/livio/preferences" as Route} className="rounded-md bg-rust-500 px-3.5 py-2 text-[12.5px] font-semibold text-white hover:bg-rust-600">
                Open Preferences
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const res = await loadOverview(viewed.entryId);
  if (!res.ok) {
    return (
      <div className="space-y-6">
        <Heading />
        <Card>
          <EmptyState
            title="FPL isn't answering"
            body={res.error}
            action={
              <div className="flex items-center gap-2">
                <RefreshButton label="Try again" />
                {!viewed.own && <ViewMyTeamButton />}
              </div>
            }
          />
        </Card>
      </div>
    );
  }

  const o = res.data;
  const last = o.history.current.at(-1);
  const prev = o.history.current.at(-2);
  const rankMove = last?.overallRank && prev?.overallRank ? prev.overallRank - last.overallRank : null;
  const next = o.upcoming[0];
  const deadline = next ? new Date(next.deadline) : null;
  // Chips come in halves: show the ones playable now, and when the next set opens.
  const nextGw = next?.id ?? 39;
  const chipNames = o.chipsLeft.filter((c) => c.startEvent <= nextGw).map((c) => CHIP_LABELS[c.name] ?? c.name);
  const laterSet = o.chipsLeft.find((c) => c.startEvent > nextGw)?.startEvent;

  return (
    <div className="space-y-6">
      <Heading name={o.entry.name} sub={`${o.entry.manager}${o.current ? ` · ${o.current.name}${o.current.finished ? " done" : " in play"}` : ""}`} />
      {!viewed.own && <ViewingBanner name={o.entry.name} hasOwn={viewed.mine != null} />}

      <Card className="p-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
          <Stat
            fit
            label={o.current ? `${o.current.name.replace("Gameweek", "GW")} points` : "GW points"}
            value={String(last?.points ?? 0)}
            sub={o.current?.average != null ? `Average ${o.current.average}${o.current.highest ? ` · top ${o.current.highest}` : ""}` : undefined}
            tone={last && o.current?.average != null ? (last.points >= o.current.average ? "var(--color-ok)" : undefined) : undefined}
          />
          <Stat
            fit
            label="Overall rank"
            value={fmtRank(o.entry.overallRank)}
            sub={rankMove == null ? undefined : rankMove >= 0 ? `▲ ${fmtRank(rankMove)} this week` : `▼ ${fmtRank(-rankMove)} this week`}
          />
          <Stat fit label="Total points" value={String(o.entry.overallPoints)} sub={`${o.history.current.length} gameweeks`} />
          <Stat
            fit
            label="Squad value"
            value={last ? fmtPrice(last.value - last.bank) : "-"}
            sub={last ? `${fmtPrice(last.bank)} in the bank` : undefined}
          />
          <Stat fit label="Free transfers" value={String(o.freeTransfers)} sub="Estimated" />
          <Stat
            fit
            label="Next deadline"
            value={deadline ? fmtRelative(deadline) : "-"}
            sub={deadline ? `${fmtDayDate(deadline)} · ${fmtHM(deadline)}` : "Season over"}
          />
        </div>
        {(chipNames.length > 0 || laterSet) && (
          <div className="mt-5 flex flex-wrap items-center gap-1.5 border-t border-n-100 pt-4">
            <Eyebrow className="mr-1">Chips left</Eyebrow>
            {chipNames.length === 0 && <span className="text-[12.5px] text-n-500">None this half</span>}
            {chipNames.map((c) => (
              <Pill key={c} tone="rust">{c}</Pill>
            ))}
            {laterSet && <span className="ml-1 text-[11.5px] text-n-400">A fresh set opens in GW{laterSet}</span>}
          </div>
        )}
      </Card>

      <FplTabs updated={fmtAgo(o.fetchedAt)} stale={o.stale} />
      {children}
    </div>
  );
}

function Heading({ name, sub }: { name?: string; sub?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <Eyebrow>Fantasy Premier League</Eyebrow>
        <h1 className="font-display mt-1 text-[34px] leading-10 font-semibold tracking-tight text-n-900">{name ?? "FPL"}</h1>
        {sub && <p className="mt-0.5 text-[13px] text-n-500">{sub}</p>}
      </div>
      <TeamSearch />
    </div>
  );
}
