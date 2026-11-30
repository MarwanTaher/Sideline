import { sqlClient } from "@/lib/db";
import { listMemberCredits } from "@/lib/payment-accounting";
import { formatMinor } from "@/lib/format-money";
import { CreditRefundButton,CreditDonationForm } from "./credit-refund-button";

export async function PlayerCreditHistory({ playerId }: { playerId: number }) {
  const [balances,entries,uses] = await Promise.all([
    listMemberCredits(playerId),
    sqlClient.query(`SELECT c.source_key,c.label,c.credit_minor,c.remaining_minor,c.earned_at::text,s.name
      FROM sideline_available_credits c JOIN seasons s ON s.id=c.season_id WHERE c.player_id=$1
      ORDER BY earned_at DESC,source_key LIMIT 100`,[playerId]),
    sqlClient.query(`SELECT u.source_key,u.kind,u.amount_minor,u.invoice_id,u.created_at::text
      FROM payment_credit_uses u WHERE u.player_id=$1 ORDER BY u.created_at DESC,u.id DESC LIMIT 100`,[playerId]),
  ]);
  if (!entries.length) return null;
  return <section className="mt-6 space-y-3">
    <h2 className="text-sm font-semibold">Credits and refunds (all seasons)</h2>
    <p className="text-xs text-neutral-500">Credit reduces an eligible bill automatically, including part of a credit entry. No eligible future bill, or leaving the season? Request a refund here.</p>
    {balances.map((balance) => <div key={balance.seasonId} className="rounded-xl border border-black/10 p-3 dark:border-white/10">
      <p>{balance.seasonName}: <strong>{formatMinor(balance.remainingMinor)}</strong> unused</p>
      <CreditRefundButton key={`${balance.seasonId}:${balance.requested}`} seasonId={balance.seasonId} requested={balance.requested} />
      <CreditDonationForm seasonId={balance.seasonId} />
    </div>)}
    <details><summary className="cursor-pointer text-sm">Credit earnings and exact uses</summary>
      <ul className="mt-2 space-y-2 text-sm">{entries.map((entry) => <li key={String(entry.source_key)}>
        {String(entry.name)} - {String(entry.label)}: {formatMinor(Number(entry.credit_minor))} earned,
        {" "}{formatMinor(Number(entry.remaining_minor))} remaining ({String(entry.source_key)})
      </li>)}</ul>
      <ul className="mt-3 space-y-2 text-xs text-neutral-500">{uses.map((use,index) => <li key={`${use.source_key}:${use.created_at}:${index}`}>
        {String(use.created_at).slice(0,10)} - {String(use.source_key)} - {String(use.kind)} {formatMinor(Number(use.amount_minor))}
        {use.invoice_id ? ` on bill ${use.invoice_id}` : ""}
      </li>)}</ul>
    </details>
  </section>;
}
