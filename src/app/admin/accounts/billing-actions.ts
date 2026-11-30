"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { clubToday } from "@/lib/dues-summary";
import { auth } from "@/auth";
import {
  deleteInvoice,
  generateInvoices,
  refreshInvoiceDrafts,
  setInvoicePaid,
  setInvoicePlayingDays,
  updateSeasonRates,
  updatePaymentDetails,
  declareAllInvoicesPaid,
  setInvoiceHidden,
  confirmDeclaredInvoices,
} from "@/lib/season-billing";
import { reviewScan, reportScan, withdrawScan } from "@/lib/multisport";
import { sqlClient } from "@/lib/db";
import { sendSeasonInvoiceReminder } from "@/lib/season-reminders";
import { publishDraftInvoices } from "@/lib/season-billing";
import { logAppError } from "@/lib/error-log";

export type BillingActionState = { ok: boolean; message: string };

async function requireAdmin(): Promise<string | null> {
  const session = await auth();
  const role = session?.user?.role;
  return role === "admin" || role === "super" ? null : "Not allowed.";
}

async function actorName(): Promise<string> {
  const session = await auth();
  return session?.user?.name ?? "admin";
}

function revalidateBilling(): void {
  revalidatePath("/admin/accounts");
  revalidatePath("/admin/payments");
  revalidatePath("/payments");
  revalidatePath("/season");
}

export async function saveRatesAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const session = await auth();
  if (session?.user?.role !== "super") return { ok: false, message: "Only a super-admin can change contract rates and rules." };

  const seasonId = Number(formData.get("seasonId"));
  if (!Number.isInteger(seasonId)) return { ok: false, message: "Invalid season." };

  // Admins type PLN; everything is stored in grosz.
  const toMinor = (key: string): number => {
    const raw = String(formData.get(key) ?? "").replace(",", ".");
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : -1;
  };

  const dayRateMinor = toMinor("dayRate");
  const multisportCreditMinor = toMinor("multisportCredit");
  const guestRateMinor = toMinor("guestRate");
  const extensionCostMinor = toMinor("extensionCost");
  const paymentDueDay = Number(formData.get("paymentDueDay"));
  const extensionMinExtra = Number(formData.get("extensionMinExtra"));

  if (
    dayRateMinor < 0 ||
    multisportCreditMinor < 0 ||
    guestRateMinor < 0 ||
    extensionCostMinor < 0
  ) {
    return { ok: false, message: "Amounts must be zero or more." };
  }
  if (!Number.isInteger(paymentDueDay) || paymentDueDay < 1 || paymentDueDay > 28) {
    return { ok: false, message: "Due day must be between 1 and 28." };
  }
  if (!Number.isInteger(extensionMinExtra) || extensionMinExtra < 1) {
    return { ok: false, message: "Minimum extra players must be at least 1." };
  }

  const splitMode = formData.get("splitMode") === "active" ? "active" : "cap";
  const newRulesRaw = String(formData.get("newRulesFrom") ?? "").trim();
  if (newRulesRaw !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(newRulesRaw)) {
    return { ok: false, message: "New rules date must be a date, or empty for the old rules." };
  }
  const newRulesFrom = newRulesRaw === "" ? null : newRulesRaw;

  try {
    await updateSeasonRates(seasonId, {
      splitMode,
      newRulesFrom,
      dayRateMinor,
      multisportCreditMinor,
      paymentDueDay,
      guestRateMinor,
      extensionCostMinor,
      extensionMinExtra,
    });
  } catch (error) {
    await logAppError(error, "payments.rates");
    return { ok: false, message: error instanceof Error ? error.message : "Could not update contract rules." };
  }

  revalidateBilling();
  return {
    ok: true,
    message: "Rates saved. Invoices already raised keep the rate they were billed at.",
  };
}

export async function savePaymentDetailsAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const seasonId = Number(formData.get("seasonId"));
  if (!Number.isInteger(seasonId)) return { ok: false, message: "Invalid season." };

  const str = (key: string) => String(formData.get(key) ?? "").slice(0, 300);

  await updatePaymentDetails(seasonId, {
    paymentName: str("paymentName"),
    paymentAccount: str("paymentAccount"),
    paymentMethod: str("paymentMethod"),
    paymentNote: str("paymentNote"),
    payLink: str("payLink"),
  });

  revalidateBilling();
  return { ok: true, message: "Transfer details saved." };
}

/** Player-facing: "pay together" — mark every open bill as sent, or undo it. */
export async function declareAllPaidAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const session = await auth();
  const playerId = session?.user?.playerId;
  if (playerId == null) return { ok: false, message: "Only player accounts can do this." };

  const seasonId = Number(formData.get("seasonId"));
  if (!Number.isInteger(seasonId) || seasonId <= 0) {
    return { ok: false, message: "Invalid season." };
  }

  const declared = formData.get("declared") !== "false";
  const changed = await declareAllInvoicesPaid(
    seasonId,
    Number(playerId),
    declared,
    String(formData.get("note") ?? "").slice(0, 200),
  );

  revalidatePath("/season");
  revalidatePath("/admin/accounts");
  revalidatePath("/");
  if (changed === 0) {
    return { ok: false, message: "Nothing to update — refresh the page." };
  }
  return {
    ok: true,
    message: declared
      ? "Marked as sent — an admin will confirm when it arrives."
      : "Undone. The bill is open again.",
  };
}

/** Admin: hide an invoice from the player, or show it again. */
export async function setInvoiceHiddenAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const invoiceId = Number(formData.get("invoiceId"));
  if (!Number.isInteger(invoiceId)) return { ok: false, message: "Invalid invoice." };
  const hidden = formData.get("hidden") === "true";

  try {
    await setInvoiceHidden(invoiceId, hidden);
  } catch (error) {
    await logAppError(error, "payments.invoice-visibility");
    return { ok: false, message: error instanceof Error ? error.message : "Could not update the invoice." };
  }
  revalidateBilling();
  revalidatePath("/");
  return {
    ok: true,
    message: hidden ? "Hidden from the player." : "Visible to the player again.",
  };
}

export async function generateInvoicesAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const seasonId = Number(formData.get("seasonId"));
  const period = String(formData.get("period") ?? "");
  if (!Number.isInteger(seasonId) || !/^\d{4}-\d{2}$/.test(period)) {
    return { ok: false, message: "Pick a month in YYYY-MM form." };
  }

  const dueDate = z.string().date().safeParse(formData.get("dueDate"));
  if (!dueDate.success) return { ok: false,message: "Choose an explicit due date for the refreshed drafts." };
  if (dueDate.data<clubToday()) return { ok: false,message: "Choose a current or future deadline so a newly published bill is not already overdue." };
  const result = await generateInvoices(seasonId, period, { draft: true });
  const session = await auth();
  await refreshInvoiceDrafts(seasonId,period,dueDate.data,session?.user?.name || session?.user?.id || "admin");
  if (result.playingDays === 0) {
    return {
      ok: false,
      message: `No playing Sundays fall in ${period} inside the contract period.`,
    };
  }

  revalidateBilling();
  return {
    ok: true,
    message: `${period}: ${result.playingDays} Sundays · ${result.created} draft invoice(s) prepared${
      result.skipped > 0 ? `, ${result.skipped} already existed` : ""
    }.`,
  };
}

export async function setInvoicePaidAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const invoiceId = Number(formData.get("invoiceId"));
  if (!Number.isInteger(invoiceId)) return { ok: false, message: "Invalid invoice." };
  const paid = formData.get("paid") === "true";
  if (!paid) return { ok: false, message: "Confirmed receipts cannot be undone. A reviewed correction is required." };

  try {
    if (!(await setInvoicePaid(invoiceId, paid))) {
      return { ok: false, message: "This invoice is no longer payable. Refresh before confirming receipt." };
    }
  } catch (error) {
    await logAppError(error, "payments.invoice-confirm");
    return { ok: false, message: error instanceof Error ? error.message : "Could not confirm receipt." };
  }
  revalidateBilling();
  return { ok: true, message: paid ? "Marked paid." : "Marked unpaid." };
}

export async function confirmDeclaredInvoicesAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const seasonId = Number(formData.get("seasonId"));
  const period = String(formData.get("period") ?? "");
  if (!Number.isInteger(seasonId) || seasonId <= 0 || !/^\d{4}-\d{2}$/.test(period)) {
    return { ok: false, message: "Invalid season or billing period." };
  }

  let confirmed: number;
  try {
    confirmed = await confirmDeclaredInvoices(seasonId, period);
  } catch (error) {
    await logAppError(error,"payments.confirm-declared");
    return { ok: false,message: "Use the receipt inbox to record the actual amount, method and transfer reference." };
  }
  revalidateBilling();
  return {
    ok: true,
    message: confirmed
      ? `${confirmed} declared payment(s) confirmed for ${period}.`
      : `No declared payments were waiting for confirmation in ${period}.`,
  };
}

export async function sendInvoiceReminderAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const invoiceId = Number(formData.get("invoiceId"));
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    return { ok: false, message: "Invalid invoice." };
  }

  const sent = await sendSeasonInvoiceReminder(invoiceId);
  if (!sent) {
    return {
      ok: false,
      message: "This invoice is paid, already declared, or no longer exists.",
    };
  }
  return { ok: true, message: "Reminder sent." };
}

export async function setPlayingDaysAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const invoiceId = Number(formData.get("invoiceId"));
  const days = Number(formData.get("playingDays"));
  if (!Number.isInteger(invoiceId) || !Number.isInteger(days) || days < 0 || days > 6) {
    return { ok: false, message: "Playing days must be between 0 and 6." };
  }

  try {
    await setInvoicePlayingDays(invoiceId, days);
  } catch (error) {
    await logAppError(error, "season.invoice-days");
    return { ok: false, message: error instanceof Error ? error.message : "Could not correct billed days." };
  }
  revalidateBilling();
  return { ok: true, message: "Amount recalculated." };
}

export async function deleteInvoiceAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const invoiceId = Number(formData.get("invoiceId"));
  if (!Number.isInteger(invoiceId)) return { ok: false, message: "Invalid invoice." };

  try {
    await deleteInvoice(invoiceId);
  } catch (error) {
    await logAppError(error, "payments.invoice-delete");
    return { ok: false, message: error instanceof Error ? error.message : "Could not delete the draft." };
  }
  revalidateBilling();
  return { ok: true, message: "Invoice deleted; any credits return to the next bill." };
}

export async function reviewScanAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  const scanId = Number(formData.get("scanId"));
  if (!Number.isInteger(scanId)) return { ok: false, message: "Invalid scan." };
  const approve = formData.get("approve") === "true";

  let reviewed: Awaited<ReturnType<typeof reviewScan>>;
  try {
    reviewed = await reviewScan(scanId, approve, await actorName());
  } catch (error) {
    await logAppError(error,"payments.review-scan");
    return { ok: false,message: error instanceof Error ? error.message : "Scan review failed." };
  }
  revalidateBilling();
  if (reviewed) {
    revalidatePath(`/matches/${reviewed.matchId}/payments`);
    revalidatePath("/payments");
  }
  return {
    ok: true,
    message: approve ? "Scan approved; any fee discount or late credit was recorded atomically." : "Scan rejected.",
  };
}

/** Admin: settle a player's leftover MultiSport credit (refunded, or to the fund). */
export async function settleLeftoverCreditAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };

  void formData;
  return { ok: false,message: "Use Member credit and refund requests in Payments to record the actual transfer. Admins cannot silently donate a member's balance." };
}

/** Player-facing: report or withdraw your own MultiSport scan. */
export async function reportScanAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const session = await auth();
  const playerId = session?.user?.playerId;
  if (playerId == null) return { ok: false, message: "Only player accounts can report a scan." };

  const matchId = Number(formData.get("matchId"));
  const seasonId = Number(formData.get("seasonId"));
  if (!Number.isInteger(matchId) || !Number.isInteger(seasonId)) {
    return { ok: false, message: "Invalid request." };
  }

  if (formData.get("withdraw") === "true") {
    try {
      await withdrawScan(matchId, Number(playerId));
      revalidatePath("/season"); revalidatePath("/payments");
      return { ok: true, message: "Scan report withdrawn." };
    } catch (error) {
      await logAppError(error,"payments.withdraw-scan");
      return { ok: false,message: error instanceof Error ? error.message : "Could not withdraw the report." };
    }
  }

  // Only someone who actually played can have scanned.
  const played = (await sqlClient.query(
    `SELECT s.multisport_credit_minor FROM matches m JOIN seasons s ON s.id=m.season_id
      WHERE m.id=$1 AND s.id=$3 AND s.subscription_enabled AND (
        EXISTS(SELECT 1 FROM match_availability WHERE match_id=m.id AND player_id=$2 AND status='in')
        OR EXISTS(SELECT 1 FROM payment_participants WHERE match_id=m.id AND player_id=$2))`,
    [matchId, Number(playerId),seasonId],
  )) as Array<{ multisport_credit_minor: number }>;
  if (played.length === 0) {
    return { ok: false, message: "You weren't marked IN for that match." };
  }

  try {
    await reportScan(matchId, Number(playerId), Number(played[0].multisport_credit_minor));
    revalidatePath("/season"); revalidatePath("/payments");
    return { ok: true, message: "Reported — an admin will confirm it." };
  } catch (error) {
    await logAppError(error,"payments.report-scan");
    return { ok: false,message: error instanceof Error ? error.message : "Could not report the scan." };
  }
}

/** P4.1: publish a month's draft invoices (made by the monthly cron). */
export async function publishDraftsAction(
  _prev: BillingActionState,
  formData: FormData,
): Promise<BillingActionState> {
  const denied = await requireAdmin();
  if (denied) return { ok: false, message: denied };
  const seasonId = Number(formData.get("seasonId"));
  const period = String(formData.get("period") ?? "");
  if (!Number.isInteger(seasonId) || seasonId <= 0 || !/^\d{4}-\d{2}$/.test(period)) {
    return { ok: false, message: "Invalid season or billing period." };
  }
  let published: number;
  try {
    if (formData.get("reviewed")!=="on") return { ok: false,message: "Review amounts, credits, members and due dates before publishing." };
    const preview = z.array(z.object({ id: z.number().int().positive(),credit: z.number().int().nonnegative(),
      gross: z.number().int().nonnegative(),due: z.string().date() })).min(1).max(100)
      .parse(JSON.parse(String(formData.get("preview"))));
    published = await publishDraftInvoices(seasonId, period,preview);
  } catch (error) {
    await logAppError(error,"payments.publish-drafts");
    return { ok: false,message: error instanceof Error ? error.message : "Draft publication failed." };
  }
  revalidateBilling();
  revalidatePath("/");
  return published > 0
    ? { ok: true, message: `${published} draft invoice(s) for ${period} published to players.` }
    : { ok: false, message: "No drafts left to publish." };
}
