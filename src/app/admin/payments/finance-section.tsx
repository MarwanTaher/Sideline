import { sqlClient } from "@/lib/db";
import { getFinanceSummary, listCashEvents, listMemberCredits } from "@/lib/payment-accounting";
import { formatMinor } from "@/lib/format-money";
import { fmtDate } from "@/lib/format";
import { clubToday } from "@/lib/dues-summary";
import { listOpenDues } from "@/lib/dues";
import { Banner } from "@/components/ui/banner";
import { Badge } from "@/components/ui/badge";
import { FinanceForm } from "./finance-form";
import { CorrectionForm } from "./correction-form";
import { UnmatchedCash } from "./unmatched-cash";
import { EmptyRow, Panel, StatGrid, StatTile } from "./ui";

const KIND_LABEL: Record<string, string> = {
  receipt: "Received",
  facility: "Paid venue",
  refund: "Refunded",
  opening: "Opening cash",
  reversal: "Reversed",
};

/** Admin ▸ Payments ▸ Money: what the group really has, held transfers, member credit and fixes. */
export async function MoneySection({ seasonId, canConfigureRules }: { seasonId: number; canConfigureRules: boolean }) {
  const [summary, all, credits, events, held, bills, members] = await Promise.all([
    getFinanceSummary(seasonId),
    getFinanceSummary(null),
    listMemberCredits(),
    listCashEvents(seasonId),
    sqlClient.query(
      `SELECT e.operation_key,e.player_id,p.name,e.reference,e.occurred_at::text,
        (e.amount_minor-COALESCE((SELECT SUM(amount_minor) FROM payment_cash_resolutions WHERE receipt_key=e.operation_key),0))::int AS remaining
       FROM payment_cash_events e LEFT JOIN players p ON p.id=e.player_id
       WHERE e.season_id=$1 AND e.kind='receipt' AND e.request->>'unmatched'='true'
         AND e.amount_minor>COALESCE((SELECT SUM(amount_minor) FROM payment_cash_resolutions WHERE receipt_key=e.operation_key),0)
       ORDER BY e.occurred_at LIMIT 100`,
      [seasonId],
    ),
    listOpenDues(),
    sqlClient.query("SELECT id,name FROM players ORDER BY name,id"),
  ]);
  const seasonCredits = credits.filter((c) => c.seasonId === seasonId);
  const defaultDue = new Date(`${clubToday()}T12:00:00Z`);
  defaultDue.setUTCDate(defaultDue.getUTCDate() + 7);
  const memberList = members.map((m) => ({ id: Number(m.id), name: String(m.name) }));

  return (
    <>
      <StatGrid>
        <StatTile label="Money recorded" value={formatMinor(summary.cashMinor)} />
        <StatTile label="Owed to members" value={formatMinor(summary.memberCreditMinor)} hint="unused credit" />
        <StatTile label="Venue still to pay" value={formatMinor(summary.reservedMinor)} />
        <StatTile
          label="Free to spend"
          value={formatMinor(summary.availableMinor)}
          tone={summary.availableMinor < 0 ? "bad" : "good"}
        />
      </StatGrid>

      {!summary.openingRecorded ? (
        <Banner tone="info" alert={false} className="mt-4">
          <p className="font-medium">Add the money the group had before</p>
          <p className="mt-0.5 text-xs">
            Until then these figures only count payments recorded in the app, not your full bank balance.
          </p>
          {canConfigureRules ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <FinanceForm kind="opening" label="Add opening cash" seasonId={seasonId} variant="primary" defaultReference="Bank balance at start" />
            </div>
          ) : (
            <p className="mt-1 text-xs">A super-admin can add it.</p>
          )}
        </Banner>
      ) : null}

      <Panel
        title={
          <span className="flex items-center gap-2">
            Unmatched transfers {held.length ? <Badge tone="warning">{held.length}</Badge> : null}
          </span>
        }
        subtitle="Wrong amount or unknown sender — kept aside until matched."
        action={<FinanceForm kind="unmatched" label="Add" seasonId={seasonId} members={memberList} />}
        flush
      >
        {held.length === 0 ? (
          <EmptyRow>Nothing to match.</EmptyRow>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {held.map((row) => (
              <UnmatchedCash
                key={`${row.operation_key}:${row.remaining}`}
                receiptKey={String(row.operation_key)}
                remaining={Number(row.remaining)}
                playerId={row.player_id == null ? null : Number(row.player_id)}
                payerName={row.name == null ? null : String(row.name)}
                reference={String(row.reference)}
                receivedOn={String(row.occurred_at).slice(0, 10)}
                seasonId={seasonId}
                bills={bills.filter(
                  (b) =>
                    b.seasonId === seasonId &&
                    b.payee === "group" &&
                    b.currency === "PLN" &&
                    b.amountMinor > 0 &&
                    (row.player_id == null || b.payerPlayerId === Number(row.player_id)),
                )}
              />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Member credit" subtitle="Comes off each member's next bill automatically." flush>
        {seasonCredits.length === 0 ? (
          <EmptyRow>No unused credit.</EmptyRow>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {seasonCredits.map((c) => (
              <li key={`${c.playerId}:${c.remainingMinor}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 font-medium">{c.name}</span>
                <span className="font-semibold tabular-nums">{formatMinor(c.remainingMinor)}</span>
                <FinanceForm
                  kind="refund"
                  label="Refund"
                  variant="ghost"
                  seasonId={seasonId}
                  playerId={c.playerId}
                  defaultAmount={c.remainingMinor}
                  defaultReference={`Credit refund · ${c.name}`}
                />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Recent money" subtitle="Latest recorded payments in and out." flush>
        {events.length === 0 ? (
          <EmptyRow>Nothing recorded yet.</EmptyRow>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {events.slice(0, 20).map((event) => (
              <li key={event.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{KIND_LABEL[event.kind] ?? event.kind}</p>
                  <p className="truncate text-xs text-neutral-500">
                    {fmtDate(event.occurredAt.slice(0, 10))} · {event.reference}
                  </p>
                </div>
                <span className={`font-semibold tabular-nums ${event.amountMinor < 0 ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-300"}`}>
                  {event.amountMinor > 0 ? "+" : ""}
                  {formatMinor(event.amountMinor)}
                </span>
                {event.kind === "facility" || event.kind === "opening" ? (
                  <FinanceForm
                    kind="reversal"
                    label="Undo"
                    variant="ghost"
                    seasonId={seasonId}
                    reverses={event.key}
                    defaultAmount={-event.amountMinor}
                    defaultReference="Entered by mistake"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Fix a mistake" subtitle="Wrong scan, payment, refund or bill. You'll see the effect before saving.">
        <CorrectionForm defaultDue={defaultDue.toISOString().slice(0, 10)} />
      </Panel>

      <Panel
        title="Bank check · all seasons"
        subtitle="Compare the real bank and cash total with the app."
        action={<FinanceForm kind="bank-checkpoint" label="Check now" defaultReference="Bank statement" />}
      >
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-neutral-500">App total</dt>
            <dd className="font-semibold tabular-nums">{formatMinor(all.cashMinor)}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">Free to spend</dt>
            <dd className="font-semibold tabular-nums">{formatMinor(all.availableMinor)}</dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">Last check</dt>
            <dd className="font-semibold tabular-nums">
              {all.reconciliationMinor == null ? (
                <span className="text-neutral-500">Never</span>
              ) : all.reconciliationMinor === 0 ? (
                <span className="text-emerald-700 dark:text-emerald-300">Matched</span>
              ) : (
                <span className="text-red-700 dark:text-red-400">Off by {formatMinor(all.reconciliationMinor)}</span>
              )}
            </dd>
          </div>
        </dl>
      </Panel>
    </>
  );
}
