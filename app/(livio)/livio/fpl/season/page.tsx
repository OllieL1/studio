import type { Metadata } from "next";
import { getViewedEntry } from "@/lib/fpl";
import { loadOverview } from "@/lib/fplData";
import { fmtPrice, fmtRank } from "@/lib/livio/fpl";
import { Card, Eyebrow, Stat } from "@/components/ui";
import { LineChart } from "@/components/charts/LineChart";
import { BarChart } from "@/components/charts/BarChart";
import { PointsChart, RankChart } from "@/components/livio/fpl/SeasonCharts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "FPL season" };

/** The season so far: points against the field, rank, money and the bench. */
export default async function FplSeasonPage() {
  const viewed = await getViewedEntry();
  if (!viewed) return null;
  const { entryId } = viewed;
  const res = await loadOverview(entryId);
  if (!res.ok) return null;
  const { history, bootstrap } = res.data;

  const weeks = history.current;
  const events = new Map(bootstrap.events.map((e) => [e.id, e]));
  const chipIn = new Map(history.chips.map((c) => [c.event, c.name]));

  const best = weeks.reduce((a, b) => (b.points > a.points ? b : a), weeks[0]);
  const worst = weeks.reduce((a, b) => (b.points < a.points ? b : a), weeks[0]);
  const hits = weeks.reduce((s, w) => s + w.transfersCost, 0);
  const transfers = weeks.reduce((s, w) => s + w.transfers, 0);
  const bench = weeks.reduce((s, w) => s + w.benchPoints, 0);
  const beatAverage = weeks.filter((w) => {
    const avg = events.get(w.event)?.average;
    return avg != null && w.points > avg;
  }).length;
  const values = weeks.map((w) => w.value);
  const vMin = Math.min(...values);
  const vMax = Math.max(...values);

  if (weeks.length === 0) {
    return <Card className="p-8 text-center text-[13px] text-n-500">No gameweeks played yet.</Card>;
  }

  return (
    <div className="space-y-4">
      <Card className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-3 lg:grid-cols-5">
        <Stat fit label="Best week" value={String(best.points)} sub={`GW${best.event}`} />
        <Stat fit label="Worst week" value={String(worst.points)} sub={`GW${worst.event}`} />
        <Stat fit label="Beat the average" value={`${beatAverage}/${weeks.length}`} sub="weeks" />
        <Stat fit label="Transfers" value={String(transfers)} sub={hits ? `−${hits} points in hits` : "No hits"} />
        <Stat fit label="Left on the bench" value={String(bench)} sub="points" />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <Eyebrow>Points per gameweek</Eyebrow>
          <div className="mt-3">
            <PointsChart
              weeks={weeks.map((w) => ({
                gw: w.event,
                points: w.points,
                average: events.get(w.event)?.average ?? null,
                chip: chipIn.get(w.event) ?? null,
                hit: w.transfersCost,
              }))}
            />
          </div>
        </Card>

        <Card className="p-5">
          <Eyebrow>Overall rank</Eyebrow>
          <p className="mt-1 text-[12px] text-n-500">
            {fmtRank(res.data.entry.overallRank)} of {fmtRank(bootstrap.totalManagers)} - top{" "}
            {res.data.entry.overallRank ? `${Math.max(0.1, (res.data.entry.overallRank / bootstrap.totalManagers) * 100).toFixed(1)}%` : "-"}
          </p>
          <div className="mt-3">
            <RankChart points={weeks.map((w) => ({ gw: w.event, rank: w.overallRank }))} />
          </div>
        </Card>

        <Card className="p-5">
          <Eyebrow>Team value</Eyebrow>
          <p className="mt-1 text-[12px] text-n-500">
            Squad plus bank · {fmtPrice(values[0])} → {fmtPrice(values.at(-1)!)}
          </p>
          <div className="mt-3">
            <LineChart
              points={weeks.map((w) => ({ label: `GW${w.event}`, value: w.value }))}
              min={vMin - 5}
              max={vMax + 5}
              format="price"
              height={150}
            />
          </div>
        </Card>

        <Card className="p-5">
          <Eyebrow>Points left on the bench</Eyebrow>
          <p className="mt-1 text-[12px] text-n-500">What the four subs scored while they sat out.</p>
          <div className="mt-3">
            <BarChart
              bars={weeks.map((w) => ({ label: String(w.event), value: w.benchPoints, secondary: chipIn.get(w.event) === "bboost" ? "Bench Boost" : undefined }))}
              height={150}
              highlight="max"
            />
          </div>
        </Card>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
        <Card className="p-5">
          <details>
            <summary className="cursor-pointer text-[12.5px] font-semibold text-n-600 hover:text-n-900">Every gameweek as a table</summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-right font-num text-[12px]">
                <thead className="text-[10.5px] uppercase tracking-[0.06em] text-n-400">
                  <tr className="border-b border-n-100">
                    <th className="py-1.5 text-left font-semibold">GW</th>
                    <th className="font-semibold">Pts</th>
                    <th className="font-semibold">Avg</th>
                    <th className="font-semibold">GW rank</th>
                    <th className="font-semibold">Overall</th>
                    <th className="font-semibold">Moves</th>
                    <th className="font-semibold">Bench</th>
                    <th className="font-semibold">Value</th>
                  </tr>
                </thead>
                <tbody className="text-n-700">
                  {weeks.map((w) => (
                    <tr key={w.event} className="border-b border-n-50">
                      <td className="py-1.5 text-left">
                        {w.event}
                        {chipIn.get(w.event) && <span className="ml-1.5 font-sans text-[10px] font-bold text-rust-600">{chipIn.get(w.event)}</span>}
                      </td>
                      <td className="font-semibold text-n-900">{w.points}</td>
                      <td>{events.get(w.event)?.average ?? "-"}</td>
                      <td>{fmtRank(w.rank)}</td>
                      <td>{fmtRank(w.overallRank)}</td>
                      <td>
                        {w.transfers}
                        {w.transfersCost ? <span className="text-danger-ink"> (−{w.transfersCost})</span> : null}
                      </td>
                      <td>{w.benchPoints}</td>
                      <td>{fmtPrice(w.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Card>

        <Card className="p-5">
          <Eyebrow>Past seasons</Eyebrow>
          {history.past.length === 0 ? (
            <p className="mt-3 text-[12.5px] text-n-400">This is the first.</p>
          ) : (
            <ul className="mt-3 divide-y divide-n-100">
              {[...history.past].reverse().map((p) => (
                <li key={p.season} className="flex items-baseline justify-between gap-3 py-2 text-[12.5px]">
                  <span className="font-semibold text-n-700">{p.season}</span>
                  <span className="font-num text-n-500">
                    {p.points} pts · <span className="text-n-800" title={p.rank.toLocaleString("en-GB")}>{fmtRank(p.rank)}</span>
                    {p.topPct != null && <span className="ml-1.5 text-n-400">top {p.topPct}%</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
