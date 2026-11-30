import { sqlClient } from "@/lib/db";
import { getFinanceSummary } from "@/lib/payment-accounting";
import { formatMinor } from "@/lib/format-money";
import { FinanceForm } from "./finance-form";

export async function BankReconciliation() {
  const [summary,seasons,openings] = await Promise.all([
    getFinanceSummary(null),
    sqlClient.query(`SELECT e.season_id,COALESCE(s.name,'Outside a season') AS name,SUM(e.amount_minor) AS cash
      FROM payment_cash_events e LEFT JOIN seasons s ON s.id=e.season_id WHERE e.currency='PLN'
      GROUP BY e.season_id,s.name ORDER BY e.season_id NULLS LAST`),
    sqlClient.query(`SELECT e.operation_key,e.season_id,e.amount_minor,e.reference FROM payment_cash_events e WHERE e.kind='opening'
      AND NOT EXISTS(SELECT 1 FROM payment_cash_events r WHERE r.reverses=e.operation_key) ORDER BY e.created_at`),
  ]);
  return <details className="rounded-xl border border-black/10 p-3 text-sm dark:border-white/10">
    <summary className="cursor-pointer font-semibold">Consolidated bank / cash reconciliation (all seasons)</summary>
    <p className="mt-2">Recorded cash <strong>{formatMinor(summary.cashMinor)}</strong>;
      member credit {formatMinor(summary.memberCreditMinor)}; unpaid pitch {formatMinor(summary.reservedMinor)};
      held unmatched cash {formatMinor(summary.unmatchedMinor)}; available <strong>{formatMinor(summary.availableMinor)}</strong>.</p>
    <p className="mt-2 text-xs text-neutral-500">Includes archived seasons and cash outside a season, once per immutable movement, in PLN only.
      Never add a prior season&apos;s closing balance as another opening. A new season does not create new cash.
      Review distinct opening funds below; reverse duplicate openings before accepting a combined checkpoint.</p>
    <ul className="mt-2">{seasons.map((row) => <li key={String(row.season_id)}>{String(row.name)}: {formatMinor(Number(row.cash))}</li>)}</ul>
    <h3 className="mt-3 font-medium">Opening funds to verify</h3>
    {!openings.length ? <p className="text-amber-700 dark:text-amber-300">No opening funds recorded. Reconcile pre-cutover holdings before treating these totals as the bank balance.</p> : null}
    <ul>{openings.map((row) => <li key={String(row.operation_key)}>Season {Number(row.season_id)}:
      {" "}{formatMinor(Number(row.amount_minor))} - {String(row.reference)}</li>)}</ul>
    <p className="mt-3">Last checkpoint difference: {summary.reconciliationMinor==null ? "Not checked" : formatMinor(summary.reconciliationMinor)}.
      This compares the statement with the ledger at recording time, not later movements.</p>
    <FinanceForm kind="bank-checkpoint" label="Record combined bank and cash checkpoint" />
  </details>;
}
