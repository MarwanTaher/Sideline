import Link from "next/link";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { PAYMENT_AUDIT_SQL } from "@/lib/payment-audit-sql";
import { clubToday,formatDueAmount } from "@/lib/dues-summary";
import { FinanceForm } from "./finance-form";
import { CorrectionForm } from "./correction-form";

export type AuditParams = { auditPage?: string; auditSeason?: string; auditPlayer?: string; from?: string; to?: string; kind?: string; reference?: string };
const optionalId = z.preprocess((v) => v==="" || v==null ? undefined : v,z.coerce.number().int().positive().safe().optional());
const optionalDate = z.preprocess((v) => v==="" || v==null ? undefined : v,z.iso.date().optional());
const filters = z.object({
  auditPage: z.preprocess((v) => v==null || v==="" ? 1 : v,z.coerce.number().int().min(1).max(100000)),
  auditSeason: optionalId,auditPlayer: optionalId,from: optionalDate,to: optionalDate,
  kind: z.enum(["","cash_","credit_","correction_","bill_","facility_review","season_checkpoint","bank_checkpoint","direct_acknowledgement","scan_fee_benefit","draft_change"]).optional(),
  reference: z.string().trim().max(100).optional(),
}).refine((v) => !v.from || !v.to || v.from<=v.to,{ message: "From date must not follow the to date." });

export async function PaymentAudit({ params,playerId = null,matchFilter }: { params: AuditParams; playerId?: number | null; matchFilter?: number | null }) {
  const parsed = filters.safeParse(params);
  if (!parsed.success) return <p role="alert" className="mt-4 text-sm text-red-600">Invalid audit filters. Use valid dates and positive page/member/season numbers. <Link className="underline" href={playerId==null ? "/admin/payments?tab=audit" : "/payments"}>Reset filters</Link></p>;
  const f = parsed.data;
  const size = 25;
  const [rows,players,seasons] = await Promise.all([
    sqlClient.query(PAYMENT_AUDIT_SQL,[f.auditSeason ?? null,playerId ?? f.auditPlayer ?? null,
      f.from ?? null,f.to ?? null,f.kind || null,f.reference || null,size+1,(f.auditPage-1)*size,playerId==null]),
    playerId==null ? sqlClient.query("SELECT id,name FROM players ORDER BY name,id") : Promise.resolve([]),
    sqlClient.query("SELECT id,name FROM seasons ORDER BY start_date DESC,id DESC"),
  ]);
  const defaultDue = new Date(`${clubToday()}T12:00:00Z`);
  defaultDue.setUTCDate(defaultDue.getUTCDate()+7);
  const href = (page: number) => {
    const query = new URLSearchParams();
    if (playerId==null) query.set("tab","audit");
    if (matchFilter!=null) query.set("match",String(matchFilter));
    for (const [key,value] of Object.entries(params)) if (value && key!=="auditPage" && (playerId==null || key!=="auditPlayer")) query.set(key,value);
    query.set("auditPage",String(page));
    return `${playerId==null ? "/admin/payments" : "/payments"}?${query}`;
  };
  const input = "rounded border border-black/15 bg-transparent p-2 dark:border-white/15";
  return <section className="mt-6 space-y-3">
    <h2 className="text-sm font-semibold">Financial audit and history</h2>
    <p className="text-xs text-neutral-500">Bills, credit and cash are different facts, not amounts to add together. Dates use Warsaw time. Source keys connect earnings, allocations and corrections. Legacy paid flags are not verified cash receipts.</p>
    <form action={playerId==null ? "/admin/payments" : "/payments"} className="flex flex-wrap items-end gap-2 text-sm">
      {playerId==null ? <input type="hidden" name="tab" value="audit" /> : null}
      {matchFilter!=null ? <input type="hidden" name="match" value={matchFilter} /> : null}
      <label>From <input className={input} name="from" type="date" defaultValue={f.from} /></label>
      <label>To <input className={input} name="to" type="date" defaultValue={f.to} /></label>
      <label>Season <select className={input} name="auditSeason" defaultValue={f.auditSeason ?? ""}>
        <option value="">All seasons</option>{seasons.map((s) => <option key={Number(s.id)} value={Number(s.id)}>{String(s.name)}</option>)}
      </select></label>
      {playerId==null ? <label>Member <select className={input} name="auditPlayer" defaultValue={f.auditPlayer ?? ""}>
        <option value="">All members</option>{players.map((p) => <option key={Number(p.id)} value={Number(p.id)}>{String(p.name)}</option>)}
      </select></label> : null}
      <label>Type <select className={input} name="kind" defaultValue={f.kind ?? ""}>
        <option value="">All facts</option><option value="cash_">Actual cash / corrections</option><option value="credit_">Credit earnings / uses</option>
        <option value="correction_">Reviewed corrections</option><option value="bill_">Bills (current status)</option><option value="facility_review">Facility reviews</option>
        <option value="season_checkpoint">Season checkpoints</option><option value="bank_checkpoint">Bank checkpoints</option>
        <option value="direct_acknowledgement">Legacy direct transfers</option><option value="scan_fee_benefit">Scan fee discounts</option>
        {playerId==null ? <option value="draft_change">Draft changes</option> : null}
      </select></label>
      <label>Exact source key <input className={input} name="reference" defaultValue={f.reference} maxLength={100} /></label>
      <button type="submit" className="rounded border px-3 py-2">Filter</button>
    </form>
    <ul className="divide-y divide-black/10 text-sm dark:divide-white/10">
      {rows.slice(0,size).map((row) => <li key={String(row.record_key)} className="space-y-1 py-3">
        <p>{String(row.event_at)} - {String(row.kind).replaceAll("_"," ")}:
          {" "}<strong>{formatDueAmount({ amountMinor: Number(row.amount_minor),currency: String(row.currency) })}</strong></p>
        <p>{row.player_name ? `${row.player_name} (member ${row.player_id})` : "Group"} - {String(row.season_name ?? "Outside a season / consolidated")}</p>
        <p>{String(row.note)}</p>
        <p className="break-all text-xs text-neutral-500">Source: {String(row.source_key)} - actor: {String(row.actor)} - record: {String(row.record_key)}</p>
        {playerId==null && row.reversible && row.season_id!=null ? <FinanceForm kind="reversal" label="Record linked cash reversal"
          seasonId={Number(row.season_id)} reverses={String(row.source_key)} defaultAmount={-Number(row.amount_minor)} /> : null}
        {playerId==null && row.season_id!=null && ["credit_earned","scan_fee_benefit","cash_receipt","cash_refund","bill_confirmed","bill_open"].includes(String(row.kind))
          ? <CorrectionForm defaultDue={defaultDue.toISOString().slice(0,10)} initialSource={String(row.source_key)}
            initialKind={row.kind==="cash_receipt" ? "receipt" : row.kind==="cash_refund" ? "refund" : String(row.kind).startsWith("bill_") ? "bill" : "credit"} /> : null}
      </li>)}
    </ul>
    {!rows.length ? <p className="text-sm text-neutral-500">No facts on this page match these filters.</p> : null}
    <nav aria-label="Audit pages" className="flex gap-4 text-sm">
      {f.auditPage>1 ? <Link className="underline" href={href(f.auditPage-1)}>Previous</Link> : null}
      <span>Page {f.auditPage}</span>{rows.length>size ? <Link className="underline" href={href(f.auditPage+1)}>Next</Link> : null}
    </nav>
  </section>;
}
