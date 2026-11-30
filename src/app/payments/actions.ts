"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import { declareSelectedDues } from "@/lib/dues";
import { parseDueKey } from "@/lib/dues-summary";
import { logAppError } from "@/lib/error-log";

export type PayActionState = { ok: boolean; message: string };

const itemsSchema = z.array(z.object({
  key: z.string().max(64),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
})).min(1).max(100);

/**
 * Declare exactly the displayed whole bills in one atomic operation. The
 * database rechecks payer, amounts and currency after locking their sources.
 * Match-pot shares keep their legacy action until receipt reconciliation.
 */
export async function declarePaymentsAction(
  _prev: PayActionState,
  formData: FormData,
): Promise<PayActionState> {
  const session = await auth();
  const playerId = session?.user?.playerId;
  if (playerId == null) return { ok: false, message: "Only player accounts can do this." };

  let items: unknown;
  try {
    items = JSON.parse(String(formData.get("items")));
  } catch {
    return { ok: false, message: "Invalid payment selection. Refresh the page." };
  }
  const parsed = itemsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, message: "Nothing to update — refresh the page." };
  const refs = parsed.data.map(({ key }) => ({ key, ref: parseDueKey(key) }));
  if (refs.some((r) => r.ref == null || r.ref.kind === "share" || r.ref.kind === "guest_share")) {
    return { ok: false, message: "Nothing to update — refresh the page." };
  }

  const undo = formData.get("undo") === "1";
  const note = String(formData.get("note") ?? "").slice(0, 200);
  let changed: number;
  try {
    changed = await declareSelectedDues(Number(playerId), parsed.data, undo, note);
  } catch (error) {
    await logAppError(error, "payments.declare-selected");
    return { ok: false, message: error instanceof Error ? error.message : "Could not update the selected payments." };
  }

  revalidatePath("/payments");
  revalidatePath("/admin/payments");
  revalidatePath("/");
  if (changed === 0) return { ok: false, message: "Nothing to update — refresh the page." };
  return {
    ok: true,
    message: undo ? "Undone. It's open again." : "Marked as sent — an admin confirms when it arrives.",
  };
}
