import "server-only";
import { sqlClient } from "./db";
import { FINANCE_SUMMARY_SQL } from "./payment-accounting-sql";

export type ReceiptBill = { key: string; amount: number; currency: string };
export type CashDetails = { key: string; amount: number; method: string; reference: string; occurredAt: string };
export type CreditBalance = { seasonId: number; seasonName: string; playerId: number; name: string; remainingMinor: number; requested: boolean };
export type FinanceSummary = {
  cashMinor: number; memberCreditMinor: number; reservedMinor: number; unmatchedMinor: number;
  availableMinor: number; openingRecorded: boolean; reconciliationMinor: number | null;
};
export type CashEvent = { key: string; kind: string; amountMinor: number; reference: string; actor: string; occurredAt: string };

export async function recordReceipt(bills: ReceiptBill[], details: CashDetails, actor: string, direct = false,existing: string | null = null): Promise<void> {
  if (direct) {
    if (bills.length !== 1) throw new Error("A direct transfer acknowledgement covers one legacy replacement.");
    await sqlClient.query("SELECT sideline_ack_direct($1,$2,$3,$4,$5)",
      [details.key,bills[0].key,details.amount,details.reference,actor]);
    return;
  }
  const currency = bills[0]?.currency;
  if (!currency) throw new Error("Choose at least one whole bill.");
  await sqlClient.query("SELECT sideline_record_receipt($1,$2::jsonb,$3,$4,$5,$6,$7::timestamptz,$8,$9)",
    [details.key,JSON.stringify(bills),details.amount,currency,details.method,details.reference,details.occurredAt,actor,existing]);
}

export async function refundMember(seasonId: number, playerId: number, details: CashDetails, note: string, actor: string): Promise<void> {
  await sqlClient.query("SELECT sideline_refund_credit($1,$2,$3,$4,false,$5,$6,$7,$8::timestamptz,$9)",
    [details.key,seasonId,playerId,details.amount,note,details.method,details.reference,details.occurredAt,actor]);
}

export async function postCash(seasonId: number, matchId: number | null, kind: "opening" | "facility" | "reversal",
  details: CashDetails, actor: string, reverses: string | null = null): Promise<void> {
  await sqlClient.query("SELECT sideline_post_cash($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10)",
    [details.key,seasonId,matchId,kind,details.amount,details.method,details.reference,details.occurredAt,actor,reverses]);
}

export async function listMemberCredits(playerId?: number): Promise<CreditBalance[]> {
  const rows = await sqlClient.query(`SELECT c.season_id,s.name AS season_name,c.player_id,p.name,SUM(c.remaining_minor)::int AS remaining,
    EXISTS(SELECT 1 FROM payment_refund_requests r WHERE r.season_id=c.season_id AND r.player_id=c.player_id AND resolved_at IS NULL) AS requested
    FROM sideline_available_credits c JOIN players p ON p.id=c.player_id JOIN seasons s ON s.id=c.season_id
    WHERE ($1::int IS NULL OR c.player_id=$1) GROUP BY c.season_id,s.name,c.player_id,p.name
    HAVING SUM(c.remaining_minor)>0 ORDER BY c.season_id DESC,p.name`,[playerId ?? null]);
  return rows.map((r) => ({ seasonId: Number(r.season_id),seasonName: String(r.season_name),playerId: Number(r.player_id),name: String(r.name),
    remainingMinor: Number(r.remaining),requested: Boolean(r.requested) }));
}

export async function getFinanceSummary(seasonId: number | null): Promise<FinanceSummary> {
  const rows = await sqlClient.query(FINANCE_SUMMARY_SQL,[seasonId]);
  const r = rows[0];
  const cashMinor = Number(r.cash), memberCreditMinor = Number(r.credits), reservedMinor = Number(r.reserved);
  const unmatchedMinor = Number(r.unmatched);
  return { cashMinor,memberCreditMinor,reservedMinor,unmatchedMinor,availableMinor: cashMinor-memberCreditMinor-reservedMinor-unmatchedMinor,
    openingRecorded: Boolean(r.opening),reconciliationMinor: r.difference == null ? null : Number(r.difference) };
}

export async function listCashEvents(seasonId: number): Promise<CashEvent[]> {
  const rows = await sqlClient.query(`SELECT operation_key,kind,amount_minor,reference,actor,occurred_at::text
    FROM payment_cash_events WHERE season_id=$1 ORDER BY occurred_at DESC,operation_key LIMIT 100`,[seasonId]);
  return rows.map((r) => ({ key: String(r.operation_key),kind: String(r.kind),amountMinor: Number(r.amount_minor),
    reference: String(r.reference),actor: String(r.actor),occurredAt: String(r.occurred_at) }));
}
