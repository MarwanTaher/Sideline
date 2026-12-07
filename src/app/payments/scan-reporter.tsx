import { sqlClient } from "@/lib/db";
import { listPlayerScans } from "@/lib/multisport";
import { clubToday } from "@/lib/dues-summary";
import { MultisportReporter } from "@/app/season/billing-panels";

export async function PlayerScanReporter({ playerId, matchId }: { playerId: number; matchId: number | null }) {
  const [matches, scans] = await Promise.all([
    sqlClient.query(
      `SELECT m.id,m.played_on,m.season_id,s.name FROM matches m JOIN seasons s ON s.id=m.season_id
       WHERE s.subscription_enabled AND m.played_on<=$2 AND ($3::int IS NULL OR m.id=$3)
       AND (EXISTS(SELECT 1 FROM match_availability WHERE match_id=m.id AND player_id=$1 AND status='in')
         OR EXISTS(SELECT 1 FROM payment_participants WHERE match_id=m.id AND player_id=$1))
       ORDER BY m.played_on DESC,m.id DESC LIMIT 8`,
      [playerId, clubToday(), matchId],
    ),
    listPlayerScans(playerId),
  ]);
  if (!matches.length) return null;
  const seasons = [...new Set(matches.map((m) => Number(m.season_id)))];
  const unreported = matches.filter((m) => !scans.some((s) => s.matchId === Number(m.id))).length;
  // Open by default while the latest match is unreported, so nobody has to hunt for it.
  const latestUnreported = !scans.some((s) => s.matchId === Number(matches[0].id));

  return (
    <details
      open={latestUnreported}
      className="group mt-6 overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
        <span>
          <span className="block text-sm font-semibold">MultiSport</span>
          <span className="block text-xs text-neutral-500">Scanned your card? Get money off your next bill.</span>
        </span>
        <span className="shrink-0 text-xs font-medium text-emerald-700 group-open:hidden dark:text-emerald-300">
          {unreported ? "Report a scan" : "View"}
        </span>
      </summary>
      <div className="border-t border-black/5 px-4 pb-2 dark:border-white/10">
        {seasons.map((seasonId) => (
          <MultisportReporter
            key={seasonId}
            seasonId={seasonId}
            matches={matches
              .filter((m) => Number(m.season_id) === seasonId)
              .map((m) => ({ id: Number(m.id), playedOn: String(m.played_on) }))}
            scans={scans}
          />
        ))}
      </div>
    </details>
  );
}
