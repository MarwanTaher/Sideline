"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fmtDate } from "@/lib/format";
import { dueTitle, formatDueAmount, type Due } from "@/lib/dues-summary";
import { rejectDeclarationAction, remindDueAction, type InboxActionState } from "./actions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FeedbackMessage } from "@/components/ui/banner";
import { FinancePanel, newOperation, type Operation } from "./finance-form";

const INITIAL: InboxActionState = { ok: false, message: "" };
type Mode = "confirm" | "overdue" | "open";

function canCombine(dues: Due[]): boolean {
  const first = dues[0];
  return (
    dues.length > 1 &&
    dues.every(
      (d) =>
        d.payee === "group" &&
        d.source !== "match_share" &&
        d.payerPlayerId === first.payerPlayerId &&
        d.currency === first.currency &&
        d.seasonId === first.seasonId,
    )
  );
}

export function InboxSection({
  title,
  dues,
  mode,
  empty,
  hideWhenEmpty = false,
}: {
  title: string;
  dues: Due[];
  mode: Mode;
  empty: string;
  hideWhenEmpty?: boolean;
}) {
  const [bulk, setBulk] = useState<Operation | null>(null);
  if (hideWhenEmpty && dues.length === 0) return null;
  const tone = mode === "confirm" ? "info" : mode === "overdue" ? "danger" : "warning";
  const total = dues.reduce((sum, d) => sum + d.amountMinor, 0);

  return (
    <section className="mt-5 overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3 dark:border-white/10">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {title}
          <Badge tone={dues.length ? tone : "neutral"}>{dues.length}</Badge>
        </h2>
        {mode === "confirm" && canCombine(dues) ? (
          <Button size="sm" variant={bulk ? "ghost" : "primary"} onClick={() => setBulk(bulk ? null : newOperation())}>
            {bulk ? "Close" : "All received"}
          </Button>
        ) : null}
      </header>
      {bulk ? (
        <div className="border-b border-black/5 px-4 py-3 dark:border-white/10">
          <FinancePanel
            kind="receipt"
            operation={bulk}
            onCancel={() => setBulk(null)}
            bills={dues.map((d) => ({ key: d.key, amount: d.amountMinor, currency: d.currency }))}
            defaultAmount={total}
            defaultReference={dues[0]?.payerName ?? ""}
          />
        </div>
      ) : null}
      {dues.length === 0 ? (
        <p className="px-4 py-5 text-sm text-neutral-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-black/5 dark:divide-white/10">
          {dues.map((d) => (
            <InboxRow key={d.key} due={d} mode={mode} />
          ))}
        </ul>
      )}
    </section>
  );
}

function InboxRow({ due, mode }: { due: Due; mode: Mode }) {
  const router = useRouter();
  const [operation, setOperation] = useState<Operation | null>(null);
  const [rejectState, rejectAction, rejectPending] = useActionState(rejectDeclarationAction, INITIAL);
  const [remindState, remindAction, remindPending] = useActionState(remindDueAction, INITIAL);
  useEffect(() => {
    if (rejectState.ok) router.refresh();
  }, [rejectState, router]);

  const href =
    due.source === "season_invoice"
      ? `/admin/payments?tab=billing&season=${due.seasonId}${due.period ? `&period=${due.period}` : ""}`
      : due.matchId != null
        ? `/admin/payments?tab=matches&match=${due.matchId}`
        : null;
  const when =
    mode === "confirm" && due.declaredAt
      ? `Sent ${fmtDate(due.declaredAt.slice(0, 10))}`
      : due.dueOn
        ? `${mode === "overdue" ? "Overdue since" : "Due"} ${fmtDate(due.dueOn)}`
        : "";
  const direct = due.payee === "player";
  const rejectable = mode === "confirm" && due.source !== "match_share";
  const feedback = [rejectState, remindState].find((s) => s.message);
  const title = dueTitle(due);

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{due.payerName}</p>
        <p className="truncate text-xs text-neutral-500">
          {href ? (
            <Link href={href} className="hover:underline">{title}</Link>
          ) : (
            title
          )}
          {when ? (
            <span className={mode === "overdue" ? " text-red-600 dark:text-red-400" : ""}> · {when}</span>
          ) : null}
          {direct ? ` · paid to ${due.payeeName ?? "a member"}` : ""}
        </p>
      </div>
      <span className="font-semibold tabular-nums">{formatDueAmount(due)}</span>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant={operation ? "ghost" : mode === "confirm" ? "primary" : "secondary"}
          aria-expanded={operation != null}
          onClick={() => setOperation(operation ? null : newOperation())}
        >
          {operation ? "Close" : "Received"}
        </Button>
        {rejectable && !operation ? (
          <form action={rejectAction}>
            <input type="hidden" name="key" value={due.key} />
            <Button type="submit" size="sm" variant="ghost" pending={rejectPending} pendingLabel="…" title="Money didn't arrive">
              Not received
            </Button>
          </form>
        ) : null}
        {mode === "overdue" && due.source === "season_invoice" && !operation ? (
          <form action={remindAction}>
            <input type="hidden" name="key" value={due.key} />
            <Button type="submit" size="sm" variant="ghost" pending={remindPending} pendingLabel="…">
              Remind
            </Button>
          </form>
        ) : null}
      </div>
      {operation ? (
        <FinancePanel
          kind={direct ? "direct" : "receipt"}
          operation={operation}
          onCancel={() => setOperation(null)}
          bills={[{ key: due.key, amount: due.amountMinor, currency: due.currency }]}
          defaultAmount={due.amountMinor}
          defaultReference={`${due.payerName} · ${title}`.slice(0, 300)}
        />
      ) : null}
      {feedback ? <FeedbackMessage ok={feedback.ok} message={feedback.message} className="basis-full" /> : null}
    </li>
  );
}
