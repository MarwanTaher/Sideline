import { getFinanceSummary, listCashEvents, listMemberCredits } from "@/lib/payment-accounting";
import { formatMinor } from "@/lib/format-money";
import { FinanceForm } from "./finance-form";
import { sqlClient } from "@/lib/db";
import { PaymentReminderSettings } from "./reminder-settings";
import { listOpenDues } from "@/lib/dues";
import { UnmatchedCash } from "./unmatched-cash";
import { BankReconciliation } from "./bank-reconciliation";
import { CorrectionForm } from "./correction-form";
import { clubToday } from "@/lib/dues-summary";
import Link from "next/link";

export async function FinanceSection({ seasonId, canConfigureRules }: { seasonId: number; canConfigureRules: boolean }) {
  const [summary,credits,events,settings,unmatched,bills] = await Promise.all([getFinanceSummary(seasonId),listMemberCredits(),listCashEvents(seasonId),
    sqlClient.query("SELECT key,value FROM app_settings WHERE key IN ('payment_reminder_interval_days','payment_monthly_draft_day')"),
    sqlClient.query(`SELECT e.operation_key,e.player_id,e.reference,
      (e.amount_minor-COALESCE((SELECT SUM(amount_minor) FROM payment_cash_resolutions WHERE receipt_key=e.operation_key),0))::int AS remaining
      FROM payment_cash_events e WHERE e.season_id=$1 AND e.kind='receipt' AND e.request->>'unmatched'='true'
      AND e.amount_minor>COALESCE((SELECT SUM(amount_minor) FROM payment_cash_resolutions WHERE receipt_key=e.operation_key),0)
      ORDER BY e.occurred_at LIMIT 100`,[seasonId]),
    listOpenDues()]);
  const cards = [["Cash recorded",summary.cashMinor],["Member credit owed",summary.memberCreditMinor],
    ["Reserved pitch",summary.reservedMinor],["Unmatched cash held",summary.unmatchedMinor],["Available after commitments",summary.availableMinor]] as const;
  const defaultDue = new Date(`${clubToday()}T12:00:00Z`);
  defaultDue.setUTCDate(defaultDue.getUTCDate()+7);
  return (
    <section className="mt-6 space-y-4">
      <h2 className="text-lg font-semibold">Season cash, commitments and member credits</h2>
      {!summary.openingRecorded ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        Opening cash is not reconciled. These are recorded movements, not a verified bank balance.
        Legacy paid flags and the legacy surplus estimate are not imported as receipts.
      </p> : null}
      <div className="grid grid-cols-2 gap-3">
        {cards.map(([label,value]) => <div key={label} className="rounded-xl border border-black/10 p-3 dark:border-white/10">
          <p className="text-xs text-neutral-500">{label}</p><p className="text-xl font-semibold tabular-nums">{formatMinor(value)}</p>
        </div>)}
      </div>
      <p className="text-xs text-neutral-500">All amounts cover the selected season, not a consolidated bank account. Available = recorded cash - unpaid pitch commitments - unused member credit - unmatched cash held. Check archived-season liabilities before spending. Future unverified scans are not reserved savings.</p>
      <p className="text-sm">Reconciliation difference: {summary.reconciliationMinor == null ? "No cash checkpoint yet" : formatMinor(summary.reconciliationMinor)}</p>
      {canConfigureRules && !summary.openingRecorded ? <FinanceForm kind="opening" label="Approve reconciled opening cash" seasonId={seasonId} /> : null}
      <FinanceForm kind="checkpoint" label="Compare with bank / cash checkpoint" seasonId={seasonId} />
      <BankReconciliation />
      <PaymentReminderSettings days={Number(settings.find((s) => s.key==="payment_reminder_interval_days")?.value ?? 7)}
        draftDay={Number(settings.find((s) => s.key==="payment_monthly_draft_day")?.value ?? 25)} />
      <CorrectionForm defaultDue={defaultDue.toISOString().slice(0,10)} />
      <Link href={`/admin/payments?tab=audit&auditSeason=${seasonId}`} className="block text-sm underline">Full searchable audit history</Link>
      <h3 className="text-sm font-semibold">Unmatched bank / cash receipts</h3>
      <FinanceForm kind="unmatched" label="Record short, excess or unidentified money received" seasonId={seasonId} />
      {unmatched.map((row) => <UnmatchedCash key={`${row.operation_key}:${row.remaining}`} receiptKey={String(row.operation_key)}
        remaining={Number(row.remaining)} playerId={row.player_id == null ? null : Number(row.player_id)}
        reference={String(row.reference)} seasonId={seasonId}
        bills={bills.filter((bill) => bill.seasonId===seasonId && bill.payee==="group" && bill.currency==="PLN" && bill.amountMinor>0
          && (row.player_id == null || bill.payerPlayerId===Number(row.player_id)))} />)}
      <h3 className="text-sm font-semibold">Member credit and refund requests</h3>
      {credits.filter((c) => c.seasonId === seasonId).map((c) => <div key={`${c.playerId}:${c.remainingMinor}`} className="rounded-xl border border-black/10 p-3 dark:border-white/10">
        <p>{c.name}: <strong>{formatMinor(c.remainingMinor)}</strong>{c.requested ? " - refund requested" : ""}</p>
        <FinanceForm kind="refund" label="Record actual refund" seasonId={seasonId} playerId={c.playerId} defaultAmount={c.remainingMinor} />
      </div>)}
      <details>
        <summary className="cursor-pointer text-sm font-medium">Cash history (latest {events.length})</summary>
        <ul className="mt-2 space-y-3">{events.map((event) => <li key={event.key} className="border-t border-black/10 py-2 text-sm dark:border-white/10">
          <p>{event.occurredAt.slice(0,10)} - {event.kind}: <strong>{formatMinor(event.amountMinor)}</strong></p>
          <p className="text-xs text-neutral-500">{event.reference} - {event.actor}</p>
          {(event.kind === "facility" || event.kind === "opening") ? <FinanceForm kind="reversal" label="Record linked reversal"
            seasonId={seasonId} reverses={event.key} defaultAmount={-event.amountMinor} /> : null}
        </li>)}</ul>
      </details>
    </section>
  );
}
