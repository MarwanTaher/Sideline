"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clubToday } from "@/lib/dues-summary";
import type {
  Invoice,
  SeasonBillingSummary,
  SeasonRates,
  SeasonPaymentDetails,
  SeatCapGap,
  WithdrawnInvoiceWarning,
} from "@/lib/season-billing";
import type { MultisportScan } from "@/lib/multisport";
import { formatMinor } from "@/lib/format-money";
import { fmtDate, matchLabel } from "@/lib/format";
import { monthLabel } from "@/lib/season-payment-summary";
import {
  generateInvoicesAction,
  setPlayingDaysAction,
  deleteInvoiceAction,
  setInvoiceHiddenAction,
  reviewScanAction,
  saveRatesAction,
  savePaymentDetailsAction,
  sendInvoiceReminderAction,
  publishDraftsAction,
  type BillingActionState,
} from "./billing-actions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Banner, FeedbackMessage } from "@/components/ui/banner";
import { FinanceForm } from "@/app/admin/payments/finance-form";

const INITIAL: BillingActionState = { ok: false, message: "" };

const inputCls =
  "w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-neutral-900";
const card =
  "mt-5 overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900";
const cardHeader =
  "flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3 dark:border-white/10";

function useRefreshOnSuccess(...states: BillingActionState[]) {
  const router = useRouter();
  // The action result object only changes when an action completes.
  const success = states.find((s) => s.ok);
  useEffect(() => {
    if (success) router.refresh();
  }, [success, router]);
}

export default function BillingAdmin({
  seasonId,
  seasonName,
  period,
  periods,
  invoices,
  summary,
  rates,
  pendingScans,
  outstandingInvoices,
  withdrawnWarnings,
  seatGap,
}: {
  seasonId: number;
  seasonName: string;
  period: string;
  periods: string[];
  invoices: Invoice[];
  summary: SeasonBillingSummary;
  rates: SeasonRates;
  pendingScans: MultisportScan[];
  outstandingInvoices: Invoice[];
  withdrawnWarnings: WithdrawnInvoiceWarning[];
  seatGap: SeatCapGap | null;
}) {
  const drafts = invoices.filter((i) => i.isDraft);
  const [preparing, setPreparing] = useState(false);

  return (
    <>
      {drafts.length > 0 ? <PublishDrafts seasonId={seasonId} period={period} drafts={drafts} /> : null}

      {seatGap && seatGap.gapMinor > 0 ? (
        <Banner tone="warning" alert={false} className="mt-5">
          <p className="font-medium">
            {`${seatGap.emptySeats} empty seat${seatGap.emptySeats === 1 ? "" : "s"} — ${formatMinor(seatGap.gapMinor)} of the ${monthLabel(seatGap.period)} pitch cost isn't covered by bills`}
          </p>
          <p className="mt-0.5 text-xs">
            {seatGap.activeSubscribers} of {seatGap.subscriberCap} core players pay {formatMinor(seatGap.invoicedMinor)} of{" "}
            {formatMinor(seatGap.costMinor)}. Check Money before covering it from the fund.
          </p>
        </Banner>
      ) : null}

      <section className={card}>
        <header className={cardHeader}>
          <div>
            <h2 className="text-sm font-semibold">Monthly bills · {seasonName}</h2>
            <p className="mt-0.5 text-xs text-neutral-500">Pitch cost for the month, split across the core group.</p>
          </div>
          <Button size="sm" variant={preparing ? "ghost" : "secondary"} onClick={() => setPreparing((v) => !v)} aria-expanded={preparing}>
            {preparing ? "Close" : "Prepare bills"}
          </Button>
        </header>
        <div className="px-4 py-3">
          {preparing ? <PrepareBills seasonId={seasonId} period={period} drafts={drafts} dueDay={rates.paymentDueDay} /> : null}

          {periods.length > 0 ? (
            <nav aria-label="Month" className="flex gap-1.5 overflow-x-auto pb-1">
              {periods.map((p) => (
                <Link
                  key={p}
                  href={`/admin/payments?tab=billing&season=${seasonId}&period=${p}`}
                  aria-current={p === period ? "page" : undefined}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    p === period
                      ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                      : "border border-black/10 text-neutral-600 hover:bg-neutral-50 dark:border-white/15 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  }`}
                >
                  {monthLabel(p)}
                </Link>
              ))}
            </nav>
          ) : null}

          {summary.invoices > 0 ? (
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Paid" value={`${summary.paid} / ${summary.invoices}`} />
              <Stat label="Still due" value={formatMinor(summary.dueMinor)} warn={summary.dueMinor > 0} />
              <Stat label="Received" value={formatMinor(summary.collectedMinor)} />
              <Stat label="Rounding" value={`+${formatMinor(summary.roundingMinor)}`} />
            </div>
          ) : null}
        </div>

        {invoices.length === 0 ? (
          <p className="border-t border-black/5 px-4 py-6 text-center text-sm text-neutral-500 dark:border-white/10">
            No bills for {monthLabel(period)} yet. Use <span className="font-medium">Prepare bills</span> to create them.
          </p>
        ) : (
          <ul className="divide-y divide-black/5 border-t border-black/5 dark:divide-white/10 dark:border-white/10">
            {invoices.map((inv) => (
              <InvoiceRow key={inv.id} invoice={inv} />
            ))}
          </ul>
        )}
      </section>

      <section className={card}>
        <header className={cardHeader}>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            Still owed <Badge tone={outstandingInvoices.length ? "warning" : "success"}>{outstandingInvoices.length}</Badge>
          </h2>
          <span className="text-xs text-neutral-500">All months</span>
        </header>
        {outstandingInvoices.length === 0 ? (
          <p className="px-4 py-5 text-sm text-neutral-500">Everyone is paid up. 🎉</p>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {outstandingInvoices.map((invoice) => (
              <OutstandingInvoiceRow key={invoice.id} invoice={invoice} />
            ))}
          </ul>
        )}
        {withdrawnWarnings.length > 0 ? (
          <div className="border-t border-black/5 bg-amber-50/60 px-4 py-3 text-sm dark:border-white/10 dark:bg-amber-950/20">
            <p className="font-medium">Left the season but still owe</p>
            <ul className="mt-1 space-y-0.5">
              {withdrawnWarnings.map((w) => (
                <li key={`${w.playerId}-${w.period}`} className="flex justify-between gap-3">
                  <span>{w.name} · {monthLabel(w.period)}</span>
                  <span className="tabular-nums">{formatMinor(w.totalMinor)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className={card}>
        <header className={cardHeader}>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            MultiSport scans to check <Badge tone={pendingScans.length ? "warning" : "neutral"}>{pendingScans.length}</Badge>
          </h2>
        </header>
        {pendingScans.length === 0 ? (
          <p className="px-4 py-5 text-sm text-neutral-500">Nothing to check.</p>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {pendingScans.map((scan) => (
              <ScanRow key={scan.id} scan={scan} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Stat({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-xl bg-neutral-50 p-2.5 dark:bg-neutral-800/50">
      <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={`mt-0.5 text-base font-bold tabular-nums ${warn ? "text-amber-700 dark:text-amber-300" : ""}`}>{value}</p>
    </div>
  );
}

function PublishDrafts({ seasonId, period, drafts }: { seasonId: number; period: string; drafts: Invoice[] }) {
  const [state, action, pending] = useActionState(publishDraftsAction, INITIAL);
  useRefreshOnSuccess(state);
  const today = clubToday();
  const pastDue = drafts.some((d) => d.dueDate < today);
  const total = drafts.reduce((sum, d) => sum + d.totalMinor, 0);

  return (
    <form
      action={action}
      className="mt-5 rounded-2xl border border-sky-500/30 bg-sky-50 p-4 text-sm dark:bg-sky-950/30"
    >
      <input type="hidden" name="seasonId" value={seasonId} />
      <input type="hidden" name="period" value={period} />
      <input
        type="hidden"
        name="preview"
        value={JSON.stringify(drafts.map((i) => ({ id: i.id, credit: i.creditMinor, gross: i.grossMinor, due: i.dueDate })))}
      />
      <p className="font-semibold text-sky-900 dark:text-sky-100">
        {drafts.length} {monthLabel(period)} bill{drafts.length === 1 ? "" : "s"} ready to send · {formatMinor(total)}
      </p>
      <p className="mt-0.5 text-xs text-sky-900/80 dark:text-sky-200/80">
        Players can&apos;t see them yet. Check the list below, then send. Credit is taken off when you do.
      </p>
      {pastDue ? (
        <p className="mt-2 text-xs font-medium text-red-700 dark:text-red-400">
          The due date has passed. Use Prepare bills to pick a new one first.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs">
          <input required type="checkbox" name="reviewed" /> I checked the bills
        </label>
        <Button type="submit" size="sm" disabled={pastDue} pending={pending} pendingLabel="Sending…">
          Send {drafts.length} bill{drafts.length === 1 ? "" : "s"}
        </Button>
      </div>
      <FeedbackMessage ok={state.ok} message={state.message} className="mt-2" />
    </form>
  );
}

function PrepareBills({ seasonId, period, drafts, dueDay }: { seasonId: number; period: string; drafts: Invoice[]; dueDay: number }) {
  const [state, action, pending] = useActionState(generateInvoicesAction, INITIAL);
  useRefreshOnSuccess(state);
  const today = clubToday();
  const suggestion = new Date(`${today}T12:00:00Z`);
  suggestion.setUTCDate(suggestion.getUTCDate() + 7);
  const original = drafts[0]?.dueDate ?? `${period}-${String(dueDay).padStart(2, "0")}`;

  return (
    <form action={action} className="mb-3 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/50">
      <input type="hidden" name="seasonId" value={seasonId} />
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="block">
          <span className="text-xs font-medium text-neutral-500">Month</span>
          <input name="period" type="month" defaultValue={period} className={`${inputCls} mt-1`} />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-neutral-500">Due date</span>
          <input
            required
            type="date"
            name="dueDate"
            min={today}
            defaultValue={original < today ? suggestion.toISOString().slice(0, 10) : original}
            className={`${inputCls} mt-1`}
          />
        </label>
        <Button type="submit" size="md" pending={pending} pendingLabel="Preparing…">
          Prepare drafts
        </Button>
      </div>
      <p className="mt-2 text-xs text-neutral-500">Creates or refreshes drafts. Nothing is sent until you press Send.</p>
      <FeedbackMessage ok={state.ok} message={state.message} className="mt-1" />
    </form>
  );
}

function InvoiceRow({ invoice }: { invoice: Invoice }) {
  const [daysState, daysAction, daysPending] = useActionState(setPlayingDaysAction, INITIAL);
  const [delState, delAction, delPending] = useActionState(deleteInvoiceAction, INITIAL);
  const [hideState, hideAction, hidePending] = useActionState(setInvoiceHiddenAction, INITIAL);
  useRefreshOnSuccess(daysState, delState, hideState);
  const [editing, setEditing] = useState(false);
  const hidden = invoice.hiddenAt != null;
  const status = invoice.isDraft ? (
    <Badge tone="info">Draft</Badge>
  ) : hidden ? (
    <Badge>Hidden</Badge>
  ) : invoice.totalMinor === 0 ? (
    <Badge tone="success">Covered by credit</Badge>
  ) : invoice.paidAt ? (
    <Badge tone="success" dot>Paid</Badge>
  ) : invoice.declaredPaidAt ? (
    <Badge tone="info" dot>Says paid</Badge>
  ) : (
    <Badge tone="warning" dot>Due {fmtDate(invoice.dueDate)}</Badge>
  );
  const payable = !invoice.paidAt && invoice.totalMinor > 0 && !invoice.isDraft && !hidden;
  const before = invoice.isDraft ? invoice.draftBefore : null;
  const feedback = [daysState, hideState, delState].find((s) => s.message);

  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm ${hidden ? "opacity-60" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {invoice.name} {status}
        </p>
        <p className="mt-0.5 text-xs text-neutral-500">
          {invoice.playingDays} Sunday{invoice.playingDays === 1 ? "" : "s"} · {formatMinor(invoice.chargedMinor)}
          {invoice.creditMinor > 0 ? ` − ${formatMinor(invoice.creditMinor)} credit` : ""}
          {invoice.correctionMinor ? ` − ${formatMinor(invoice.correctionMinor)} corrected` : ""}
        </p>
        {before && before.gross_minor !== invoice.grossMinor ? (
          <p className="mt-0.5 text-xs text-sky-700 dark:text-sky-300">
            Changed from {formatMinor(before.gross_minor)} ({before.playing_days} Sundays, due {fmtDate(before.due_date)})
          </p>
        ) : null}
      </div>
      <span className="font-semibold tabular-nums">{formatMinor(invoice.totalMinor)}</span>
      {payable ? (
        <FinanceForm
          kind="receipt"
          label="Received"
          bills={[{ key: `invoice:${invoice.id}`, amount: invoice.totalMinor, currency: "PLN" }]}
          defaultAmount={invoice.totalMinor}
          defaultReference={`${invoice.name} · ${monthLabel(invoice.period)}`}
        />
      ) : null}
      {invoice.isDraft ? (
        <Button size="sm" variant="ghost" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          {editing ? "Close" : "Edit"}
        </Button>
      ) : null}

      {editing ? (
        <div className="flex basis-full flex-wrap items-end gap-2 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/50">
          <form action={daysAction} className="flex items-end gap-2">
            <input type="hidden" name="invoiceId" value={invoice.id} />
            <label>
              <span className="block text-xs font-medium text-neutral-500">Sundays</span>
              <input name="playingDays" type="number" min={0} max={6} defaultValue={invoice.playingDays} className={`${inputCls} mt-1 w-20`} />
            </label>
            <Button type="submit" size="sm" variant="secondary" pending={daysPending} pendingLabel="…">
              Update
            </Button>
          </form>
          <form action={hideAction}>
            <input type="hidden" name="invoiceId" value={invoice.id} />
            <input type="hidden" name="hidden" value={hidden ? "false" : "true"} />
            <Button type="submit" size="sm" variant="secondary" pending={hidePending} pendingLabel="…">
              {hidden ? "Show to player" : "Hide from player"}
            </Button>
          </form>
          <form
            action={delAction}
            onSubmit={(e) => {
              if (!window.confirm(`Delete ${invoice.name}'s draft for ${monthLabel(invoice.period)}?`)) e.preventDefault();
            }}
          >
            <input type="hidden" name="invoiceId" value={invoice.id} />
            <Button type="submit" size="sm" variant="danger" pending={delPending} pendingLabel="…">
              Delete
            </Button>
          </form>
        </div>
      ) : null}
      {feedback ? <FeedbackMessage ok={feedback.ok} message={feedback.message} className="basis-full" /> : null}
    </li>
  );
}

function OutstandingInvoiceRow({ invoice }: { invoice: Invoice }) {
  const [state, formAction, pending] = useActionState(sendInvoiceReminderAction, INITIAL);
  const overdue = invoice.dueDate < clubToday();
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{invoice.name}</p>
        <p className={`text-xs ${overdue && !invoice.declaredPaidAt ? "text-red-600 dark:text-red-400" : "text-neutral-500"}`}>
          {monthLabel(invoice.period)} · {invoice.declaredPaidAt ? "says paid — confirm in To do" : `due ${fmtDate(invoice.dueDate)}`}
        </p>
      </div>
      <span className="font-semibold tabular-nums">{formatMinor(invoice.totalMinor)}</span>
      {invoice.declaredPaidAt ? null : (
        <form action={formAction}>
          <input type="hidden" name="invoiceId" value={invoice.id} />
          <Button type="submit" size="sm" variant="secondary" pending={pending} pendingLabel="Sending…">
            Remind
          </Button>
        </form>
      )}
      <FeedbackMessage ok={state.ok} message={state.message} className="basis-full" />
    </li>
  );
}

function ScanRow({ scan }: { scan: MultisportScan }) {
  const [state, formAction, pending] = useActionState(reviewScanAction, INITIAL);
  useRefreshOnSuccess(state);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{scan.name}</p>
        <p className="text-xs text-neutral-500">
          {matchLabel(scan.playedOn)} · {formatMinor(scan.creditMinor)} off
        </p>
      </div>
      <form action={formAction}>
        <input type="hidden" name="scanId" value={scan.id} />
        <input type="hidden" name="approve" value="true" />
        <Button type="submit" size="sm" variant="primary" pending={pending} pendingLabel="…">
          Approve
        </Button>
      </form>
      <form action={formAction}>
        <input type="hidden" name="scanId" value={scan.id} />
        <input type="hidden" name="approve" value="false" />
        <Button type="submit" size="sm" variant="ghost" pending={pending} pendingLabel="…">
          Reject
        </Button>
      </form>
      <FeedbackMessage ok={state.ok} message={state.ok ? "" : state.message} className="basis-full" />
    </li>
  );
}

export function RatesForm({ seasonId, rates }: { seasonId: number; rates: SeasonRates }) {
  const [state, formAction, pending] = useActionState(saveRatesAction, INITIAL);
  useRefreshOnSuccess(state);
  const pln = (minor: number) => (minor / 100).toFixed(2);

  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-3">
      <input type="hidden" name="seasonId" value={seasonId} />
      <Field name="dayRate" label="Pitch per Sunday (PLN)" defaultValue={pln(rates.dayRateMinor)} />
      <Field name="guestRate" label="Non-core player (PLN)" defaultValue={pln(rates.guestRateMinor)} />
      <Field name="multisportCredit" label="MultiSport credit (PLN)" defaultValue={pln(rates.multisportCreditMinor)} />
      <Field name="extensionCost" label="Extra 30 min (PLN)" defaultValue={pln(rates.extensionCostMinor)} />
      <Field name="extensionMinExtra" label="Extras needed to extend" defaultValue={String(rates.extensionMinExtra)} type="number" />
      <Field name="paymentDueDay" label="Bills due on day" defaultValue={String(rates.paymentDueDay)} type="number" />
      <label className="block sm:col-span-3">
        <span className="text-xs font-medium text-neutral-500">Monthly split</span>
        <select name="splitMode" defaultValue={rates.splitMode} className={`${inputCls} mt-1`}>
          <option value="cap">Fixed price per seat — empty seats come from the fund</option>
          <option value="active">Split between current members — price varies</option>
        </select>
      </label>
      <label className="block sm:col-span-3">
        <span className="text-xs font-medium text-neutral-500">New replacement &amp; scan rules start on</span>
        <input type="date" name="newRulesFrom" defaultValue={rates.newRulesFrom ?? ""} className={`${inputCls} mt-1`} />
        <span className="mt-1 block text-xs text-neutral-500">
          From this date replacements pay the group and the core player gets credit. Leave empty to keep the old rules.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" size="sm" pending={pending} pendingLabel="Saving…">
          Save rates
        </Button>
        <span className="text-xs text-neutral-500">Bills already created keep their price.</span>
      </div>
      <FeedbackMessage ok={state.ok} message={state.message} className="sm:col-span-3" />
    </form>
  );
}

function Field({ name, label, defaultValue, type = "text" }: { name: string; label: string; defaultValue: string; type?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-neutral-500">{label}</span>
      <input name={name} type={type} inputMode="decimal" defaultValue={defaultValue} className={`${inputCls} mt-1 tabular-nums`} />
    </label>
  );
}

export function PaymentDetailsForm({ seasonId, details }: { seasonId: number; details: SeasonPaymentDetails }) {
  const [state, formAction, pending] = useActionState(savePaymentDetailsAction, INITIAL);
  useRefreshOnSuccess(state);

  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="seasonId" value={seasonId} />
      <label className="block">
        <span className="text-xs font-medium text-neutral-500">Recipient name</span>
        <input name="paymentName" defaultValue={details.paymentName} className={`${inputCls} mt-1`} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-neutral-500">Account or phone number</span>
        <input name="paymentAccount" defaultValue={details.paymentAccount} className={`${inputCls} mt-1`} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-neutral-500">Method</span>
        <input name="paymentMethod" defaultValue={details.paymentMethod} placeholder="BLIK, bank transfer…" className={`${inputCls} mt-1`} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-neutral-500">Payment link (optional)</span>
        <input name="payLink" defaultValue={details.payLink} className={`${inputCls} mt-1`} />
      </label>
      <label className="block sm:col-span-2">
        <span className="text-xs font-medium text-neutral-500">Note for players (optional)</span>
        <textarea name="paymentNote" rows={2} defaultValue={details.paymentNote} className={`${inputCls} mt-1`} />
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" pending={pending} pendingLabel="Saving…">
          Save details
        </Button>
        <FeedbackMessage ok={state.ok} message={state.message} className="mt-2" />
      </div>
    </form>
  );
}
