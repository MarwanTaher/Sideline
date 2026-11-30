"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReceiptBill } from "@/lib/payment-accounting";
import { financeAction, type FinanceActionState } from "./finance-actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

const INITIAL: FinanceActionState = { ok: false,message: "" };
const input = "mt-1 w-full rounded-lg border border-black/15 bg-transparent px-3 py-2 dark:border-white/15";

export function FinanceForm({ kind, label, bills, seasonId, playerId, matchId, reverses, defaultAmount,existingReceipt }: {
  kind: "receipt" | "direct" | "refund" | "opening" | "facility" | "checkpoint" | "bank-checkpoint" | "reversal" | "unmatched" | "unmatched-refund" | "allocate";
  label: string; bills?: ReceiptBill[]; seasonId?: number; playerId?: number; matchId?: number;
  reverses?: string; defaultAmount?: number; existingReceipt?: string;
}) {
  const router = useRouter();
  const [state,action,pending] = useActionState(financeAction,INITIAL);
  const [operation,setOperation] = useState<{ key: string; when: string } | null>(null);
  const checkpoint = kind==="checkpoint" || kind==="bank-checkpoint";
  useEffect(() => { if (state.ok) router.refresh(); },[state,router]);
  return (
    <details className="mt-2 rounded-xl border border-black/10 p-3 text-sm dark:border-white/10"
      onToggle={(event) => {
        if (event.currentTarget.open && !operation) setOperation({ key: crypto.randomUUID(),when: new Date().toISOString() });
      }}>
      <summary className="cursor-pointer font-medium">{label}</summary>
      <form action={action} className="mt-3 grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="operationKey" value={operation?.key ?? ""} />
        <input type="hidden" name="occurredAt" value={operation?.when ?? ""} />
        {operation && !checkpoint ? <label className="sm:col-span-2">Transaction time (your local timezone)
          <input required type="datetime-local" className={input}
            value={new Date(new Date(operation.when).getTime()-new Date(operation.when).getTimezoneOffset()*60000).toISOString().slice(0,16)}
            onChange={(event) => { if (event.target.value) setOperation({ ...operation,when: new Date(event.target.value).toISOString() }); }} />
        </label> : null}
        {bills ? <input type="hidden" name="items" value={JSON.stringify(bills)} /> : null}
        {seasonId != null ? <input type="hidden" name="seasonId" value={seasonId} /> : null}
        {playerId != null ? <input type="hidden" name="playerId" value={playerId} /> : null}
        {matchId != null ? <input type="hidden" name="matchId" value={matchId} /> : null}
        {reverses ? <input type="hidden" name="reverses" value={reverses} /> : null}
        {existingReceipt ? <input type="hidden" name="existingReceipt" value={existingReceipt} /> : null}
        {kind === "unmatched" ? <label>Payer player ID (optional if unknown)
          <input type="number" min={1} name="playerId" className={input} />
        </label> : null}
        <label>Actual amount ({bills?.[0]?.currency ?? "PLN"})
          <input required name="amount" inputMode="decimal" defaultValue={defaultAmount == null ? "" : (defaultAmount/100).toFixed(2)} className={input} />
        </label>
        {checkpoint ? <input type="hidden" name="method" value="checkpoint" /> : <label>Method
          <select required name="method" className={input}><option value="bank">Bank transfer</option><option value="cash">Cash</option><option value="checkpoint">Verified statement / checkpoint</option></select>
        </label>}
        <label className="sm:col-span-2">Transfer reference / evidence / explanation
          <input required minLength={kind==="bank-checkpoint" ? 5 : 3} maxLength={300} name="reference" className={input} />
        </label>
        {kind === "refund" ? <label className="sm:col-span-2">Refund reason / member request
          <input required minLength={3} name="note" maxLength={300} className={input} />
        </label> : null}
        {kind === "bank-checkpoint" ? <label className="flex items-start gap-2 sm:col-span-2">
          <input required type="checkbox" name="reviewedOpenings" />I reviewed openings across all seasons: these are distinct starting funds, not repeated prior-season closing balances. The actual amount covers all group bank and cash holdings in PLN.
        </label> : null}
        <p className="text-xs text-neutral-500 sm:col-span-2">
          {checkpoint ? "Compare the current actual holdings with the ledger now. A checkpoint does not create cash or silently fix a difference."
            : kind === "direct" ? "Acknowledges a legacy transfer to a member. No group cash is recorded."
            : kind === "allocate" ? "Match the remaining recorded cash to whole bills. This does not create another cash receipt."
            : kind === "unmatched" ? "Record an actual short, excess or unidentified transfer. It is held, not spendable, and does not mark a bill paid."
            : kind === "receipt" ? "Record money actually received for these whole bills. The amount must match exactly."
              : "Record an actual completed transaction, not a planned payment. Corrections retain the original record."}
        </p>
        <Button type="submit" disabled={!operation || state.ok} pending={pending} pendingLabel="Recording...">Record</Button>
        <FeedbackMessage ok={state.ok} message={state.message} className="sm:col-span-2" />
      </form>
    </details>
  );
}
