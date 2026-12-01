"use server";

import { auth } from "@/auth";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { logAppError } from "@/lib/error-log";
import { applyPaymentCorrection,correctionPreviewSchema,previewPaymentCorrection,type CorrectionPreview } from "@/lib/payment-corrections";

export type CorrectionState = { ok: boolean; message: string; preview?: CorrectionPreview; source?: string; amount?: string };

export async function correctionAction(_previous: CorrectionState,form: FormData): Promise<CorrectionState> {
  const session = await auth();
  if (session?.user?.role !== "admin" && session?.user?.role !== "super") return { ok: false,message: "Not authorized." };
  try {
    const kind = z.enum(["credit","receipt","refund","bill"]).parse(form.get("kind"));
    const source = z.string().min(1).max(100).parse(form.get("source"));
    const amountText = String(form.get("amount") ?? "");
    let amount: number | null = null;
    if (kind === "bill") {
      if (!/^\d+(?:[.,]\d{1,2})?$/.test(amountText)) throw new Error("Enter the overcharge with at most two decimal places.");
      amount = z.number().int().positive().safe().parse(Math.round(Number(amountText.replace(",","."))*100));
    }
    if (form.get("step") !== "apply") {
      return { ok: false,message: "",preview: await previewPaymentCorrection(kind,source,amount),source,amount: amountText };
    }
    if (form.get("reviewed") !== "on") throw new Error("Review and acknowledge the financial impact first.");
    if ((kind === "receipt" || kind === "refund") && form.get("notActualTransfer") !== "on")
      throw new Error("Only reverse an incorrect record, not money that actually moved. Record a real refund separately.");
    const preview = correctionPreviewSchema.parse(JSON.parse(String(form.get("preview"))));
    const typedReason = String(form.get("reason") ?? "").trim().slice(0,300);
    await applyPaymentCorrection(z.string().uuid().parse(form.get("operationKey")),kind,source,
      z.enum(["recover","fund","restore"]).parse(form.get("disposition")),
      typedReason.length >= 5 ? typedReason : "Corrected by admin",
      form.get("due") ? z.iso.date().parse(form.get("due")) : null,preview,
      session.user.name || session.user.id || "admin",amount);
    revalidatePath("/admin/payments");
    revalidatePath("/payments");
    revalidatePath("/");
    return { ok: true,message: "Correction recorded. Original paid history remains unchanged." };
  } catch (error) {
    await logAppError(error,"payments.correction");
    return { ok: false,message: error instanceof z.ZodError ? "Check the correction details and refresh its preview."
      : error instanceof Error ? error.message : "Correction failed." };
  }
}
