import Link from "next/link";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { PAYMENT_AUDIT_SQL } from "@/lib/payment-audit-sql";
import { clubToday, formatDueAmount } from "@/lib/dues-summary";
import { FinanceForm } from "./finance-form";
import { FixButton } from "./correction-form";
import { EmptyRow, Panel } from "./ui";

export type AuditParams = {
  auditPage?: string;
  auditSeason?: string;
  auditPlayer?: string;
  from?: string;
  to?: string;
  kind?: string;
  reference?: string;
};

const TYPES = [
  { value: "", label: "Everything" },
  { value: "cash_", label: "Money in & out" },
  { value: "bill_", label: "Bills" },
  { value: "credit_", label: "Credit" },
  { value: "correction_", label: "Corrections" },
  { value: "scan_fee_benefit", label: "MultiSport discounts" },
  { value: "facility_review", label: "Venue checks" },
  { value: "bank_checkpoint", label: "Bank checks" },
  { value: "draft_change", label: "Draft changes" },
] as const;

const LABELS: Record<string, string> = {
  cash_receipt: "Money received",
  cash_facility: "Paid the venue",
  cash_refund: "Refund sent",
  cash_opening: "Opening cash",
  cash_reversal: "Reversed",
  credit_earned: "Credit earned",
  credit_invoice: "Credit used on a bill",
  credit_refund: "Credit refunded",
  credit_donation: "Credit donated",
  credit_correction: "Credit removed",
  facility_review: "Venue bill checked",
  season_checkpoint: "Season check",
  bank_checkpoint: "Bank check",
  direct_acknowledgement: "Paid to a member",
  scan_fee_benefit: "MultiSport discount",
  bill_open: "Bill issued",
  bill_declared: "Bill · says paid",
  bill_confirmed: "Bill paid",
  draft_change: "Draft changed",
};

const label = (kind: string) =>
  LABELS[kind] ?? (kind.startsWith("correction_") ? "Correction" : kind.replaceAll("_", " "));

const optionalId = z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().int().positive().safe().optional());
const optionalDate = z.preprocess((v) => (v === "" || v == null ? undefined : v), z.iso.date().optional());
const filters = z
  .object({
    auditPage: z.preprocess((v) => (v == null || v === "" ? 1 : v), z.coerce.number().int().min(1).max(100000)),
    auditSeason: optionalId,
    auditPlayer: optionalId,
    from: optionalDate,
    to: optionalDate,
    kind: z
      .enum(["", "cash_", "credit_", "correction_", "bill_", "facility_review", "season_checkpoint", "bank_checkpoint", "direct_acknowledgement", "scan_fee_benefit", "draft_change"])
      .optional(),
    reference: z.string().trim().max(100).optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to);

const FIXABLE: Record<string, "credit" | "receipt" | "refund" | "bill"> = {
  credit_earned: "credit",
  scan_fee_benefit: "credit",
  cash_receipt: "receipt",
  cash_refund: "refund",
  bill_confirmed: "bill",
  bill_open: "bill",
};

/** Admin ▸ Payments ▸ History: every money fact, filterable, with Fix / Undo on the row. */
export async function PaymentAudit({ params }: { params: AuditParams }) {
  const parsed = filters.safeParse(params);
  if (!parsed.success) {
    return (
      <p role="alert" className="mt-6 text-sm text-red-600">
        Those filters don&apos;t work.{" "}
        <Link className="underline" href="/admin/payments?tab=audit">
          Clear filters
        </Link>
      </p>
    );
  }
  const f = parsed.data;
  const size = 25;
  const [rows, players, seasons] = await Promise.all([
    sqlClient.query(PAYMENT_AUDIT_SQL, [
      f.auditSeason ?? null, f.auditPlayer ?? null, f.from ?? null, f.to ?? null,
      f.kind || null, f.reference || null, size + 1, (f.auditPage - 1) * size, true,
    ]),
    sqlClient.query("SELECT id,name FROM players ORDER BY name,id"),
    sqlClient.query("SELECT id,name FROM seasons ORDER BY start_date DESC,id DESC"),
  ]);
  const defaultDue = new Date(`${clubToday()}T12:00:00Z`);
  defaultDue.setUTCDate(defaultDue.getUTCDate() + 7);
  const due = defaultDue.toISOString().slice(0, 10);
  const pageHref = (page: number) => {
    const query = new URLSearchParams({ tab: "audit" });
    for (const key of ["auditSeason", "auditPlayer", "from", "to", "kind", "reference"] as const) {
      const value = params[key];
      if (value) query.set(key, value);
    }
    query.set("auditPage", String(page));
    return `/admin/payments?${query}`;
  };
  const filtered = Boolean(f.auditSeason || f.auditPlayer || f.from || f.to || f.kind || f.reference);
  const field = "mt-1 w-full rounded-lg border border-black/10 bg-white px-2.5 py-2 text-sm dark:border-white/15 dark:bg-neutral-900";

  return (
    <>
      <form action="/admin/payments" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5 sm:items-end">
        <input type="hidden" name="tab" value="audit" />
        {f.reference ? <input type="hidden" name="reference" value={f.reference} /> : null}
        <label className="block text-xs font-medium text-neutral-500">
          Member
          <select className={field} name="auditPlayer" defaultValue={f.auditPlayer ?? ""}>
            <option value="">Everyone</option>
            {players.map((p) => (
              <option key={Number(p.id)} value={Number(p.id)}>{String(p.name)}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-neutral-500">
          Type
          <select className={field} name="kind" defaultValue={f.kind ?? ""}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-neutral-500">
          Season
          <select className={field} name="auditSeason" defaultValue={f.auditSeason ?? ""}>
            <option value="">All</option>
            {seasons.map((s) => (
              <option key={Number(s.id)} value={Number(s.id)}>{String(s.name)}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-neutral-500">
          From
          <input className={field} name="from" type="date" defaultValue={f.from} />
        </label>
        <label className="block text-xs font-medium text-neutral-500">
          To
          <input className={field} name="to" type="date" defaultValue={f.to} />
        </label>
        <div className="col-span-2 flex items-center gap-3 sm:col-span-5">
          <button
            type="submit"
            className="h-[30px] rounded-xl bg-neutral-900 px-3 text-xs font-semibold text-white dark:bg-white dark:text-neutral-900"
          >
            Apply
          </button>
          {filtered ? (
            <Link href="/admin/payments?tab=audit" className="text-xs text-neutral-500 hover:underline">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <Panel flush>
        {rows.length === 0 ? (
          <EmptyRow>Nothing found.</EmptyRow>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {rows.slice(0, size).map((row) => {
              const kind = String(row.kind);
              const amount = Number(row.amount_minor);
              const fix = row.season_id != null ? FIXABLE[kind] : undefined;
              return (
                <li key={String(row.record_key)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{label(kind)}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {String(row.event_at)}
                      {row.player_name ? ` · ${row.player_name}` : ""}
                      {row.note ? ` · ${row.note}` : ""}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatDueAmount({ amountMinor: amount, currency: String(row.currency) })}
                  </span>
                  {row.reversible && row.season_id != null ? (
                    <FinanceForm
                      kind="reversal"
                      label="Undo"
                      variant="ghost"
                      seasonId={Number(row.season_id)}
                      reverses={String(row.source_key)}
                      defaultAmount={-amount}
                      defaultReference="Entered by mistake"
                    />
                  ) : null}
                  {fix ? <FixButton defaultDue={due} initialKind={fix} initialSource={String(row.source_key)} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {f.auditPage > 1 || rows.length > size ? (
        <nav aria-label="Pages" className="mt-3 flex items-center justify-between text-sm">
          {f.auditPage > 1 ? (
            <Link className="font-medium text-emerald-700 hover:underline dark:text-emerald-300" href={pageHref(f.auditPage - 1)}>
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs text-neutral-500">Page {f.auditPage}</span>
          {rows.length > size ? (
            <Link className="font-medium text-emerald-700 hover:underline dark:text-emerald-300" href={pageHref(f.auditPage + 1)}>
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </>
  );
}
