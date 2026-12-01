"use client";

import { useActionState, useState } from "react";
import { correctionAction, type CorrectionState } from "./correction-actions";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { formatMinor } from "@/lib/format-money";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

type Kind = "credit" | "receipt" | "refund" | "bill";
const field =
  "mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-neutral-900";

const KINDS: Array<{ value: Kind; label: string; placeholder: string }> = [
  { value: "credit", label: "A scan or credit that shouldn't exist", placeholder: "scan:123 or credit:123" },
  { value: "receipt", label: "Money marked received that never arrived", placeholder: "Find it in History → Fix" },
  { value: "refund", label: "A refund marked sent that never left", placeholder: "Find it in History → Fix" },
  { value: "bill", label: "A bill that was too high", placeholder: "invoice:123 or charge:123" },
];

function Figure({ label, value, emphasis = false }: { label: string; value: number; emphasis?: boolean }) {
  return (
    <div className="rounded-lg bg-white p-2 dark:bg-neutral-900">
      <p className="text-[11px] text-neutral-500">{label}</p>
      <p className={`tabular-nums ${emphasis ? "font-bold" : "font-semibold"} ${value < 0 ? "text-red-700 dark:text-red-400" : ""}`}>
        {formatMinor(value)}
      </p>
    </div>
  );
}

export function CorrectionForm({
  defaultDue,
  initialKind = "credit",
  initialSource = "",
}: {
  defaultDue: string;
  initialKind?: Kind;
  initialSource?: string;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [source, setSource] = useState(initialSource);
  const [amount, setAmount] = useState("");
  const [operationKey, setOperationKey] = useState<string | null>(null);
  const [disposition, setDisposition] = useState<"recover" | "fund" | null>(null);
  const [checked, setChecked] = useState(false);
  const [state, action, pending] = useActionState<CorrectionState, FormData>(correctionAction, { ok: false, message: "" });
  const preview =
    state.preview?.kind === kind && state.source === source && (kind !== "bill" || state.amount === amount) ? state.preview : null;
  const choose = kind === "credit" || kind === "receipt";
  const moneyRecord = kind === "receipt" || kind === "refund";

  return (
    <div className="text-sm">
      <form
        onSubmit={(e) => {
          setOperationKey(crypto.randomUUID());
          submitKeepingValues(action)(e);
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <label className="block sm:col-span-2">
          <span className="text-xs font-medium text-neutral-500">What went wrong?</span>
          <select
            className={field}
            name="kind"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Kind);
              setSource("");
            }}
          >
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </label>
        <label className={`block ${kind === "bill" ? "" : "sm:col-span-2"}`}>
          <span className="text-xs font-medium text-neutral-500">Record</span>
          <input
            className={field}
            required
            name="source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder={KINDS.find((k) => k.value === kind)?.placeholder}
          />
        </label>
        {kind === "bill" ? (
          <label className="block">
            <span className="text-xs font-medium text-neutral-500">Overcharged by (PLN)</span>
            <input className={field} required name="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
        ) : null}
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" variant="secondary" pending={pending} pendingLabel="Checking…">
            Show the effect
          </Button>
        </div>
      </form>

      {preview ? (
        <form onSubmit={submitKeepingValues(action)} className="mt-4 space-y-3 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-950/50">
          <input type="hidden" name="step" value="apply" />
          <input type="hidden" name="operationKey" value={operationKey ?? ""} />
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="source" value={source} />
          <input type="hidden" name="amount" value={amount} />
          <input type="hidden" name="preview" value={JSON.stringify(preview)} />
          {!choose ? <input type="hidden" name="disposition" value="restore" /> : null}
          {moneyRecord && checked ? <input type="hidden" name="notActualTransfer" value="on" /> : null}

          <p className="font-semibold">
            {preview.playerName} · {preview.seasonName}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Figure label={kind === "bill" ? "Overcharge" : "Original amount"} value={preview.amount} />
            {kind === "credit" ? <Figure label="Unused credit removed" value={preview.unused} /> : null}
            {kind === "credit" || kind === "receipt" ? <Figure label="Member already benefited" value={preview.recoverable} /> : null}
            {kind === "bill" ? <Figure label="Taken off unpaid bill" value={preview.billReduction} /> : null}
            {kind === "bill" ? <Figure label="Given back as credit" value={preview.unused} /> : null}
            {kind === "refund" ? <Figure label="Given back as credit" value={preview.amount} /> : null}
            <Figure label="Free to spend changes by" value={preview.availableChange} emphasis />
          </div>

          {preview.retainedReplacementCredits.length ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Credit already given to the core player for this replacement stays with them.
            </p>
          ) : null}

          {choose ? (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-neutral-500">Who covers the {formatMinor(preview.recoverable)}?</legend>
              <label className="flex items-start gap-2 rounded-lg bg-white p-2 dark:bg-neutral-900">
                <input type="radio" name="disposition" value="recover" required checked={disposition === "recover"} onChange={() => setDisposition("recover")} className="mt-0.5" />
                <span>
                  <span className="font-medium">{preview.playerName} pays it back</span>
                  <span className="block text-xs text-neutral-500">A new bill is created for them.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 rounded-lg bg-white p-2 dark:bg-neutral-900">
                <input type="radio" name="disposition" value="fund" required checked={disposition === "fund"} onChange={() => setDisposition("fund")} className="mt-0.5" />
                <span>
                  <span className="font-medium">The group fund covers it</span>
                  <span className="block text-xs text-neutral-500">No bill for the member.</span>
                </span>
              </label>
              {disposition === "recover" ? (
                <label className="block">
                  <span className="text-xs font-medium text-neutral-500">Bill due</span>
                  <input type="date" name="due" defaultValue={defaultDue} className={field} />
                </label>
              ) : null}
            </fieldset>
          ) : null}

          <label className="block">
            <span className="text-xs font-medium text-neutral-500">Reason (optional)</span>
            <input name="reason" maxLength={300} className={field} placeholder="e.g. scan wasn't accepted by the venue" />
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" name="reviewed" required checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5" />
            {moneyRecord ? "I checked the bank: this money never actually moved." : "I checked the effect above."}
          </label>
          <Button type="submit" size="sm" disabled={!operationKey || state.ok} pending={pending} pendingLabel="Saving…">
            Save correction
          </Button>
        </form>
      ) : null}
      <FeedbackMessage ok={state.ok} message={state.message} className="mt-2" />
    </div>
  );
}

/** "Fix" on a History row: opens the correction form already pointed at that record. */
export function FixButton({ defaultDue, initialKind, initialSource }: { defaultDue: string; initialKind: Kind; initialSource: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? "Close" : "Fix"}
      </Button>
      {open ? (
        <div className="basis-full rounded-xl border border-black/10 p-3 dark:border-white/10">
          <CorrectionForm defaultDue={defaultDue} initialKind={initialKind} initialSource={initialSource} />
        </div>
      ) : null}
    </>
  );
}
