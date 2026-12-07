import { sqlClient } from "@/lib/db";
import { formatMinor } from "@/lib/format-money";
import { listMatchDues } from "@/lib/dues";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { FinanceForm } from "./finance-form";
import {
  CreateFeesButton,
  FacilityReviewForm,
  MatchFinanceForm,
  ReplacementSelect,
  ScanButton,
  type CoreOption,
  type LateCandidate,
} from "./match-finance-form";
import { InboxSection } from "./inbox";
import { Panel } from "./ui";

const ROLE: Record<string, string> = { core: "Core", extra: "Extra", replacement: "Replacement" };

function FeeStatus({ role, waived, status }: { role: string; waived: boolean; status: string | null }) {
  if (role === "core") return <Badge>Monthly bill</Badge>;
  if (waived) return <Badge>Waived</Badge>;
  if (status === "confirmed") return <Badge tone="success" dot>Paid</Badge>;
  if (status === "declared") return <Badge tone="info" dot>Says paid</Badge>;
  if (status === "open") return <Badge tone="warning" dot>Unpaid</Badge>;
  return <Badge>Not created</Badge>;
}

/** Admin view of one season match: who owes what, and what the venue costs. */
export async function MatchFinanceReview({ matchId, seasonId }: { matchId: number; seasonId: number }) {
  const [jobs, participants, commitments, dues, scans, reviews, candidates, coreOptions] = await Promise.all([
    sqlClient.query(
      `SELECT j.status,j.last_error,s.review_note FROM payment_billing_jobs j
       LEFT JOIN payment_match_snapshots s ON s.match_id=j.match_id WHERE j.match_id=$1`,
      [matchId],
    ),
    sqlClient.query(
      `SELECT pp.*,COALESCE(p.name,g.name) AS name,b.name AS beneficiary_name,gc.scan_credit_minor,
         d.amount_minor AS payable,d.status AS fee_status,
         EXISTS(SELECT 1 FROM multisport_scans ms WHERE ms.match_id=pp.match_id AND ms.status='approved' AND ms.corrected_at IS NULL
           AND ((pp.guest_id IS NOT NULL AND ms.guest_id=pp.guest_id) OR (pp.player_id IS NOT NULL AND ms.player_id=pp.player_id))) AS scanned
       FROM payment_participants pp
       LEFT JOIN players p ON p.id=pp.player_id LEFT JOIN match_guests g ON g.id=pp.guest_id
       LEFT JOIN players b ON b.id=pp.beneficiary_id
       LEFT JOIN guest_charges gc ON gc.match_id=pp.match_id AND
         ((pp.player_id IS NOT NULL AND gc.player_id=pp.player_id) OR (pp.guest_id IS NOT NULL AND gc.guest_id=pp.guest_id))
       LEFT JOIN dues d ON d.due_key='charge:'||gc.id
       WHERE pp.match_id=$1 ORDER BY pp.role,COALESCE(p.name,g.name)`,
      [matchId],
    ),
    sqlClient.query(
      `SELECT b.*,COALESCE((SELECT -SUM(e.amount_minor) FROM payment_cash_events e
         WHERE e.match_id=b.match_id AND (e.kind='facility' OR (e.kind='reversal' AND e.reverses IN
           (SELECT operation_key FROM payment_cash_events WHERE kind='facility')))),0)::int AS actual,
         sideline_facility_basis(b.match_id) AS basis
       FROM payment_booking_commitments b WHERE match_id=$1`,
      [matchId],
    ),
    listMatchDues(matchId),
    sqlClient.query(
      `SELECT COUNT(*) FILTER(WHERE status='pending')::int AS pending,
         COUNT(*) FILTER(WHERE status='approved' AND corrected_at IS NULL)::int AS approved
       FROM multisport_scans WHERE match_id=$1`,
      [matchId],
    ),
    sqlClient.query(
      `SELECT r.*,r.basis=sideline_facility_basis(r.match_id) AS current FROM payment_facility_reviews r
       WHERE match_id=$1 ORDER BY r.id DESC LIMIT 1`,
      [matchId],
    ),
    sqlClient.query(
      `SELECT 'p:'||p.id AS identity,p.name,
         EXISTS(SELECT 1 FROM match_availability a WHERE a.match_id=$1 AND a.player_id=p.id AND a.status='in') AS suggested
       FROM players p WHERE NOT EXISTS(SELECT 1 FROM payment_participants pp WHERE pp.match_id=$1 AND pp.player_id=p.id)
       UNION ALL
       SELECT 'g:'||g.id,g.name||' (guest)',true FROM match_guests g
       WHERE g.match_id=$1 AND g.status='approved'
         AND NOT EXISTS(SELECT 1 FROM payment_participants pp WHERE pp.match_id=$1 AND pp.guest_id=g.id)
       ORDER BY 3 DESC,2`,
      [matchId],
    ),
    sqlClient.query(
      `SELECT p.id,p.name,
         EXISTS(SELECT 1 FROM match_availability a WHERE a.match_id=$1 AND a.player_id=p.id AND a.status='out') AS absent
       FROM payment_match_snapshots s CROSS JOIN LATERAL jsonb_array_elements_text(s.rules->'core_ids') c(id)
       JOIN players p ON p.id=c.id::integer
       WHERE s.match_id=$1 AND NOT EXISTS(SELECT 1 FROM payment_participants pp WHERE pp.match_id=$1 AND pp.player_id=p.id)
       ORDER BY 3 DESC,p.name`,
      [matchId],
    ),
  ]);

  const job = jobs[0];
  const booking = commitments[0];
  const review = reviews[0];
  const currentReview = review?.current ? review : null;
  const paid = Number(booking?.actual ?? 0);
  const bill = currentReview
    ? Number(currentReview.vendor_bill_minor)
    : Math.max(Number(review?.vendor_bill_minor ?? 0), booking?.waived ? 0 : Number(booking?.amount_minor ?? 0));
  const left = Math.max(bill - paid, 0);
  const pendingScans = Number(scans[0]?.pending ?? 0);
  const approvedScans = Number(scans[0]?.approved ?? 0);
  const settled = Boolean(currentReview?.resolved) && paid === bill && pendingScans === 0;
  const lateCandidates: LateCandidate[] = candidates.map((c) => ({
    identity: String(c.identity),
    name: String(c.name),
    suggested: Boolean(c.suggested),
  }));
  const cores: CoreOption[] = coreOptions.map((c) => ({ id: Number(c.id), name: String(c.name), absent: Boolean(c.absent) }));

  return (
    <>
      {job && (job.status === "error" || job.status === "pending" || job.review_note) ? (
        <Banner tone="warning" alert={false} className="mt-5">
          <p className="font-medium">
            {job.status === "error" ? "Fees couldn't be created" : job.status === "pending" ? "Fees not created yet" : "Check before creating fees"}
          </p>
          {job.last_error || job.review_note ? <p className="mt-0.5 text-xs">{String(job.last_error || job.review_note)}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <CreateFeesButton matchId={matchId} />
          </div>
        </Banner>
      ) : null}

      <Panel
        title="Players"
        subtitle={participants.length ? `${participants.length} at the lock` : "Appears once sign-ups lock."}
        action={
          participants.length ? (
            <MatchFinanceForm matchId={matchId} kind="add" label="Add a late player" candidates={lateCandidates} variant="secondary" />
          ) : undefined
        }
        flush
      >
        {participants.length === 0 ? null : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {participants.map((p) => {
              const role = String(p.role);
              const waived = Boolean(p.waived_reason);
              const scanOff = Number(p.scan_credit_minor ?? 0);
              const amount = Number(p.payable ?? p.fee_minor);
              const unpaidFee = role !== "core" && !waived && p.fee_status !== "confirmed";
              const reassignable = role !== "core" && !waived && (p.fee_status == null || p.fee_status === "open");
              return (
                <li key={String(p.identity)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {String(p.name)}
                      <FeeStatus role={role} waived={waived} status={p.fee_status == null ? null : String(p.fee_status)} />
                    </p>
                    <p className="text-xs text-neutral-500">
                      {ROLE[role] ?? role}
                      {p.beneficiary_name ? ` for ${p.beneficiary_name}` : ""}
                      {p.guest_id ? " · guest" : ""}
                      {scanOff > 0 ? ` · MultiSport −${formatMinor(scanOff)}` : ""}
                      {waived ? ` · ${p.waived_reason}` : ""}
                    </p>
                  </div>
                  {role !== "core" ? (
                    <span className={`font-semibold tabular-nums ${waived ? "text-neutral-400 line-through" : ""}`}>{formatMinor(amount)}</span>
                  ) : null}
                  {reassignable ? (
                    <ReplacementSelect
                      key={`${p.identity}:${p.beneficiary_id ?? ""}`}
                      matchId={matchId}
                      identity={String(p.identity)}
                      current={p.beneficiary_id == null ? null : Number(p.beneficiary_id)}
                      options={
                        p.beneficiary_id != null && !cores.some((c) => c.id === Number(p.beneficiary_id))
                          ? [...cores, { id: Number(p.beneficiary_id), name: String(p.beneficiary_name ?? "core player"), absent: true }]
                          : cores
                      }
                    />
                  ) : null}
                  {p.scanned ? (
                    <Badge tone="success">Scanned</Badge>
                  ) : (
                    <ScanButton
                      matchId={matchId}
                      playerId={p.player_id ? Number(p.player_id) : undefined}
                      guestId={p.guest_id ? Number(p.guest_id) : undefined}
                    />
                  )}
                  {unpaidFee ? <MatchFinanceForm matchId={matchId} kind="waive" identity={String(p.identity)} label="Waive" /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <InboxSection title="Players say they paid" dues={dues.filter((d) => d.status === "declared")} mode="confirm" empty="" hideWhenEmpty />
      <InboxSection title="Not paid yet" dues={dues.filter((d) => d.status === "open")} mode="open" empty="" hideWhenEmpty />

      <Panel
        title={
          <span className="flex items-center gap-2">
            Venue
            {booking ? (settled ? <Badge tone="success" dot>Settled</Badge> : left > 0 ? <Badge tone="warning" dot>To pay</Badge> : <Badge tone="info">Check bill</Badge>) : null}
          </span>
        }
      >
        {booking ? (
          <>
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-xs text-neutral-500">Cost</dt>
                <dd className="font-semibold tabular-nums">{formatMinor(bill)}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Paid</dt>
                <dd className="font-semibold tabular-nums">{formatMinor(paid)}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Left</dt>
                <dd className={`font-semibold tabular-nums ${left > 0 ? "text-amber-700 dark:text-amber-300" : ""}`}>{formatMinor(left)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-neutral-500">
              MultiSport: {approvedScans} approved{pendingScans ? `, ${pendingScans} waiting` : ""}
              {review ? ` · venue accepted ${Number(review.accepted_count)}` : ""}
              {Number(booking.legacy_paid_minor) > 0 ? ` · ${formatMinor(Number(booking.legacy_paid_minor))} marked paid before the new system` : ""}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {left > 0 ? (
                <FinanceForm
                  kind="facility"
                  label={`Pay ${formatMinor(left)}`}
                  variant="primary"
                  seasonId={seasonId}
                  matchId={matchId}
                  key={`facility:${paid}:${bill}`}
                  defaultAmount={left}
                  defaultReference="Venue payment"
                />
              ) : null}
              <FacilityReviewForm
                key={`${JSON.stringify(booking.basis)}:${paid}:${review?.operation_key ?? ""}`}
                matchId={matchId}
                basis={booking.basis}
                paid={paid}
                approved={approvedScans}
                bill={bill}
                accepted={Number(currentReview?.accepted_count ?? approvedScans)}
              />
            </div>
          </>
        ) : (
          <p className="text-sm text-neutral-500">No booking linked to this match.</p>
        )}
      </Panel>
    </>
  );
}
