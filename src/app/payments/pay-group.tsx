"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { paymentQrPayload } from "@/lib/payment-qr";
import { formatOwed } from "@/lib/dues-summary";
import { CopyButton, CopyField } from "@/components/ui/copy-field";
import { FeedbackMessage } from "@/components/ui/banner";
import { Badge } from "@/components/ui/badge";
import PaymentQr from "@/app/season/payment-qr";
import { declarePaymentsAction, type PayActionState } from "./actions";

const INITIAL: PayActionState = { ok: false, message: "" };

export type PayGroupLine = { key: string; title: string; detail: string; amount: string; overdue?: boolean };

/** One payee: what's owed, how to pay it, and one "I've paid" for all of it — or, once sent, an Undo. */
export function PayGroup({
  title,
  lines,
  items,
  owedByCurrency,
  amountMinor,
  waiting,
  recipient,
  account,
  method,
  note,
  payLink,
  reference,
  directTo,
}: {
  title: string;
  lines: PayGroupLine[];
  items: Array<{ key: string; amount: number; currency: string }>;
  owedByCurrency: Record<string, number>;
  /** PLN amount for the QR code. */
  amountMinor: number;
  waiting: boolean;
  recipient?: string;
  account?: string;
  method?: string;
  note?: string;
  payLink?: string;
  reference: string;
  /** Paid to a teammate directly: there are no group account details. */
  directTo?: string;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(declarePaymentsAction, INITIAL);
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);

  const hasDetails = Boolean(recipient || account);
  const qr = account ? paymentQrPayload(account, recipient ?? "", reference, amountMinor) : null;
  const total = formatOwed(owedByCurrency);

  return (
    <section className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900">
      <header className="flex items-center justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{title}</h3>
          {waiting ? (
            <Badge tone="info" dot className="mt-1">Waiting for confirmation</Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <p className="text-2xl font-extrabold tabular-nums">{total}</p>
          {!waiting && amountMinor > 0 ? <CopyButton value={(amountMinor / 100).toFixed(2)} label="amount" /> : null}
        </div>
      </header>

      {lines.length > 1 || lines[0]?.detail ? (
        <ul className="mt-2 space-y-1 px-4 text-sm">
          {lines.map((l) => (
            <li key={l.key} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">
                {l.title}
                {l.detail ? (
                  <span className={l.overdue ? " text-red-600 dark:text-red-400" : " text-neutral-500"}> · {l.detail}</span>
                ) : null}
              </span>
              {lines.length > 1 ? <span className="shrink-0 tabular-nums text-neutral-500">{l.amount}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!waiting ? (
        directTo ? (
          <p className="mx-4 mt-3 rounded-xl bg-neutral-50 px-3 py-2 text-sm dark:bg-neutral-800/50">
            Pay {directTo} directly, then tap <span className="font-medium">I&apos;ve paid</span>.
          </p>
        ) : hasDetails ? (
          <div className="mx-4 mt-3 rounded-xl bg-neutral-50 px-3 py-1 dark:bg-neutral-800/50">
            <div className="divide-y divide-black/5 dark:divide-white/10">
              {recipient ? <CopyField label="To" value={recipient} /> : null}
              {account ? <CopyField label="Account" value={account} /> : null}
              <CopyField label="Title" value={reference} />
            </div>
            {method || note ? (
              <p className="pb-2 text-xs text-neutral-500">{[method ? `Via ${method}` : "", note].filter(Boolean).join(" · ")}</p>
            ) : null}
            {qr ? (
              <div className="pb-2">
                <PaymentQr key={qr.ok ? qr.payload : qr.reason} result={qr} />
              </div>
            ) : null}
          </div>
        ) : (
          <p className="mx-4 mt-3 rounded-xl border border-dashed border-black/15 p-3 text-sm text-neutral-500 dark:border-white/15">
            Payment details coming soon.
          </p>
        )
      ) : null}

      <form action={action} className="p-4">
        <input type="hidden" name="items" value={JSON.stringify(items)} />
        <input type="hidden" name="note" value={reference} />
        {waiting ? (
          <>
            <input type="hidden" name="undo" value="1" />
            <button
              type="submit"
              disabled={pending}
              className="text-xs text-neutral-500 underline-offset-2 hover:underline disabled:opacity-50"
            >
              {pending ? "Saving…" : "Haven't sent it yet? Undo"}
            </button>
          </>
        ) : (
          <div className="flex gap-2">
            {payLink ? (
              <a
                href={payLink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-1 items-center justify-center rounded-xl border border-black/10 px-4 py-3 text-sm font-semibold transition hover:bg-neutral-50 dark:border-white/15 dark:hover:bg-neutral-800"
              >
                Pay online ↗
              </a>
            ) : null}
            <button
              type="submit"
              disabled={pending}
              className="flex flex-1 items-center justify-center rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60"
            >
              {pending ? "Saving…" : "I've paid"}
            </button>
          </div>
        )}
        {state.message && !state.ok ? <FeedbackMessage ok={false} message={state.message} className="mt-2" /> : null}
      </form>
    </section>
  );
}
