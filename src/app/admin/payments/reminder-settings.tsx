"use client";

import { useActionState } from "react";
import { paymentReminderSettingsAction } from "./finance-actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";

export function PaymentReminderSettings({ days,draftDay }: { days: number; draftDay: number }) {
  const [state,action,pending] = useActionState(paymentReminderSettingsAction,{ ok: false,message: "" });
  return <form action={action} className="space-y-2 rounded-xl border border-black/10 p-3 text-sm dark:border-white/10">
    <label className="block">Prepare next month&apos;s drafts from day <input required name="draftDay" type="number" min={1} max={28}
      defaultValue={draftDay} className="w-16 rounded border border-black/15 bg-transparent p-1 dark:border-white/15" /> of each month</label>
    <label>Repeat overdue reminders every <input required name="days" type="number" min={1} max={30}
      defaultValue={days} className="w-16 rounded border border-black/15 bg-transparent p-1 dark:border-white/15" /> days</label>
    <p className="text-xs text-neutral-500">The daily job also checks 3 days before and on the due date. Drafts, paid bills and sent payments are excluded. Notification preferences apply.</p>
    <p className="text-xs text-neutral-500">The daily Warsaw-calendar job creates drafts only, including retries after that day. It never publishes or requests payment automatically.</p>
    <Button type="submit" variant="secondary" pending={pending} pendingLabel="Saving...">Save billing schedule</Button>
    <FeedbackMessage ok={state.ok} message={state.message} />
  </form>;
}
