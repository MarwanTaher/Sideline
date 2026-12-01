"use client";

import { useActionState } from "react";
import { paymentReminderSettingsAction } from "./finance-actions";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

const field =
  "mx-1.5 w-16 rounded-lg border border-black/10 bg-white px-2 py-1.5 text-center text-sm tabular-nums dark:border-white/15 dark:bg-neutral-900";

export function PaymentReminderSettings({ days, draftDay }: { days: number; draftDay: number }) {
  const [state, action, pending] = useActionState(paymentReminderSettingsAction, { ok: false, message: "" });
  return (
    <form onSubmit={submitKeepingValues(action)} className="space-y-3 text-sm">
      <label className="block">
        Prepare next month&apos;s draft bills on day
        <input required name="draftDay" type="number" min={1} max={28} defaultValue={draftDay} className={field} />
        <span className="block text-xs text-neutral-500">You still check and send them yourself.</span>
      </label>
      <label className="block">
        Remind late payers every
        <input required name="days" type="number" min={1} max={30} defaultValue={days} className={field} />
        days
        <span className="block text-xs text-neutral-500">Players are also reminded 3 days before and on the due date.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" pending={pending} pendingLabel="Saving…">
          Save
        </Button>
        <FeedbackMessage ok={state.ok} message={state.ok ? "Saved." : state.message} />
      </div>
    </form>
  );
}
