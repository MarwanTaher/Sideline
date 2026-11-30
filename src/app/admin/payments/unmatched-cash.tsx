"use client";

import { useState } from "react";
import { dueTitle,formatDueAmount,type Due } from "@/lib/dues-summary";
import { formatMinor } from "@/lib/format-money";
import { FinanceForm } from "./finance-form";

export function UnmatchedCash({ receiptKey,remaining,playerId,reference,seasonId,bills }: {
  receiptKey: string; remaining: number; playerId: number | null; reference: string; seasonId: number; bills: Due[];
}) {
  const [selected,setSelected] = useState<string[]>([]);
  const chosen = bills.filter((bill) => selected.includes(bill.key));
  return <div className="space-y-2 rounded-xl border border-amber-500/30 p-3 text-sm">
    <p><strong>{formatMinor(remaining)}</strong> held - {reference} - {playerId == null ? "unknown payer" : `payer ${playerId}`}</p>
    <p className="text-xs text-neutral-500">Return any excess actually transferred back, then match the remaining cash to whole bills. Short transfers stay unmatched until resolved; no partial bill is marked paid.</p>
    <div className="space-y-1">
      {bills.map((bill) => <label key={bill.key} className="block text-xs">
        <input type="checkbox" checked={selected.includes(bill.key)} onChange={(event) => {
          setSelected(event.target.checked ? [...selected,bill.key] : selected.filter((key) => key!==bill.key));
        }} /> {bill.payerName} - {dueTitle(bill)} - {formatDueAmount(bill)}
      </label>)}
    </div>
    <FinanceForm kind="allocate" label={`Allocate selected whole bills (${formatMinor(chosen.reduce((sum,bill) => sum+bill.amountMinor,0))})`}
      existingReceipt={receiptKey} bills={chosen.map((bill) => ({ key: bill.key,amount: bill.amountMinor,currency: bill.currency }))}
      defaultAmount={remaining} />
    <FinanceForm kind="unmatched-refund" label="Record actual return of unmatched money" existingReceipt={receiptKey}
      seasonId={seasonId} playerId={playerId ?? undefined} defaultAmount={remaining} />
  </div>;
}
