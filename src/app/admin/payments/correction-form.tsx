"use client";

import { useActionState,useState } from "react";
import { correctionAction,type CorrectionState } from "./correction-actions";
import { formatMinor } from "@/lib/format-money";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

export function CorrectionForm({ defaultDue,initialKind = "credit",initialSource = "" }: {
  defaultDue: string; initialKind?: "credit" | "receipt" | "refund" | "bill"; initialSource?: string;
}) {
  const [kind,setKind] = useState<string>(initialKind);
  const [source,setSource] = useState(initialSource);
  const [amount,setAmount] = useState("");
  const [operationKey,setOperationKey] = useState<string | null>(null);
  const [state,action,pending] = useActionState<CorrectionState,FormData>(correctionAction,{ ok: false,message: "" });
  const preview = state.preview?.kind===kind && state.source===source && (kind!=="bill" || state.amount===amount) ? state.preview : null;
  const input = "w-full rounded border border-black/15 bg-transparent p-2 dark:border-white/15";
  return <details className="rounded-xl border border-black/10 p-3 text-sm dark:border-white/10">
    <summary className="cursor-pointer font-semibold">Correct a financial record</summary>
    <p className="my-2 text-xs text-neutral-500">First find the source key in the audit history below. Review the impact before recording a reasoned correction. Historical bills, receipts and allocations are never rewritten.</p>
    <form action={action} onSubmit={() => setOperationKey(crypto.randomUUID())} className="space-y-2">
      <label className="block">Correction type<select className={input} name="kind" value={kind} onChange={(e) => { setKind(e.target.value); setSource(""); }}>
        <option value="credit">Incorrect scan or earned credit</option><option value="receipt">Receipt recorded but not received</option>
        <option value="refund">Refund recorded but never sent</option><option value="bill">Issued bill error / overcharge / cancellation</option>
      </select></label>
      <label className="block">Source key<input className={input} required name="source" value={source} onChange={(e) => setSource(e.target.value)}
        placeholder={kind==="credit" ? "scan:123 or credit:123" : kind==="bill" ? "invoice:123 or charge:123" : "Cash operation key"} /></label>
      {kind==="bill" ? <label className="block">Overcharge to restore (PLN)<input className={input} required name="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label> : null}
      <Button type="submit" variant="secondary" pending={pending} pendingLabel="Checking...">Preview impact</Button>
    </form>
    {preview ? <form action={action} className="mt-4 space-y-3 rounded-lg bg-neutral-50 p-3 dark:bg-neutral-950">
      <input type="hidden" name="step" value="apply" /><input type="hidden" name="operationKey" value={operationKey ?? ""} />
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="source" value={source} />
      <input type="hidden" name="amount" value={amount} /><input type="hidden" name="preview" value={JSON.stringify(preview)} />
      <p className="font-medium">Review {preview.source} - {preview.seasonName}, {preview.playerName} (member {preview.playerId})</p>
      <ul className="list-inside list-disc">
        <li>{kind==="bill" ? "Amount to restore" : "Original amount"}: {formatMinor(preview.amount)}</li>
        <li>Cash ledger correction: {formatMinor(preview.cashChange)} (not a new transfer)</li>
        {kind==="credit" ? <><li>Unused credit to cancel: {formatMinor(preview.unused)}</li>
          <li>Already benefited member: {formatMinor(preview.recoverable)}</li>
          <li>Previously donated (not recoverable): {formatMinor(preview.donated)}</li></> : null}
        {kind==="bill" || kind==="refund" ? <li>Member credit to restore: {formatMinor(kind==="bill" ? preview.unused : preview.amount)}</li> : null}
        {kind==="bill" ? <li>Unpaid bill amount to remove: {formatMinor(preview.billReduction)} (not a cash refund)</li> : null}
        {kind==="bill" ? <li>Previously restored on this bill: {formatMinor(preview.previousRestored)}</li> : null}
        <li>Member liability change: {formatMinor(preview.liabilityChange)}</li>
        <li>Unpaid pitch reserve change: {formatMinor(preview.reserveChange)}</li>
        <li>Immediate available-fund change: {formatMinor(preview.availableChange)} (recovery bills are not cash until paid)</li>
      </ul>
      {preview.retainedReplacementCredits.length ? <p role="status" className="text-amber-700 dark:text-amber-300">
        Related replacement credits remain earned, including amounts already used. The group advances that entitlement.
        Recovering this receipt from its original payer funds it; absorbing it uses the group fund. Do not separately claw back the same entitlement.
      </p> : null}
      {kind==="credit" || kind==="receipt" ? <>
        <label className="block">Who covers the previously provided benefit?
          <select name="disposition" required className={input}>
            <option value="recover">Recover {formatMinor(preview.recoverable)} from this member in a new bill</option>
            <option value="fund">Absorb {formatMinor(preview.recoverable)} through the group fund; no debt</option>
          </select>
        </label>
        <label className="block">New recovery bill due date (if recovering)<input type="date" name="due" defaultValue={defaultDue} className={input} /></label>
      </> : <input type="hidden" name="disposition" value="restore" />}
      <label className="block">Reason<textarea name="reason" required minLength={5} maxLength={300} className={input} /></label>
      {kind==="receipt" || kind==="refund" ? <label className="flex items-start gap-2"><input type="checkbox" name="notActualTransfer" required />
        I checked the bank/cash evidence: the original transfer did not happen. This is not a real money return.</label> : null}
      <label className="flex items-start gap-2"><input type="checkbox" name="reviewed" required />I reviewed the source, member, amounts and fund impact.</label>
      <Button type="submit" disabled={!operationKey} pending={pending} pendingLabel="Recording...">Record reviewed correction</Button>
    </form> : null}
    <FeedbackMessage ok={state.ok} message={state.message} />
  </details>;
}
