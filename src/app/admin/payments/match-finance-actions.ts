"use server";

import { z } from "zod";
import { auth } from "@/auth";
import { sqlClient } from "@/lib/db";
import { logAppError } from "@/lib/error-log";
import { processPaymentBilling } from "@/lib/payment-billing";
import { revalidatePath } from "next/cache";
import type { FinanceActionState } from "./finance-actions";

/** Notes are optional; the database needs at least five characters, so fall back to a default. */
function reasonOr(form: FormData, fallback: string): string {
  const typed = String(form.get("reason") ?? "").trim().slice(0, 300);
  return typed.length >= 5 ? typed : fallback;
}

export async function matchFinanceAction(_previous: FinanceActionState, form: FormData): Promise<FinanceActionState> {
  const session = await auth();
  if (session?.user?.role !== "admin" && session?.user?.role !== "super") return { ok: false,message: "Not authorized." };
  try {
    const matchId = z.coerce.number().int().positive().parse(form.get("matchId"));
    const actor = session.user.name || session.user.id || "admin";
    const kind = form.get("kind");
    if (kind === "issue") {
      if (form.get("reviewed") !== "on") throw new Error("Review all participants, fees and late snapshot warnings first.");
      await processPaymentBilling(matchId,true,actor);
    } else if (kind === "guest-scan") {
      await sqlClient.query("SELECT sideline_report_guest_payment_scan($1,$2,$3)",
        [matchId,z.coerce.number().int().positive().parse(form.get("guestId")),actor]);
    } else if (kind === "player-scan") {
      await sqlClient.query("SELECT sideline_report_player_payment_scan($1,$2,$3)",
        [matchId,z.coerce.number().int().positive().parse(form.get("playerId")),actor]);
    } else if (kind === "replace") {
      const beneficiary = String(form.get("beneficiary") ?? "");
      await sqlClient.query("SELECT sideline_set_replacement($1,$2,$3,$4)",[
        matchId,z.string().regex(/^[pg]:[1-9]\d*$/).parse(form.get("identity")),
        beneficiary === "" ? null : z.coerce.number().int().positive().parse(beneficiary),actor]);
    } else if (kind === "facility-review") {
      const raw = String(form.get("bill") ?? "");
      if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) throw new Error("Enter the actual vendor bill with at most two decimal places.");
      const bill = z.number().int().nonnegative().safe().parse(Math.round(Number(raw.replace(",","."))*100));
      await sqlClient.query("SELECT sideline_review_facility($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",[
        z.string().uuid().parse(form.get("operationKey")),matchId,z.coerce.number().int().nonnegative().parse(form.get("accepted")),bill,
        form.get("resolved")==="on",reasonOr(form,"Venue bill checked"),
        JSON.stringify(z.record(z.string(),z.unknown()).parse(JSON.parse(String(form.get("basis"))))),
        z.coerce.number().int().safe().parse(form.get("paid")),actor,
      ]);
    } else if (kind === "waive" || kind === "add") {
      const identity = z.string().regex(/^[pg]:[1-9]\d*$/).parse(form.get("identity"));
      const reason = reasonOr(form,kind === "waive" ? "Waived by admin" : "Added by admin");
      await sqlClient.query("SELECT sideline_review_payment_participant($1,$2,$3,$4,$5)",
        [matchId,identity,kind,reason,actor]);
    } else throw new Error("Unknown match billing operation.");
    revalidatePath("/admin/payments");
    revalidatePath("/payments");
    return { ok: true,message: "Match billing updated." };
  } catch (error) {
    await logAppError(error,"payments.matchday-review");
    return { ok: false,message: error instanceof z.ZodError ? "Check participant and reason."
      : error instanceof Error ? error.message : "Match billing failed." };
  }
}
