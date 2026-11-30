import type { SubscriptionSeason } from "@/lib/season-subscriptions";
import {
  getBillingSummary,
  getPaymentDetails,
  getRoundingLedger,
  getSeasonRates,
  getSeatCapGap,
  listInvoicePeriods,
  listInvoices,
  listOutstandingInvoices,
  listWithdrawnWithOpenInvoices,
} from "@/lib/season-billing";
import { listPendingScans } from "@/lib/multisport";
import { getFundBalance, listAdjustments, listFundEntries } from "@/lib/season-fund";
import BillingAdmin from "@/app/admin/accounts/billing-admin";
import FundAdmin from "@/app/admin/accounts/fund-admin";
import { FinanceSection } from "./finance-section";
import { sqlClient } from "@/lib/db";
import { z } from "zod";

/**
 * Admin ▸ Payments ▸ Billing: season rates and transfer details, invoices
 * (with drafts to publish), MultiSport review, leftover credit, and the group
 * fund with its ledger history. Formerly Admin ▸ Billing.
 */
export async function BillingSection({
  season,
  periodParam,
  canConfigureRules,
}: {
  season: SubscriptionSeason;
  periodParam?: string;
  canConfigureRules: boolean;
}) {
  const periods = await listInvoicePeriods(season.id);
  // Default to the newest billed month, so the panel opens on what's being collected.
  const period =
    periodParam && /^\d{4}-\d{2}$/.test(periodParam)
      ? periodParam
      : (periods[0] ?? new Date().toISOString().slice(0, 7));

  const [
    invoices,
    summary,
    pendingScans,
    rounding,
    fund,
    adjustments,
    rates,
    paymentDetails,
    outstandingInvoices,
    withdrawnWarnings,
    seatGap,
    fundEntries,
  ] = await Promise.all([
    listInvoices(season.id, period),
    getBillingSummary(season.id, period),
    listPendingScans(),
    getRoundingLedger(season.id),
    getFundBalance(season.id),
    listAdjustments(season.id),
    getSeasonRates(season.id),
    getPaymentDetails(season.id),
    listOutstandingInvoices(season.id),
    listWithdrawnWithOpenInvoices(season.id),
    getSeatCapGap(season.id, period),
    listFundEntries(season.id),
  ]);
  if (!rates) return null;
  const [balances,changes] = await Promise.all([sqlClient.query(`SELECT player_id,COALESCE(SUM(remaining_minor),0)::int AS credit
    FROM sideline_available_credits c WHERE season_id=$1
      AND NOT EXISTS(SELECT 1 FROM payment_refund_requests r WHERE r.season_id=c.season_id AND r.player_id=c.player_id AND r.resolved_at IS NULL)
    GROUP BY player_id`,[season.id]),
    sqlClient.query(`SELECT DISTINCT ON(invoice_id) invoice_id,before_state FROM payment_draft_changes
      WHERE season_id=$1 AND period=$2 AND operation='UPDATE' AND before_state->>'is_draft'='true' AND after_state->>'is_draft'='true'
      ORDER BY invoice_id,id DESC`,[season.id,period]),
  ]);
  const beforeSchema = z.object({ playing_days: z.number(),day_rate_minor: z.number(),split_between: z.number(),gross_minor: z.number(),due_date: z.string() });
  const previewInvoices = invoices.map((invoice) => {
    if (!invoice.isDraft) return invoice;
    const credit = Math.min(invoice.chargedMinor,Number(balances.find((balance) => Number(balance.player_id)===invoice.playerId)?.credit ?? 0));
    const change = changes.find((change) => Number(change.invoice_id)===invoice.id);
    return { ...invoice,creditMinor: credit,totalMinor: invoice.chargedMinor-credit,
      draftBefore: change ? beforeSchema.parse(change.before_state) : null };
  });

  return (
    <>
    <FinanceSection seasonId={season.id} canConfigureRules={canConfigureRules} />
    <BillingAdmin
      seasonId={season.id}
      canConfigureRules={canConfigureRules}
      seasonName={season.name}
      period={period}
      periods={periods}
      invoices={previewInvoices}
      summary={summary}
      rates={rates}
      paymentDetails={paymentDetails}
      pendingScans={pendingScans}
      outstandingInvoices={outstandingInvoices}
      withdrawnWarnings={withdrawnWarnings}
      leftoverCredits={[]}
      seatGap={seatGap}
      fundBalanceMinor={fund.balanceMinor}
      seasonEndDate={season.endDate}
      fund={
        <details><summary className="cursor-pointer text-sm text-neutral-500">Legacy surplus history (not cash accounting)</summary><FundAdmin
          seasonId={season.id}
          balance={fund}
          adjustments={adjustments}
          roundingLines={rounding.lines}
          entries={fundEntries}
        /></details>
      }
    />
    </>
  );
}
