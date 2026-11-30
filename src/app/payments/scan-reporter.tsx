import { sqlClient } from "@/lib/db";
import { listPlayerScans } from "@/lib/multisport";
import { clubToday } from "@/lib/dues-summary";
import { MultisportReporter } from "@/app/season/billing-panels";

export async function PlayerScanReporter({ playerId,matchId }: { playerId: number; matchId: number | null }) {
  const [matches,scans] = await Promise.all([
    sqlClient.query(`SELECT m.id,m.played_on,m.season_id,s.name FROM matches m JOIN seasons s ON s.id=m.season_id
      WHERE s.subscription_enabled AND m.played_on<=$2 AND ($3::int IS NULL OR m.id=$3)
      AND (EXISTS(SELECT 1 FROM match_availability WHERE match_id=m.id AND player_id=$1 AND status='in')
        OR EXISTS(SELECT 1 FROM payment_participants WHERE match_id=m.id AND player_id=$1))
      ORDER BY m.played_on DESC,m.id DESC LIMIT 20`,[playerId,clubToday(),matchId]),
    listPlayerScans(playerId),
  ]);
  if (!matches.length) return null;
  const seasons = [...new Set(matches.map((match) => Number(match.season_id)))];
  return <details className="mt-6 rounded-xl border border-black/10 p-3 dark:border-white/10">
    <summary className="cursor-pointer text-sm font-semibold">Report / check MultiSport scans (recent matches)</summary>
    {seasons.map((seasonId) => <section key={seasonId} className="mt-3">
      <h3 className="mb-2 text-sm font-semibold">{String(matches.find((match) => Number(match.season_id)===seasonId)?.name)}</h3>
      <MultisportReporter seasonId={seasonId}
        matches={matches.filter((match) => Number(match.season_id)===seasonId).map((match) => ({ id: Number(match.id),playedOn: String(match.played_on) }))}
        scans={scans} />
    </section>)}
  </details>;
}
