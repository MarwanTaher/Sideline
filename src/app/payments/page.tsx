import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { auth } from "@/auth";
import { fmtDate, matchLabel } from "@/lib/format";
import { formatMinor } from "@/lib/format-money";
import { listPlayerDues } from "@/lib/dues";
import {
  bucketDues,
  clubToday,
  dueTitle,
  formatDueAmount,
  formatOwed,
  groupDuesByPayee,
  isOverdue,
  type Due,
  type PayeeGroup,
} from "@/lib/dues-summary";
import { getPaymentDetails } from "@/lib/season-billing";
import { combinedTransferReference, monthLabel } from "@/lib/season-payment-summary";
import { getPlayerPaymentForMatch } from "@/lib/payments";
import { listMemberCredits } from "@/lib/payment-accounting";
import { PlayerScanReporter } from "./scan-reporter";
import { PaymentsPlayerMatch } from "@/app/matches/[id]/payments/payments-player";
import { PayGroup, type PayGroupLine } from "./pay-group";

export const metadata = {
  title: "Payments · Sideline",
};

export const dynamic = "force-dynamic";

const HISTORY_LIMIT = 20;

/** The player's one payments page: what to pay, how, and what's already paid. */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ match?: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const playerId = session.user.playerId;
  if (playerId == null) redirect("/");
  const pid = Number(playerId);
  const playerName = session.user.name ?? "";

  const { match } = await searchParams;
  const matchFilter = match && /^\d+$/.test(match) ? Number(match) : null;

  const today = clubToday();
  const [allDues, credits] = await Promise.all([listPlayerDues(pid), listMemberCredits(pid)]);
  const dues = matchFilter == null ? allDues : allDues.filter((d) => d.matchId === matchFilter);
  const b = bucketDues(dues, today);
  const owed = formatOwed(b.owedByCurrency);
  const nextDue = b.toPay.find((d) => d.dueOn)?.dueOn ?? null;
  const creditMinor = credits.reduce((sum, c) => sum + c.remainingMinor, 0);

  const [toPay, waiting] = await Promise.all([
    Promise.all(groupDuesByPayee(b.toPay).map((g) => renderGroup(g, { pid, playerName, waiting: false, today }))),
    Promise.all(groupDuesByPayee(b.waiting).map((g) => renderGroup(g, { pid, playerName, waiting: true, today }))),
  ]);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
      {matchFilter != null ? (
        <p className="mt-1 text-sm text-neutral-500">
          One match only ·{" "}
          <Link href="/payments" className="font-medium text-emerald-700 hover:underline dark:text-emerald-300">
            Show all
          </Link>
        </p>
      ) : null}

      <section
        className={`mt-4 rounded-2xl p-5 ${
          owed
            ? b.overdue.length
              ? "bg-red-50 text-red-950 dark:bg-red-950/30 dark:text-red-100"
              : "bg-amber-50 text-amber-950 dark:bg-amber-950/25 dark:text-amber-100"
            : "bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100"
        }`}
      >
        <p className="text-xs font-semibold uppercase tracking-widest opacity-70">{owed ? "You owe" : "All paid up"}</p>
        <p className="mt-1 text-3xl font-extrabold tabular-nums">{owed || "✓"}</p>
        {owed && nextDue ? (
          <p className="mt-1 text-sm opacity-80">
            {b.overdue.length ? `Overdue since ${fmtDate(b.overdue[0].dueOn)}` : `Next due ${fmtDate(nextDue)}`}
          </p>
        ) : !owed && b.waiting.length ? (
          <p className="mt-1 text-sm opacity-80">Waiting for an admin to confirm {b.waiting.length === 1 ? "your payment" : "your payments"}.</p>
        ) : null}
        {creditMinor > 0 ? (
          <p className="mt-3 inline-flex rounded-full bg-white/70 px-3 py-1 text-xs font-medium text-emerald-800 dark:bg-black/20 dark:text-emerald-200">
            {formatMinor(creditMinor)} credit · comes off your next bill
          </p>
        ) : null}
      </section>

      <PlayerScanReporter playerId={pid} matchId={matchFilter} />

      {toPay.length ? <Section title="To pay">{toPay}</Section> : null}
      {waiting.length ? <Section title="Sent">{waiting}</Section> : null}

      {b.history.length > 0 ? (
        <details className="group mt-6 overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm dark:border-white/10 dark:bg-neutral-900">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold">
            Paid
            <span className="text-xs font-normal text-neutral-500 group-open:hidden">Show {Math.min(b.history.length, HISTORY_LIMIT)}</span>
          </summary>
          <ul className="divide-y divide-black/5 border-t border-black/5 dark:divide-white/10 dark:border-white/10">
            {b.history.slice(0, HISTORY_LIMIT).map((d) => (
              <HistoryRow key={d.key} due={d} />
            ))}
          </ul>
        </details>
      ) : null}
    </main>
  );
}

async function renderGroup(
  g: PayeeGroup,
  ctx: { pid: number; playerName: string; waiting: boolean; today: string },
): Promise<ReactNode> {
  if (g.kind === "match" && g.matchId != null) {
    const view = await getPlayerPaymentForMatch(g.matchId, ctx.pid);
    if (!view) return null;
    return (
      <div key={g.id} className="rounded-2xl border border-black/[0.06] bg-white p-4 shadow-sm dark:border-white/10 dark:bg-neutral-900">
        <h3 className="text-sm font-semibold">{matchLabel(view.playedOn)}</h3>
        <PaymentsPlayerMatch match={view} />
      </div>
    );
  }

  const lines: PayGroupLine[] = g.dues.map((d) => ({
    key: d.key,
    title: dueTitle(d),
    detail: ctx.waiting ? "" : isOverdue(d, ctx.today) ? `overdue since ${fmtDate(d.dueOn)}` : d.dueOn ? `due ${fmtDate(d.dueOn)}` : "",
    overdue: !ctx.waiting && isOverdue(d, ctx.today),
    amount: formatDueAmount(d),
  }));
  const items = g.dues.map((d) => ({ key: d.key, amount: d.amountMinor, currency: d.currency }));
  const pln = g.owedByCurrency.PLN ?? 0;

  if (g.kind === "direct") {
    return (
      <PayGroup
        key={g.id}
        title={`To ${g.payeeName ?? "a teammate"}`}
        lines={lines}
        items={items}
        owedByCurrency={g.owedByCurrency}
        amountMinor={pln}
        waiting={ctx.waiting}
        reference={`Sideline replacement ${ctx.playerName}`}
        directTo={g.payeeName ?? "them"}
      />
    );
  }

  const details = g.dues[0]?.paymentProfile ?? (g.seasonId ? await getPaymentDetails(g.seasonId) : null);
  const periods = g.dues.filter((d) => d.source === "season_invoice" && d.period).map((d) => d.period!);
  const reference =
    periods.length > 0 ? combinedTransferReference(ctx.playerName, periods) : `Sideline fees ${ctx.playerName}`.trim();

  return (
    <PayGroup
      key={g.id}
      title={periods.length ? periods.map(monthLabel).join(" + ") : "Match fees"}
      lines={lines}
      items={items}
      owedByCurrency={g.owedByCurrency}
      amountMinor={pln}
      waiting={ctx.waiting}
      recipient={details?.paymentName}
      account={details?.paymentAccount}
      method={details?.paymentMethod}
      note={details?.paymentNote}
      payLink={details?.payLink}
      reference={reference}
    />
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function HistoryRow({ due }: { due: Due }) {
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
      <div className="min-w-0">
        <p className="truncate font-medium">{dueTitle(due)}</p>
        {due.confirmedAt ? <p className="text-xs text-neutral-500">{fmtDate(due.confirmedAt.slice(0, 10))}</p> : null}
      </div>
      <span className="shrink-0 tabular-nums text-neutral-500">
        {due.amountMinor === 0 ? "Covered by credit" : formatDueAmount(due)}
      </span>
    </li>
  );
}
