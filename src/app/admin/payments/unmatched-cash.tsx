"use client";

import { useState } from "react";
import { dueTitle, formatDueAmount, type Due } from "@/lib/dues-summary";
import { formatMinor } from "@/lib/format-money";
import { fmtDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FinancePanel, newOperation, type FinanceKind, type Operation } from "./finance-form";

export function UnmatchedCash({
  receiptKey,
  remaining,
  playerId,
  payerName,
  reference,
  receivedOn,
  seasonId,
  bills,
}: {
  receiptKey: string;
  remaining: number;
  playerId: number | null;
  payerName: string | null;
  reference: string;
  receivedOn: string;
  seasonId: number;
  bills: Due[];
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<{ kind: FinanceKind; op: Operation } | null>(null);
  const chosen = bills.filter((b) => selected.includes(b.key));
  const chosenTotal = chosen.reduce((sum, b) => sum + b.amountMinor, 0);
  const toggle = (kind: FinanceKind) => setOpen(open?.kind === kind ? null : { kind, op: newOperation() });

  return (
    <li className="px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{payerName ?? "Unknown sender"}</p>
          <p className="truncate text-xs text-neutral-500">
            {fmtDate(receivedOn)} · {reference}
          </p>
        </div>
        <span className="font-semibold tabular-nums">{formatMinor(remaining)}</span>
      </div>

      {bills.length ? (
        <fieldset className="mt-2 space-y-1">
          <legend className="text-xs font-medium text-neutral-500">Match to bills</legend>
          {bills.map((bill) => (
            <label key={bill.key} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={selected.includes(bill.key)}
                onChange={(e) => {
                  setSelected(e.target.checked ? [...selected, bill.key] : selected.filter((k) => k !== bill.key));
                  if (open?.kind === "allocate") setOpen(null);
                }}
              />
              <span className="flex-1">
                {playerId == null ? `${bill.payerName} · ` : ""}
                {dueTitle(bill)}
              </span>
              <span className="tabular-nums">{formatDueAmount(bill)}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {chosen.length && chosenTotal === remaining ? (
          <Button size="sm" variant={open?.kind === "allocate" ? "ghost" : "primary"} onClick={() => toggle("allocate")}>
            {open?.kind === "allocate" ? "Close" : `Match ${formatMinor(chosenTotal)}`}
          </Button>
        ) : chosen.length ? (
          <span className="text-xs text-amber-700 dark:text-amber-300">
            Selected {formatMinor(chosenTotal)} — must equal {formatMinor(remaining)}. Send back any extra first.
          </span>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => toggle("unmatched-refund")}>
          {open?.kind === "unmatched-refund" ? "Close" : "Sent it back"}
        </Button>
        {open ? (
          <FinancePanel
            key={`${open.kind}:${open.op.key}`}
            kind={open.kind}
            operation={open.op}
            onCancel={() => setOpen(null)}
            seasonId={seasonId}
            playerId={playerId ?? undefined}
            existingReceipt={receiptKey}
            bills={
              open.kind === "allocate"
                ? chosen.map((b) => ({ key: b.key, amount: b.amountMinor, currency: b.currency }))
                : undefined
            }
            defaultAmount={open.kind === "allocate" ? chosenTotal : remaining}
            defaultReference={reference}
          />
        ) : null}
      </div>
    </li>
  );
}
