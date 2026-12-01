import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { isAdminView } from "@/lib/view-mode";
import { listMatchDues, listOpenDues, listPaymentMatches } from "@/lib/dues";
import { bucketDues, clubToday, formatOwed, type Due, type DueSource } from "@/lib/dues-summary";
import { getActiveSubscriptionSeason, getSubscriptionSeason } from "@/lib/season-subscriptions";
import { sqlClient } from "@/lib/db";
import { matchLabel } from "@/lib/format";
import { SubNav } from "@/components/ui/sub-nav";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { MatchPaymentsAdmin } from "@/app/matches/[id]/payments/admin-sections";
import { InboxSection } from "./inbox";
import { BillingSection } from "./billing-section";
import { MoneySection } from "./finance-section";
import { SettingsSection } from "./settings-section";
import { PaymentAudit, type AuditParams } from "./audit-section";
import { Pills, SeasonPicker, StatGrid, StatTile } from "./ui";

export const metadata = {
  title: "Payments · Sideline",
};

export const dynamic = "force-dynamic";

const TABS = [
  { key: "inbox", label: "To do" },
  { key: "matches", label: "Matches" },
  { key: "billing", label: "Season bills" },
  { key: "money", label: "Money" },
  { key: "audit", label: "History" },
  { key: "settings", label: "Settings" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const FILTERS: Array<{ key: string; label: string; sources: DueSource[] | null }> = [
  { key: "all", label: "Everything", sources: null },
  { key: "season", label: "Season bills", sources: ["season_invoice", "adjustment"] },
  { key: "charges", label: "Match fees", sources: ["session_fee", "replacement"] },
  { key: "match", label: "Match pot", sources: ["match_share"] },
];

const tabHref = (key: TabKey) => (key === "inbox" ? "/admin/payments" : `/admin/payments?tab=${key}`);

/** The admin's Payments workspace: what needs doing, per match, season bills, money, history and settings. */
export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<AuditParams & { tab?: string; source?: string; match?: string; period?: string; season?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const role = session.user.role;
  if (!(await isAdminView(role === "admin" || role === "super"))) redirect("/payments");

  const canConfigureRules = role === "super";
  const params = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === params.tab) ? (params.tab as TabKey) : "inbox";
  const openDues = await listOpenDues();
  const actionable = openDues.filter((d) => d.status === "declared").length;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
      <SubNav
        className="mt-4"
        ariaLabel="Payments sections"
        activeHref={tabHref(tab)}
        items={TABS.map((t) => ({
          href: tabHref(t.key),
          label:
            t.key === "inbox" && actionable > 0 ? (
              <span className="flex items-center gap-1.5">
                {t.label}
                <Badge tone="info">{actionable}</Badge>
              </span>
            ) : (
              t.label
            ),
        }))}
      />

      {tab === "inbox" ? <Inbox source={params.source} all={openDues} /> : null}
      {tab === "matches" ? <Matches matchParam={params.match} /> : null}
      {tab === "billing" || tab === "money" || tab === "settings" ? (
        <SeasonTab tab={tab} seasonParam={params.season} periodParam={params.period} canConfigureRules={canConfigureRules} />
      ) : null}
      {tab === "audit" ? <PaymentAudit params={params} /> : null}
    </main>
  );
}

async function Inbox({ source, all }: { source?: string; all: Due[] }) {
  const filter = FILTERS.find((f) => f.key === source) ?? FILTERS[0];
  const dues = filter.sources ? all.filter((d) => filter.sources!.includes(d.source)) : all;
  const b = bucketDues(dues, clubToday());
  const overdueKeys = new Set(b.overdue.map((d) => d.key));
  const open = b.toPay.filter((d) => !overdueKeys.has(d.key));

  const [[attention], jobs] = await Promise.all([
    sqlClient.query(`SELECT
      (SELECT COUNT(*)::int FROM season_invoices WHERE is_draft) AS drafts,
      (SELECT COUNT(*)::int FROM multisport_scans WHERE status='pending') AS scans,
      (SELECT COUNT(*)::int FROM payment_cash_events e WHERE e.kind='receipt' AND e.request->>'unmatched'='true'
        AND e.amount_minor>COALESCE((SELECT SUM(amount_minor) FROM payment_cash_resolutions WHERE receipt_key=e.operation_key),0)) AS held`),
    sqlClient.query(`SELECT match_id,status,last_error FROM payment_billing_jobs
      WHERE status IN ('pending','error') ORDER BY updated_at LIMIT 10`),
  ]);
  const chips = [
    Number(attention.drafts) > 0 ? { href: "/admin/payments?tab=billing", text: `${attention.drafts} draft bill${attention.drafts === 1 ? "" : "s"} to publish` } : null,
    Number(attention.scans) > 0 ? { href: "/admin/payments?tab=billing", text: `${attention.scans} MultiSport scan${attention.scans === 1 ? "" : "s"} to check` } : null,
    Number(attention.held) > 0 ? { href: "/admin/payments?tab=money", text: `${attention.held} unmatched transfer${attention.held === 1 ? "" : "s"}` } : null,
  ].filter((c): c is { href: string; text: string } => c != null);

  return (
    <>
      {jobs.length ? (
        <Banner tone="warning" alert={false} className="mt-4">
          <p className="font-medium">Match fees couldn&apos;t be created automatically</p>
          <ul className="mt-1 space-y-0.5">
            {jobs.map((job) => (
              <li key={Number(job.match_id)}>
                <Link className="underline" href={`/admin/payments?tab=matches&match=${job.match_id}`}>
                  Open match
                </Link>{" "}
                — {String(job.last_error || "waiting to retry")}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}

      <StatGrid>
        <StatTile label="To confirm" value={b.waiting.length} tone={b.waiting.length ? "info" : "neutral"} />
        <StatTile label="Overdue" value={b.overdue.length} tone={b.overdue.length ? "bad" : "neutral"} />
        <StatTile label="Not paid yet" value={open.length} tone={open.length ? "warn" : "neutral"} />
        <StatTile label="Outstanding" value={formatOwed(b.owedByCurrency) || "0.00 PLN"} />
      </StatGrid>

      {chips.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {chips.map((c) => (
            <Link
              key={c.text}
              href={c.href}
              className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-200"
            >
              {c.text} →
            </Link>
          ))}
        </div>
      ) : null}

      <Pills
        label="Filter"
        items={FILTERS.map((f) => ({
          href: f.key === "all" ? "/admin/payments" : `/admin/payments?source=${f.key}`,
          label: f.label,
          active: f.key === filter.key,
        }))}
      />

      <InboxSection title="Players say they paid" dues={b.waiting} mode="confirm" empty="Nobody is waiting for you." />
      <InboxSection title="Overdue" dues={b.overdue} mode="overdue" empty="" hideWhenEmpty />
      <InboxSection title="Not paid yet" dues={open} mode="open" empty="Nothing open." />
    </>
  );
}

async function Matches({ matchParam }: { matchParam?: string }) {
  const requested = matchParam && /^\d+$/.test(matchParam) ? Number(matchParam) : null;
  const [matches, requestedDues] = await Promise.all([
    listPaymentMatches(20),
    requested != null ? listMatchDues(requested) : Promise.resolve(null),
  ]);
  const selected = requested ?? matches[0]?.id ?? null;
  if (selected == null) return <p className="mt-6 text-sm text-neutral-500">No matches yet.</p>;
  const b = bucketDues(requestedDues ?? (await listMatchDues(selected)), clubToday());
  const current = matches.find((m) => m.id === selected);

  return (
    <>
      <Pills
        label="Match"
        items={matches.map((m) => ({
          href: `/admin/payments?tab=matches&match=${m.id}`,
          active: m.id === selected,
          label: (
            <span className="flex items-center gap-1.5">
              {matchLabel(m.playedOn)}
              {m.declared > 0 ? <span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-label="payments to confirm" /> : null}
              {m.declared === 0 && m.open > 0 ? <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-label="unpaid fees" /> : null}
            </span>
          ),
        }))}
      />
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {current ? matchLabel(current.playedOn) : `Match ${selected}`}
          <span className="ml-2 text-sm font-normal text-neutral-500">{current?.inSeason ? "Season match" : "Pay-per-match"}</span>
        </h2>
        <Link href={`/matches/${selected}`} className="text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300">
          Open match →
        </Link>
      </div>
      <StatGrid cols={3}>
        <StatTile label="To confirm" value={b.waiting.length} tone={b.waiting.length ? "info" : "neutral"} />
        <StatTile label="Unpaid" value={formatOwed(b.owedByCurrency) || "0.00"} tone={b.toPay.length ? "warn" : "neutral"} />
        <StatTile label="Paid" value={b.history.length} tone="good" />
      </StatGrid>
      <MatchPaymentsAdmin matchId={selected} />
    </>
  );
}

async function SeasonTab({
  tab,
  seasonParam,
  periodParam,
  canConfigureRules,
}: {
  tab: "billing" | "money" | "settings";
  seasonParam?: string;
  periodParam?: string;
  canConfigureRules: boolean;
}) {
  const [season, seasons] = await Promise.all([
    seasonParam && /^[1-9]\d*$/.test(seasonParam) ? getSubscriptionSeason(Number(seasonParam)) : getActiveSubscriptionSeason(),
    sqlClient.query("SELECT id,name FROM seasons WHERE subscription_enabled ORDER BY start_date DESC,id DESC"),
  ]);
  if (!season) {
    return (
      <p className="mt-6 rounded-2xl bg-neutral-50 px-4 py-8 text-center text-sm text-neutral-500 dark:bg-neutral-900">
        Set up a subscription season first (Admin ▸ Seasons).
      </p>
    );
  }
  return (
    <>
      <SeasonPicker tab={tab} current={season.id} seasons={seasons.map((s) => ({ id: Number(s.id), name: String(s.name) }))} />
      {tab === "billing" ? <BillingSection season={season} periodParam={periodParam} /> : null}
      {tab === "money" ? <MoneySection seasonId={season.id} canConfigureRules={canConfigureRules} /> : null}
      {tab === "settings" ? <SettingsSection seasonId={season.id} canConfigureRules={canConfigureRules} /> : null}
    </>
  );
}
