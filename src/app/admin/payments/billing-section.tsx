import { z } from "zod";
import type { SubscriptionSeason } from "@/lib/season-subscriptions";
import {
  getBillingSummary,
  getSeasonRates,
  getSeatCapGap,
  listInvoicePeriods,
  listInvoices,
  listOutstandingInvoices,
  listWithdrawnWithOpenInvoices,
} from "@/lib/season-billing";
import { listPendingScans } from "@/lib/multisport";
import { sqlClient } from "@/lib/db";
import BillingAdmin from "@/app/admin/accounts/billing-admin";

/** Admin ▸ Payments ▸ Season bills: monthly bills, drafts to publish, who still owes and MultiSport scans. */
export async function BillingSection({ season, periodParam }: { season: SubscriptionSeason; periodParam?: string }) {
  const periods = await listInvoicePeriods(season.id);
  const period =
    periodParam && /^\d{4}-\d{2}$/.test(periodParam) ? periodParam : (periods[0] ?? new Date().toISOString().slice(0, 7));

  const [invoices, summary, pendingScans, rates, outstandingInvoices, withdrawnWarnings, seatGap] = await Promise.all([
    listInvoices(season.id, period),
    getBillingSummary(season.id, period),
    listPendingScans(),
    getSeasonRates(season.id),
    listOutstandingInvoices(season.id),
    listWithdrawnWithOpenInvoices(season.id),
    getSeatCapGap(season.id, period),
  ]);
  if (!rates) return null;

  const [balances, changes] = await Promise.all([
    sqlClient.query(
      `SELECT player_id,COALESCE(SUM(remaining_minor),0)::int AS credit
       FROM sideline_available_credits c WHERE season_id=$1
         AND NOT EXISTS(SELECT 1 FROM payment_refund_requests r WHERE r.season_id=c.season_id AND r.player_id=c.player_id AND r.resolved_at IS NULL)
       GROUP BY player_id`,
      [season.id],
    ),
    sqlClient.query(
      `SELECT DISTINCT ON(invoice_id) invoice_id,before_state FROM payment_draft_changes
       WHERE season_id=$1 AND period=$2 AND operation='UPDATE' AND before_state->>'is_draft'='true' AND after_state->>'is_draft'='true'
       ORDER BY invoice_id,id DESC`,
      [season.id, period],
    ),
  ]);
  const beforeSchema = z.object({
    playing_days: z.number(),
    day_rate_minor: z.number(),
    split_between: z.number(),
    gross_minor: z.number(),
    due_date: z.string(),
  });
  const previewInvoices = invoices.map((invoice) => {
    if (!invoice.isDraft) return invoice;
    const credit = Math.min(
      invoice.chargedMinor,
      Number(balances.find((b) => Number(b.player_id) === invoice.playerId)?.credit ?? 0),
    );
    const change = changes.find((c) => Number(c.invoice_id) === invoice.id);
    return {
      ...invoice,
      creditMinor: credit,
      totalMinor: invoice.chargedMinor - credit,
      draftBefore: change ? beforeSchema.parse(change.before_state) : null,
    };
  });

  return (
    <BillingAdmin
      seasonId={season.id}
      seasonName={season.name}
      period={period}
      periods={periods}
      invoices={previewInvoices}
      summary={summary}
      rates={rates}
      pendingScans={pendingScans}
      outstandingInvoices={outstandingInvoices}
      withdrawnWarnings={withdrawnWarnings}
      seatGap={seatGap}
    />
  );
}
