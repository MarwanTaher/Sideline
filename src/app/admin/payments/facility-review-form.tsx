"use client";

import { useActionState,useState } from "react";
import { matchFinanceAction } from "./match-finance-actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

export function FacilityReviewForm({ matchId,basis,paid,approved,bill,accepted }: {
  matchId: number; basis: unknown; paid: number; approved: number; bill: number; accepted: number;
}) {
  const [state,action,pending] = useActionState(matchFinanceAction,{ ok: false,message: "" });
  const [key,setKey] = useState("");
  const input = "w-full rounded border border-black/15 bg-transparent p-2 dark:border-white/15";
  return <details onToggle={(event) => { if (event.currentTarget.open && !key) setKey(crypto.randomUUID()); }}
    className="rounded-xl border border-black/10 p-3 text-sm dark:border-white/10">
    <summary className="cursor-pointer font-medium">Review facility bill and resolve variance</summary>
    <form action={action} className="mt-3 space-y-3">
      <input type="hidden" name="kind" value="facility-review" /><input type="hidden" name="matchId" value={matchId} />
      <input type="hidden" name="operationKey" value={key} /><input type="hidden" name="basis" value={JSON.stringify(basis)} />
      <input type="hidden" name="paid" value={paid} />
      <label className="block">Scans accepted by the facility (app approved: {approved})
        <input required name="accepted" type="number" min={0} max={approved} defaultValue={accepted} className={input} />
      </label>
      <label className="block">Final facility bill (PLN)
        <input required name="bill" inputMode="decimal" defaultValue={(bill/100).toFixed(2)} className={input} />
      </label>
      <label className="block">Vendor reference / reason for any difference
        <textarea required minLength={5} maxLength={300} name="reason" className={input} />
      </label>
      <p className="text-xs text-neutral-500">The reviewed vendor bill becomes the remaining cash commitment. This does not record payment or silently remove member credit. Use a separate reviewed correction for a mistaken scan.</p>
      <label className="flex items-start gap-2"><input type="checkbox" name="resolved" />
        Close this review: the full vendor bill was actually paid, pending scans are resolved, and I accept/explain the variance.</label>
      <Button type="submit" disabled={!key || state.ok} pending={pending} pendingLabel="Saving...">Record facility review</Button>
      <FeedbackMessage ok={state.ok} message={state.message} />
    </form>
  </details>;
}
