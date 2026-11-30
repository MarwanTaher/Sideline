"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReceiptBill } from "@/lib/payment-accounting";
import { financeAction, type FinanceActionState } from "./finance-actions";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

const INITIAL: FinanceActionState = { ok: false, message: "" };
const field =
  "mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-neutral-900";

export type FinanceKind =
  | "receipt" | "direct" | "refund" | "opening" | "facility" | "checkpoint"
  | "bank-checkpoint" | "reversal" | "unmatched" | "unmatched-refund" | "allocate";

/** Idempotency key + transaction time, created when the admin opens the form. */
export type Operation = { key: string; when: string };
export function newOperation(): Operation {
  return { key: crypto.randomUUID(), when: new Date().toISOString() };
}

export type FinanceFields = {
  kind: FinanceKind;
  bills?: ReceiptBill[];
  seasonId?: number;
  playerId?: number;
  matchId?: number;
  reverses?: string;
  defaultAmount?: number;
  existingReceipt?: string;
  defaultReference?: string;
  /** Lets the admin pick who sent unidentified money. */
  members?: Array<{ id: number; name: string }>;
};

const HINTS: Partial<Record<FinanceKind, string>> = {
  direct: "Paid straight to the member, so no group money is recorded.",
  allocate: "Uses money already recorded — no new receipt.",
  unmatched: "Kept aside until you match it to bills. It doesn't mark anything paid.",
  "unmatched-refund": "Money you actually sent back.",
  reversal: "Cancels a record entered by mistake. The original stays in history.",
  refund: "Money you actually sent back from their unused credit.",
  checkpoint: "Compares your real balance with the app. Nothing is changed.",
  "bank-checkpoint": "Compares your real balance with the app. Nothing is changed.",
  opening: "Money the group already had before it used the app.",
};

const SUBMIT: Record<FinanceKind, string> = {
  receipt: "Confirm received",
  direct: "Confirm",
  refund: "Record refund",
  opening: "Save opening cash",
  facility: "Record payment",
  checkpoint: "Save check",
  "bank-checkpoint": "Save check",
  reversal: "Reverse it",
  unmatched: "Record money",
  "unmatched-refund": "Record return",
  allocate: "Match to bills",
};

function localDate(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function FinancePanel({
  operation,
  onCancel,
  className = "",
  ...f
}: FinanceFields & { operation: Operation; onCancel?: () => void; className?: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(financeAction, INITIAL);
  const [when, setWhen] = useState(operation.when);
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);

  const checkpoint = f.kind === "checkpoint" || f.kind === "bank-checkpoint";
  const today = localDate(operation.when);
  const hint = HINTS[f.kind];

  return (
    <form
      action={action}
      className={`w-full basis-full rounded-xl border border-black/10 bg-neutral-50 p-3 text-sm dark:border-white/10 dark:bg-neutral-950/50 ${className}`.trim()}
    >
      <input type="hidden" name="kind" value={f.kind} />
      <input type="hidden" name="operationKey" value={operation.key} />
      <input type="hidden" name="occurredAt" value={when} />
      {f.bills ? <input type="hidden" name="items" value={JSON.stringify(f.bills)} /> : null}
      {f.seasonId != null ? <input type="hidden" name="seasonId" value={f.seasonId} /> : null}
      {f.playerId != null && f.kind !== "unmatched" ? <input type="hidden" name="playerId" value={f.playerId} /> : null}
      {f.matchId != null ? <input type="hidden" name="matchId" value={f.matchId} /> : null}
      {f.reverses ? <input type="hidden" name="reverses" value={f.reverses} /> : null}
      {f.existingReceipt ? <input type="hidden" name="existingReceipt" value={f.existingReceipt} /> : null}
      {checkpoint ? <input type="hidden" name="method" value="checkpoint" /> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-xs font-medium text-neutral-500">
            {checkpoint ? "Real balance" : "Amount"} ({f.bills?.[0]?.currency ?? "PLN"})
          </span>
          <input
            required
            name="amount"
            inputMode="decimal"
            autoFocus
            defaultValue={f.defaultAmount == null ? "" : (f.defaultAmount / 100).toFixed(2)}
            className={`${field} tabular-nums`}
          />
        </label>
        {!checkpoint ? (
          <>
            <label className="block">
              <span className="text-xs font-medium text-neutral-500">How</span>
              <select required name="method" className={field} defaultValue="bank">
                <option value="bank">Bank transfer</option>
                <option value="blik">BLIK</option>
                <option value="cash">Cash</option>
                {f.kind === "opening" ? <option value="checkpoint">Bank statement</option> : null}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-neutral-500">Date</span>
              <input
                required
                type="date"
                max={today}
                value={localDate(when)}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setWhen(e.target.value === today ? operation.when : new Date(`${e.target.value}T12:00`).toISOString());
                }}
                className={field}
              />
            </label>
          </>
        ) : null}
        {f.kind === "unmatched" && f.members ? (
          <label className="block sm:col-span-3">
            <span className="text-xs font-medium text-neutral-500">From</span>
            <select name="playerId" className={field} defaultValue="">
              <option value="">Not sure</option>
              {f.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="block sm:col-span-3">
          <span className="text-xs font-medium text-neutral-500">Note</span>
          <input
            required
            name="reference"
            minLength={f.kind === "bank-checkpoint" ? 5 : 3}
            maxLength={300}
            defaultValue={f.defaultReference ?? ""}
            placeholder="Transfer title, or a short note"
            className={field}
          />
        </label>
        {f.kind === "refund" ? (
          <label className="block sm:col-span-3">
            <span className="text-xs font-medium text-neutral-500">Why</span>
            <input required name="note" minLength={3} maxLength={300} placeholder="e.g. left the group" className={field} />
          </label>
        ) : null}
        {f.kind === "bank-checkpoint" ? (
          <label className="flex items-start gap-2 text-xs sm:col-span-3">
            <input required type="checkbox" name="reviewedOpenings" className="mt-0.5" />
            Opening cash per season is counted once — no balance carried over twice.
          </label>
        ) : null}
      </div>

      {hint ? <p className="mt-2 text-xs text-neutral-500">{hint}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={state.ok} pending={pending} pendingLabel="Saving…">
          {SUBMIT[f.kind]}
        </Button>
        {onCancel ? (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            {state.ok ? "Close" : "Cancel"}
          </Button>
        ) : null}
        <FeedbackMessage ok={state.ok} message={state.ok ? "Saved." : state.message} />
      </div>
    </form>
  );
}

/** A button that opens a short inline form. Place it in a `flex-wrap` row: the form wraps onto its own line. */
export function FinanceForm({
  label,
  variant = "secondary",
  ...fields
}: FinanceFields & { label: string; variant?: ButtonVariant }) {
  const [operation, setOperation] = useState<Operation | null>(null);
  return (
    <>
      <Button
        size="sm"
        variant={operation ? "ghost" : variant}
        aria-expanded={operation != null}
        onClick={() => setOperation(operation ? null : newOperation())}
      >
        {operation ? "Close" : label}
      </Button>
      {operation ? <FinancePanel {...fields} operation={operation} className="mt-1" /> : null}
    </>
  );
}
