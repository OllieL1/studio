import type { Metadata, Route } from "next";
import Link from "next/link";
import { FplError, getViewedEntry, getLeague } from "@/lib/fpl";
import { loadOverview } from "@/lib/fplData";
import { fmtRank } from "@/lib/livio/fpl";
import type { FplLeagueRef } from "@/lib/fpl";
import { clsx } from "@/lib/clsx";
import { Card, EmptyState, Eyebrow } from "@/components/ui";
import { ViewTeamLink } from "@/components/livio/fpl/FplChrome";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "FPL leagues" };

/** Mini-leagues first, FPL's own big ones tucked away; one league's table at a time. */
export default async function FplLeaguesPage({ searchParams }: { searchParams: Promise<{ l?: string }> }) {
  const viewed = await getViewedEntry();
  if (!viewed) return null;
  const { entryId, mine, own } = viewed;
  const res = await loadOverview(entryId);
  if (!res.ok) return null;
  const leagues = res.data.entry.leagues;
  const mini = leagues.filter((l) => !l.system);
  const global = leagues.filter((l) => l.system);

  const { l } = await searchParams;
  const selectedId = Number(l) || mini[0]?.id || global[0]?.id;
  const selected = leagues.find((x) => x.id === selectedId);

  let table: Awaited<ReturnType<typeof getLeague>>["data"] | null = null;
  let error: string | null = null;
  if (selected) {
    try {
      table = (await getLeague(selected.id)).data;
    } catch (e) {
      error = e instanceof FplError ? e.message : "Couldn't load that league.";
    }
  }
  const leader = table?.standings[0]?.total ?? 0;
  const mineShown = table?.standings.some((s) => s.entry === entryId);

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <Card className="h-fit p-2">
        <div className="px-3 pt-2 pb-1"><Eyebrow>Mini-leagues</Eyebrow></div>
        {mini.length === 0 && <p className="px-3 py-2 text-[12.5px] text-n-400">None yet.</p>}
        {mini.map((x) => <LeagueLink key={x.id} league={x} active={x.id === selectedId} />)}
        {global.length > 0 && (
          <details className="mt-1 border-t border-n-100 pt-1" open={selected?.system}>
            <summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-n-400 hover:text-n-700">
              Global · {global.length}
            </summary>
            {global.map((x) => <LeagueLink key={x.id} league={x} active={x.id === selectedId} />)}
          </details>
        )}
      </Card>

      <Card className="p-5">
        {!selected ? (
          <EmptyState title="No leagues" body="Join a league in FPL and it shows up here." />
        ) : error ? (
          <EmptyState title="Couldn't load the table" body={error} />
        ) : table ? (
          <>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-[22px] leading-8 font-semibold text-n-900">{table.name}</h2>
              <p className="text-[12.5px] text-n-500">
                {own ? "You're" : "They're"} <span className="font-num font-semibold text-n-800">{fmtRank(selected.rank)}</span>
                {selected.size ? <> of {fmtRank(selected.size)}</> : null}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-[0.06em] text-n-400">
                  <tr className="border-b border-n-100 text-right">
                    <th className="w-14 py-2 text-left font-semibold">Rank</th>
                    <th className="text-left font-semibold">Team</th>
                    <th className="font-semibold">GW</th>
                    <th className="font-semibold">Total</th>
                    <th className="pr-1 font-semibold">Behind</th>
                  </tr>
                </thead>
                <tbody>
                  {table.standings.map((s) => {
                    const me = s.entry === entryId;
                    const isMine = !own && s.entry === mine;
                    return (
                      <tr key={s.entry} className={clsx("border-b border-n-50 text-right", me && "bg-rust-50")}>
                        <td className="py-2 pl-1 text-left font-num">
                          <span className="font-semibold text-n-800">{s.rank}</span>
                          <Move now={s.rank} was={s.lastRank} />
                        </td>
                        <td className="max-w-0 text-left">
                          {me ? (
                            <p className="truncate font-semibold text-rust-700">{s.teamName}</p>
                          ) : (
                            <ViewTeamLink entryId={s.entry} className="block font-semibold text-n-800">
                              {s.teamName}
                              {isMine && <span className="ml-1.5 text-[11px] font-medium text-n-400">(you)</span>}
                            </ViewTeamLink>
                          )}
                          <p className="truncate text-[11.5px] text-n-400">{s.manager}</p>
                        </td>
                        <td className="font-num text-n-600">{s.eventTotal}</td>
                        <td className="font-num font-semibold text-n-900">{s.total}</td>
                        <td className="pr-1 font-num text-n-400">{s.total === leader ? "-" : `−${leader - s.total}`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {table.hasMore && (
              <p className="mt-3 text-[11.5px] text-n-400">
                Showing the top {table.standings.length}.{!mineShown && selected.rank ? ` ${own ? "You're" : "They're"} ${fmtRank(selected.rank)}.` : ""}
              </p>
            )}
          </>
        ) : null}
      </Card>
    </div>
  );
}

function LeagueLink({ league, active }: { league: FplLeagueRef; active: boolean }) {
  return (
    <Link
      href={`/livio/fpl/leagues?l=${league.id}` as Route}
      className={clsx(
        "flex items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px] transition-colors duration-[120ms]",
        active ? "bg-rust-100 text-rust-700" : "text-n-700 hover:bg-n-50",
      )}
    >
      <span className="min-w-0 truncate font-medium">{league.name}</span>
      <span className="shrink-0 font-num text-[11.5px] text-n-500">
        {fmtRank(league.rank)}
        {league.size && league.size < 1000 ? <span className="text-n-400">/{league.size}</span> : null}
        {league.rank != null && league.lastRank != null && <Move now={league.rank} was={league.lastRank} />}
      </span>
    </Link>
  );
}

/** ▲ climbed, ▼ fell - with the number, so it's never colour alone. */
function Move({ now, was }: { now: number; was: number }) {
  if (!was || now === was) return null;
  const up = now < was;
  return (
    <span className={clsx("ml-1.5 text-[10.5px] font-semibold", up ? "text-ok-ink" : "text-danger-ink")}>
      {up ? "▲" : "▼"}
      {fmtRank(Math.abs(was - now))}
    </span>
  );
}
