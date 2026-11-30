"use client";

import { useActionState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fmtDate } from "@/lib/format";
import {
  dueTitle,
  duePayeeLabel,
  formatDueAmount,
  type Due,
} from "@/lib/dues-summary";
import {
  rejectDeclarationAction,
  remindDueAction,
  type InboxActionState,
} from "./actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";
import { FinanceForm } from "./finance-form";

const INITIAL: InboxActionState = { ok: false, message: "" };

function useRefresh(state: InboxActionState) {
  const router = useRouter();
  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);
}

export function InboxSection({
  title,
  dues,
  bulkLabel,
  mode,
  empty,
}: {
  title: string;
  dues: Due[];
  /** Shows a bulk button that marks every listed due paid. */
  bulkLabel?: string;
  mode: "confirm" | "overdue" | "open";
  empty: string;
}) {
  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {title} ({dues.length})
        </h2>
        {bulkLabel && dues.length > 1 && dues.every((d) => d.payee === "group" && d.payerPlayerId === dues[0].payerPlayerId
          && d.currency === dues[0].currency && d.seasonId === dues[0].seasonId && d.source !== "match_share") ? (
          <FinanceForm kind="receipt" label="Record combined receipt" bills={dues.map((d) => ({ key: d.key,amount: d.amountMinor,currency: d.currency }))}
            defaultAmount={dues.reduce((sum,d) => sum+d.amountMinor,0)} />
        ) : null}
      </div>
      <div className="mt-2 rounded-2xl border border-black/[0.06] bg-white px-4 shadow-sm dark:border-white/10 dark:bg-neutral-900">
        {dues.length === 0 ? (
          <p className="py-4 text-sm text-neutral-500">{empty}</p>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {dues.map((d) => (
              <InboxRow key={d.key} due={d} mode={mode} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function InboxRow({ due, mode }: { due: Due; mode: "confirm" | "overdue" | "open" }) {
  const [rejectState, rejectAction, rejectPending] = useActionState(rejectDeclarationAction, INITIAL);
  const [remindState, remindAction, remindPending] = useActionState(remindDueAction, INITIAL);
  useRefresh(rejectState);

  const href =
    due.source === "season_invoice"
      ? `/admin/payments?tab=billing&season=${due.seasonId}` + (due.period ? `&period=${due.period}` : "")
      : due.matchId != null
        ? `/admin/payments?tab=matches&match=${due.matchId}`
        : null;
  const when =
    mode === "confirm" && due.declaredAt
      ? `sent ${fmtDate(due.declaredAt.slice(0, 10))}`
      : `${mode === "overdue" ? "overdue since" : "due"} ${fmtDate(due.dueOn)}`;
  const isInvoice = due.source === "season_invoice";

  const buttons: ReactNode[] = [];
  if (mode === "confirm" && (isInvoice || due.source === "session_fee" || due.source === "replacement" || due.source === "adjustment")) {
    buttons.push(
      <form key="reject" action={rejectAction}>
        <input type="hidden" name="key" value={due.key} />
        <Button type="submit" size="sm" variant="ghost" pending={rejectPending} pendingLabel="…">
          Reject
        </Button>
      </form>,
    );
  }
  if (mode === "overdue" && isInvoice) {
    buttons.push(
      <form key="remind" action={remindAction}>
        <input type="hidden" name="key" value={due.key} />
        <Button type="submit" size="sm" variant="secondary" pending={remindPending} pendingLabel="…">
          Remind
        </Button>
      </form>,
    );
  }

  const feedback = [rejectState, remindState].find((s) => s.message);

  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {due.payerName}
            <span className="ml-2 font-normal text-neutral-500">
              {href ? (
                <Link href={href} className="underline-offset-2 hover:underline">
                  {dueTitle(due)}
                </Link>
              ) : (
                dueTitle(due)
              )}
            </span>
          </p>
          <p className={`text-xs ${mode === "overdue" ? "text-red-600 dark:text-red-400" : "text-neutral-500"}`}>
            {duePayeeLabel(due)} · {when}
          </p>
        </div>
        <FinanceForm kind={due.payee === "player" ? "direct" : "receipt"} label={due.payee === "player" ? "Acknowledge direct transfer" : "Record actual receipt"}
          bills={[{ key: due.key,amount: due.amountMinor,currency: due.currency }]} defaultAmount={due.amountMinor} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tabular-nums">{formatDueAmount(due)}</span>
          {buttons}
        </div>
      </div>
      {feedback ? <FeedbackMessage ok={feedback.ok} message={feedback.message} className="mt-1" /> : null}
    </li>
  );
}
