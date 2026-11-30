"use server";

import { z } from "zod";
import { auth } from "@/auth";
import { sqlClient } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { logAppError } from "@/lib/error-log";
import type { PayActionState } from "./actions";

export async function requestCreditRefundAction(_previous: PayActionState, form: FormData): Promise<PayActionState> {
  const session = await auth();
  const playerId = session?.user?.playerId;
  if (playerId == null) return { ok: false,message: "Only player accounts can request their own refund." };
  try {
    const seasonId = z.coerce.number().int().positive().parse(form.get("seasonId"));
    const cancel = form.get("cancel")==="true";
    await sqlClient.query("SELECT sideline_request_member_refund($1,$2,$3)",[seasonId,Number(playerId),cancel]);
    revalidatePath("/payments"); revalidatePath("/admin/payments");
    return { ok: true,message: cancel ? "Request cancelled. Remaining credit can reduce the next eligible bill."
      : "Refund requested. Credit is reserved from automatic billing until the request is resolved." };
  } catch (error) {
    await logAppError(error,"payments.request-credit-refund");
    return { ok: false,message: "Could not request the refund. Refresh and retry." };
  }

}

export async function donateCreditAction(_previous: PayActionState,form: FormData): Promise<PayActionState> {
  const session = await auth();
  const playerId = session?.user?.playerId;
  if (!session?.user || playerId == null) return { ok: false,message: "Only player accounts can donate their own credit." };
  try {
    if (form.get("consent")!=="on") return { ok: false,message: "Explicitly confirm donating your own credit. This is not a refund." };
    const seasonId = z.coerce.number().int().positive().parse(form.get("seasonId"));
    const key = z.string().uuid().parse(form.get("operationKey"));
    const raw = z.string().regex(/^\d+(?:[.,]\d{1,2})?$/).parse(form.get("amount")).replace(",",".");
    const amount = z.number().int().positive().safe().parse(Math.round(Number(raw)*100));
    await sqlClient.query("SELECT sideline_donate_member_credit($1,$2,$3,$4,$5,$6)",
      [key,seasonId,Number(playerId),amount,"Member explicitly donated their own unused credit",session.user.name || session.user.id || String(playerId)]);
    revalidatePath("/payments"); revalidatePath("/admin/payments");
    return { ok: true,message: "Your donation was recorded once. No new cash receipt was created." };
  } catch (error) {
    await logAppError(error,"payments.donate-credit");
    return { ok: false,message: error instanceof z.ZodError ? "Enter a positive amount with up to two decimals."
      : error instanceof Error ? error.message : "The donation failed. Refresh your balance." };
  }
}
