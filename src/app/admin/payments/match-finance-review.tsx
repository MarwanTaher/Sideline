import { sqlClient } from "@/lib/db";
import { formatMinor } from "@/lib/format-money";
import { FinanceForm } from "./finance-form";
import { MatchFinanceForm } from "./match-finance-form";
import { listMatchDues } from "@/lib/dues";
import { InboxSection } from "./inbox";
import { FacilityReviewForm } from "./facility-review-form";

export async function MatchFinanceReview({ matchId,seasonId }: { matchId: number; seasonId: number }) {
  const [jobs,participants,commitments,dues,scans,reviews] = await Promise.all([
    sqlClient.query(`SELECT j.status,j.last_error,s.review_note FROM payment_billing_jobs j
      LEFT JOIN payment_match_snapshots s ON s.match_id=j.match_id WHERE j.match_id=$1`,[matchId]),
    sqlClient.query(`SELECT pp.*,COALESCE(p.name,g.name) AS name,gc.scan_credit_minor,gc.paid_at,
      d.amount_minor AS payable,d.status AS fee_status FROM payment_participants pp
      LEFT JOIN players p ON p.id=pp.player_id LEFT JOIN match_guests g ON g.id=pp.guest_id
      LEFT JOIN guest_charges gc ON gc.match_id=pp.match_id AND
        ((pp.player_id IS NOT NULL AND gc.player_id=pp.player_id) OR (pp.guest_id IS NOT NULL AND gc.guest_id=pp.guest_id))
      LEFT JOIN dues d ON d.due_key='charge:'||gc.id
      WHERE pp.match_id=$1 ORDER BY pp.identity`,[matchId]),
    sqlClient.query(`SELECT b.*,COALESCE((SELECT -SUM(e.amount_minor) FROM payment_cash_events e
      WHERE e.match_id=b.match_id AND (e.kind='facility' OR (e.kind='reversal' AND e.reverses IN
        (SELECT operation_key FROM payment_cash_events WHERE kind='facility')))),0)::int AS actual,
      sideline_facility_basis(b.match_id) AS basis
      FROM payment_booking_commitments b WHERE match_id=$1`,[matchId]),
    listMatchDues(matchId),
    sqlClient.query(`SELECT COUNT(*) FILTER(WHERE status='pending')::int AS pending,
      COUNT(*) FILTER(WHERE status='approved' AND corrected_at IS NULL)::int AS approved FROM multisport_scans WHERE match_id=$1`,[matchId]),
    sqlClient.query(`SELECT r.*,r.basis=sideline_facility_basis(r.match_id) AS current FROM payment_facility_reviews r
      WHERE match_id=$1 ORDER BY r.id DESC LIMIT 1`,[matchId]),
  ]);
  const currentReview = reviews[0]?.current ? reviews[0] : null;
  const bill = currentReview ? Number(currentReview.vendor_bill_minor)
    : Math.max(Number(reviews[0]?.vendor_bill_minor ?? 0),commitments[0]?.waived ? 0 : Number(commitments[0]?.amount_minor ?? 0));
  const paid = Number(commitments[0]?.actual ?? 0);
  return <section className="mt-5 space-y-3 rounded-xl border border-black/10 p-4 dark:border-white/10">
    <h2 className="text-sm font-semibold">Matchday financial review</h2>
    <p className="text-sm">Billing: {jobs[0]?.status ? String(jobs[0].status) : "Awaiting commitment / match close"}</p>
    {jobs[0]?.last_error || jobs[0]?.review_note ? <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
      {String(jobs[0].last_error || jobs[0].review_note)}
    </p> : null}
    <ul className="divide-y divide-black/10 dark:divide-white/10">
      {participants.map((p) => <li key={String(p.identity)} className="py-2 text-sm">
        <p>{String(p.name)} ({String(p.identity)}) - {String(p.role)} - fee {formatMinor(Number(p.fee_minor))}
          {p.beneficiary_id ? ` - replacement for player ${p.beneficiary_id}` : ""}{p.waived_reason ? ` - waived: ${p.waived_reason}` : ""}</p>
        <p className="text-xs text-neutral-500">
          Scan discount {formatMinor(Number(p.scan_credit_minor ?? 0))}; payable {formatMinor(Number(p.payable ?? p.fee_minor))};
          {" "}{p.role === "core" ? "Monthly bill" : p.waived_reason ? "Waived" : String(p.fee_status ?? "Not issued")}
        </p>
        {p.role !== "core" && !p.waived_reason ? <MatchFinanceForm matchId={matchId} kind="waive" identity={String(p.identity)} /> : null}
        {p.guest_id ? <MatchFinanceForm matchId={matchId} kind="guest-scan" guestId={Number(p.guest_id)} /> : null}
      </li>)}
    </ul>
    {jobs.length ? <MatchFinanceForm matchId={matchId} kind="issue" /> : null}
    <details><summary className="cursor-pointer text-sm">Late participant correction</summary>
      <p className="mt-2 text-xs text-neutral-500">Review post-lock additions explicitly. Core membership at lock keeps monthly coverage; other additions commit the extra fee. Existing no-show commitments are not removed.</p>
      <MatchFinanceForm matchId={matchId} kind="add" />
    </details>
    <p className="text-sm">Scans: {Number(scans[0]?.approved ?? 0)} approved, {Number(scans[0]?.pending ?? 0)} awaiting review.</p>
    <p className="text-sm">Booking expected after approved scans: {commitments[0] ? formatMinor(Number(commitments[0].amount_minor)) : "No contract commitment linked - review before payment"}</p>
    {commitments[0] ? <p className="text-sm">Actual recorded facility payments: {formatMinor(Number(commitments[0].actual))};
      variance against expected: {formatMinor(Number(commitments[0].actual)-Number(commitments[0].amount_minor))}.
      {Number(commitments[0].legacy_paid_minor)>0 ? ` Historical facility-paid flag: ${formatMinor(Number(commitments[0].legacy_paid_minor))} (not verified cash).` : ""}
    </p> : null}
    {reviews[0] ? <p role="status" className="text-sm">
      Facility accepted {Number(reviews[0].accepted_count)} of {Number(reviews[0].approved_count)} app-approved scans.
      {" "}Vendor bill {formatMinor(Number(reviews[0].vendor_bill_minor))};
      variance from accepted-scan contract price {formatMinor(Number(reviews[0].vendor_bill_minor)-Number(reviews[0].expected_minor))}.
      {" "}{currentReview?.resolved && paid===bill && Number(scans[0]?.pending ?? 0)===0 ? "Resolved." : "Review remains open or is stale."}
      {" "}{String(reviews[0].reason)}
    </p> : null}
    {commitments[0] ? <FacilityReviewForm key={`${JSON.stringify(commitments[0].basis)}:${paid}:${reviews[0]?.operation_key ?? ""}`}
      matchId={matchId} basis={commitments[0].basis} paid={paid} approved={Number(scans[0]?.approved ?? 0)}
      bill={bill} accepted={Number(currentReview?.accepted_count ?? scans[0]?.approved ?? 0)} /> : null}
    <FinanceForm kind="facility" label="Record actual facility payment" seasonId={seasonId} matchId={matchId}
      key={`facility:${paid}:${bill}`} defaultAmount={Math.max(bill-paid,0)} />
    <InboxSection title="Fees awaiting receipt verification" dues={dues.filter((due) => due.status === "declared")}
      mode="confirm" empty="No sent fees awaiting verification." />
    <InboxSection title="Open match fees" dues={dues.filter((due) => due.status === "open")}
      mode="open" empty="No open match fees." />
  </section>;
}
