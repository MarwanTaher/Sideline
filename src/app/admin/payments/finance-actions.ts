"use server";

import { z } from "zod";
import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import { sqlClient } from "@/lib/db";
import { logAppError } from "@/lib/error-log";
import { postCash, recordReceipt, refundMember } from "@/lib/payment-accounting";

export type FinanceActionState = { ok: boolean; message: string };
export async function paymentReminderSettingsAction(_previous: FinanceActionState,form: FormData): Promise<FinanceActionState> {
  const session = await auth();
  if (session?.user?.role !== "admin" && session?.user?.role !== "super") return { ok: false,message: "Not authorized." };
  try {
    const days = z.coerce.number().int().min(1).max(30).parse(form.get("days"));
    const draftDay = z.coerce.number().int().min(1).max(28).parse(form.get("draftDay"));
    await sqlClient.query(`INSERT INTO app_settings(key,value) VALUES('payment_reminder_interval_days',$1),('payment_monthly_draft_day',$2)
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`,[String(days),String(draftDay)]);
    revalidatePath("/admin/payments");
    return { ok: true,message: "Billing schedule saved. Drafts still require review and publication; notification preferences apply." };
  } catch (error) {
    await logAppError(error,"payments.reminder-settings");
    return { ok: false,message: "Enter a reminder interval of 1-30 days and a monthly draft day of 1-28." };
  }
}
const amount = z.coerce.number().int().safe();
const DEFAULT_NOTE: Record<string, string> = {
  receipt: "Payment received",
  direct: "Paid to member",
  allocate: "Matched to bills",
  refund: "Credit refund",
  opening: "Opening cash",
  facility: "Venue payment",
  checkpoint: "Balance check",
  "bank-checkpoint": "Bank check",
  reversal: "Entered by mistake",
  unmatched: "Unmatched transfer",
  "unmatched-refund": "Sent back",
};
const detailsSchema = z.object({
  key: z.string().uuid(),
  amount,
  method: z.string().trim().min(1).max(80),
  reference: z.string().trim().min(3).max(300),
  occurredAt: z.string().datetime({ offset: true }),
});
const billsSchema = z.array(z.object({ key: z.string().max(64),amount: amount.positive(),currency: z.string().length(3) })).min(1).max(100);

function refresh() {
  revalidatePath("/admin/payments");
  revalidatePath("/payments");
  revalidatePath("/");
}

export async function financeAction(_previous: FinanceActionState, form: FormData): Promise<FinanceActionState> {
  const session = await auth();
  if (session?.user?.role !== "admin" && session?.user?.role !== "super") return { ok: false,message: "Not authorized." };
  const actor = session.user.name || session.user.id || "admin";
  try {
    const raw = String(form.get("amount") ?? "").replace(",",".");
    const value = Number(raw);
    if (!/^-?\d+(?:[.,]\d{1,2})?$/.test(raw) || !Number.isFinite(value)) throw new Error("Enter an amount with at most two decimal places.");
    const kind = String(form.get("kind") ?? "");
    const typed = String(form.get("reference") ?? "").trim();
    const details = detailsSchema.parse({ key: form.get("operationKey"),amount: Math.round(value*100),
      method: form.get("method"),reference: typed.length >= 3 ? typed : DEFAULT_NOTE[kind] ?? "Recorded by admin",
      occurredAt: form.get("occurredAt") });
    if (kind === "receipt" || kind === "direct" || kind === "allocate") {
      await recordReceipt(billsSchema.parse(JSON.parse(String(form.get("items")))),details,actor,kind === "direct",
        kind === "allocate" ? z.string().min(1).max(100).parse(form.get("existingReceipt")) : null);
    } else if (kind === "bank-checkpoint") {
      if (form.get("reviewedOpenings") !== "on") throw new Error("Review all season openings and exclude duplicated carryover balances first.");
      await sqlClient.query("SELECT sideline_record_bank_checkpoint($1,$2,$3,$4)",
        [details.key,details.amount,z.string().trim().min(5).parse(details.reference),actor]);
    } else {
      const seasonId = z.coerce.number().int().positive().parse(form.get("seasonId"));
      if (kind === "unmatched" || kind === "unmatched-refund") {
        const payer = form.get("playerId");
        await sqlClient.query("SELECT sideline_record_unmatched_cash($1,$2,$3,$4,$5,$6,$7::timestamptz,$8,$9)",
          [details.key,seasonId,payer ? z.coerce.number().int().positive().parse(payer) : null,
            details.amount,details.method,details.reference,details.occurredAt,actor,
            kind === "unmatched-refund" ? z.string().min(1).max(100).parse(form.get("existingReceipt")) : null]);
      } else if (kind === "refund") {
        await refundMember(seasonId,z.coerce.number().int().positive().parse(form.get("playerId")),details,
          String(form.get("note") ?? "").trim().slice(0,300) || "Credit refund",actor);
      } else if (kind === "checkpoint") {
        await sqlClient.query(`SELECT sideline_record_payment_checkpoint($1,$2,$3,$4,$5)`,
          [details.key,seasonId,details.amount,details.reference,actor]);
      } else if (kind === "opening" || kind === "facility" || kind === "reversal") {
        if (kind === "opening" && session.user.role !== "super") throw new Error("Only a super-admin can approve opening cash.");
        const matchId = form.get("matchId") ? z.coerce.number().int().positive().parse(form.get("matchId")) : null;
        if (kind === "facility" && details.amount <= 0) throw new Error("Enter the positive amount actually paid to the facility.");
        await postCash(seasonId,matchId,kind,{ ...details,amount: kind === "facility" ? -details.amount : details.amount },
          actor,kind === "reversal" ? z.string().min(1).parse(form.get("reverses")) : null);
      } else throw new Error("Unknown financial operation.");
    }
    refresh();
    return { ok: true,message: "Financial record saved. Repeating this operation will not duplicate it." };
  } catch (error) {
    await logAppError(error,"payments.financial-operation");
    return { ok: false,message: error instanceof z.ZodError ? "Check amount, reference and payment details."
      : error instanceof Error ? error.message : "The financial operation failed." };
  }
}
