import "server-only";
import { sqlClient } from "./db";
import { formatMinor } from "./format-money";
import {
  seasonReminderDueDates,
  SEASON_PAYMENT_REMINDER_COPY,
} from "./season-calculations";
import { notify } from "./push";
import { logAppError } from "./error-log";
import { PAYMENT_REMINDER_CANDIDATES_SQL,CLAIM_PAYMENT_REMINDER_SQL } from "./payment-reminders-sql";

type ReminderInvoiceRow = {
  ledger_amount_minor: number;
  id: number;
  player_id: number;
  name: string;
  period: string;
  due_date: string;
  gross_minor: number;
  credit_minor: number;
};

export type SeasonReminderResult = {
  checked: number;
  notified: number;
  failed: number;
};

export async function sendPaymentReminders(now: Date = new Date()): Promise<SeasonReminderResult> {
  const dates = seasonReminderDueDates(now);
  const config = await sqlClient.query("SELECT value FROM app_settings WHERE key='payment_reminder_interval_days'");
  const raw = config[0]?.value == null ? 7 : Number(config[0].value);
  if (!Number.isInteger(raw) || raw<1 || raw>30) throw new Error("Payment reminder interval must be 1-30 days.");
  const rows = await sqlClient.query(PAYMENT_REMINDER_CANDIDATES_SQL,[dates.today,dates.threeDays,raw]);
  const result = { checked: rows.length,notified: 0,failed: 0 };
  for (const due of rows) {
    const key = String(due.due_key);
    const claimed = await sqlClient.query(CLAIM_PAYMENT_REMINDER_SQL,[key,String(due.due_on)>dates.today ? "soon" : "due",raw]);
    if (!claimed.length) continue;
    try {
      const actionable = await sqlClient.query(`SELECT 1 FROM dues WHERE due_key=$1 AND status='open'
        AND amount_minor=$2 AND payer_player_id=$3`,[key,Number(due.amount_minor),Number(due.payer_player_id)]);
      if (actionable.length) {
        await notify("payment_due",{
          title: String(due.due_on)>dates.today ? "Payment due soon" : "Payment reminder",
          body: "An open bill needs your attention. Check Payments for the amount, recipient and reference.",
          url: "/payments",tag: `payment-reminder-${key}`,
        },{ playerIds: [Number(due.payer_player_id)],throwOnFailure: true });
        result.notified++;
      }
      await sqlClient.query("UPDATE payment_due_reminders SET sent_at=now(),leased_at=NULL,last_error=NULL WHERE due_key=$1",[key]);
    } catch (error) {
      result.failed++;
      await logAppError(error,"payments.due-reminder");
      await sqlClient.query("UPDATE payment_due_reminders SET leased_at=NULL,last_error=$2 WHERE due_key=$1",
        [key,error instanceof Error ? error.message : "Reminder delivery failed."]);
    }
  }
  return result;
}

/**
 * Send the two scheduled nudges used by the daily cron. The app_settings key is
 * claimed before sending so repeated cron invocations cannot create a push
 * storm for the same invoice.
 */
export async function sendSeasonPaymentReminders(
  now: Date = new Date(),
): Promise<SeasonReminderResult> {
  const dates = seasonReminderDueDates(now);
  const invoices = (await sqlClient.query(
    `SELECT si.id, si.player_id, p.name, si.period, si.due_date,
            si.gross_minor, si.credit_minor,d.amount_minor AS ledger_amount_minor
       FROM season_invoices si
       JOIN players p ON p.id = si.player_id
       JOIN dues d ON d.due_key='invoice:'||si.id AND d.status='open' AND d.amount_minor>0
      WHERE si.due_date = ANY($1::text[])
        AND si.paid_at IS NULL
        AND si.declared_paid_at IS NULL
        AND si.hidden_at IS NULL
        AND si.credit_minor < CEIL(si.gross_minor::numeric / 100) * 100
      ORDER BY si.due_date, p.name`,
    [[dates.threeDays, dates.today]],
  )) as ReminderInvoiceRow[];

  const groups = new Map<number, { rows: ReminderInvoiceRow[]; playerIds: Set<number> }>();
  for (const invoice of invoices) {
    const daysBeforeDue = invoice.due_date === dates.today ? 0 : 3;
    const claimed = (await sqlClient.query(
      `INSERT INTO app_settings(key, value)
       VALUES ($1, '1')
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [`season_invoice_reminder_${invoice.id}_${daysBeforeDue}`],
    )) as Array<{ key: string }>;
    if (claimed.length === 0) continue;
    const group = groups.get(daysBeforeDue) ?? { rows: [], playerIds: new Set<number>() };
    group.rows.push(invoice);
    group.playerIds.add(Number(invoice.player_id));
    groups.set(daysBeforeDue, group);
  }

  let notified = 0;
  let failed = 0;
  for (const [daysBeforeDue, group] of groups) {
    const playerIds = [...group.playerIds];
    const title = daysBeforeDue === 0 ? "Season payment due today" : "Season payment due soon";
    const body =
      daysBeforeDue === 0
        ? SEASON_PAYMENT_REMINDER_COPY.today
        : SEASON_PAYMENT_REMINDER_COPY.threeDays;
    try {
      await notify(
        "payment_due",
        {
          title,
          body,
          url: "/payments",
          tag: `season-invoice-reminder-${daysBeforeDue}-${daysBeforeDue === 0 ? dates.today : dates.threeDays}`,
        },
        { playerIds },
      );
      notified += playerIds.length;
    } catch (error) {
      failed += playerIds.length;
      await logAppError(error, "season.payment-reminders");
    }
  }

  return { checked: invoices.length, notified, failed };
}

/** Send the admin's one-tap reminder for a single still-unpaid invoice. */
export async function sendSeasonInvoiceReminder(invoiceId: number): Promise<boolean> {
  const rows = (await sqlClient.query(
    `SELECT si.id, si.player_id, p.name, si.period, si.gross_minor, si.credit_minor,d.amount_minor AS ledger_amount_minor
       FROM season_invoices si
       JOIN players p ON p.id = si.player_id
       JOIN dues d ON d.due_key='invoice:'||si.id AND d.status='open' AND d.amount_minor>0
      WHERE si.id = $1 AND si.paid_at IS NULL AND si.declared_paid_at IS NULL
        AND si.hidden_at IS NULL
        AND si.credit_minor < CEIL(si.gross_minor::numeric / 100) * 100`,
    [invoiceId],
  )) as Array<ReminderInvoiceRow>;
  const invoice = rows[0];
  if (!invoice) return false;

  const amount = Number(invoice.ledger_amount_minor);
  await notify(
    "payment_due",
    {
      title: "Season payment reminder",
      body: `${invoice.period} invoice · ${formatMinor(amount)} is still outstanding.`,
      url: "/payments",
      tag: `season-invoice-manual-${invoice.id}`,
    },
    { playerIds: [Number(invoice.player_id)] },
  );
  return true;
}
