"use client";

import { useActionState,useState } from "react";
import { requestCreditRefundAction,donateCreditAction } from "./credit-actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

export function CreditRefundButton({ seasonId,requested }: { seasonId: number; requested: boolean }) {
  const [state,action,pending] = useActionState(requestCreditRefundAction,{ ok: false,message: "" });
  return <form action={action} className="mt-2">
    <input type="hidden" name="seasonId" value={seasonId} />
    <input type="hidden" name="cancel" value={requested ? "true" : "false"} />
    <Button type="submit" variant="secondary" disabled={state.ok} pending={pending} pendingLabel="Updating...">
      {requested ? "Cancel refund request" : "Request refund"}
    </Button>
    <FeedbackMessage ok={state.ok} message={state.message} />
  </form>;
}

export function CreditDonationForm({ seasonId }: { seasonId: number }) {
  const [state,action,pending] = useActionState(donateCreditAction,{ ok: false,message: "" });
  const [key,setKey] = useState("");
  return <details className="mt-2 text-sm" onToggle={(event) => {
    if (event.currentTarget.open && !key) setKey(crypto.randomUUID());
  }}>
    <summary className="cursor-pointer">Optionally donate some of your credit</summary>
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="seasonId" value={seasonId} />
      <input type="hidden" name="operationKey" value={key} />
      <label>Amount (PLN) <input required name="amount" inputMode="decimal" className="w-24 rounded border bg-transparent p-1" /></label>
      <label className="block text-xs"><input required type="checkbox" name="consent" /> I choose to give this credit to the group fund, without receiving cash. This cannot be undone through an unpaid toggle.</label>
      <Button type="submit" variant="secondary" disabled={!key || state.ok} pending={pending} pendingLabel="Recording...">Donate my credit</Button>
      <FeedbackMessage ok={state.ok} message={state.message} />
    </form>
  </details>;
}
