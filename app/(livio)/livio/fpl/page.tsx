import type { Metadata } from "next";
import { getViewedEntry } from "@/lib/fpl";
import { loadOverview, loadTeam } from "@/lib/fplData";
import { Card, EmptyState } from "@/components/ui";
import { TeamView } from "@/components/livio/fpl/TeamView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "FPL" };

/** The squad over the next three gameweeks, and the transfer plan. The layout handles no team / no FPL. */
export default async function FplTeamPage() {
  const viewed = await getViewedEntry();
  if (!viewed) return null;
  const { entryId } = viewed;
  const overview = await loadOverview(entryId);
  if (!overview.ok) return null;
  const o = overview.data;

  const team = await loadTeam(o, viewed.own);
  if (!team.ok) {
    return (
      <Card>
        <EmptyState title="No squad to show" body={team.error} />
      </Card>
    );
  }

  return (
    <TeamView
      players={o.bootstrap.players}
      teams={o.bootstrap.teams}
      events={o.upcoming}
      fixtures={team.data.fixtures}
      basePicks={team.data.basePicks}
      baseEvent={team.data.baseEvent}
      bank={team.data.bank}
      sellPrices={team.data.sellPrices}
      moves={team.data.moves}
      freeTransfers={o.freeTransfers}
      scratch={!viewed.own}
    />
  );
}
