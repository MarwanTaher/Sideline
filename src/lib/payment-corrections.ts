import "server-only";
import { z } from "zod";
import { sqlClient } from "./db";

export const correctionPreviewSchema = z.object({
  kind: z.enum(["credit","receipt","refund","bill"]),
  source: z.string(),
  seasonId: z.number().int().positive(),
  playerId: z.number().int().positive(),
  playerName: z.string(),
  seasonName: z.string(),
  amount: z.number().int().positive(),
  unused: z.number().int().nonnegative(),
  recoverable: z.number().int().nonnegative(),
  donated: z.number().int().nonnegative(),
  cashChange: z.number().int(),
  liabilityChange: z.number().int(),
  reserveChange: z.number().int(),
  availableChange: z.number().int(),
  previousRestored: z.number().int().nonnegative(),
  billReduction: z.number().int().nonnegative(),
  sources: z.array(z.object({ key: z.string(),remaining: z.number().int(),used: z.number().int() })),
  retainedReplacementCredits: z.array(z.object({ key: z.string(),earned: z.number().int(),used: z.number().int() })),
});
export type CorrectionPreview = z.infer<typeof correctionPreviewSchema>;

export async function previewPaymentCorrection(kind: CorrectionPreview["kind"],source: string,amount: number | null): Promise<CorrectionPreview> {
  const rows = await sqlClient.query("SELECT sideline_payment_correction_preview($1,$2,$3) AS preview",[kind,source,amount]);
  return correctionPreviewSchema.parse(rows[0]?.preview);
}

export async function applyPaymentCorrection(key: string,kind: CorrectionPreview["kind"],source: string,
  disposition: "recover" | "fund" | "restore",reason: string,due: string | null,preview: CorrectionPreview,actor: string,amount: number | null): Promise<void> {
  await sqlClient.query("SELECT sideline_apply_payment_correction($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",
    [key,kind,source,disposition,reason,due,JSON.stringify(preview),actor,amount]);
}
