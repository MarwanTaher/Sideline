"use client";

import { useActionState, useState } from "react";
import { matchFinanceAction } from "./match-finance-actions";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";
import type { FinanceActionState } from "./finance-actions";

const INITIAL: FinanceActionState = { ok: false, message: "" };
const field =
  "mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-neutral-900";

export type LateCandidate = { identity: string; name: string; suggested: boolean };

/** A one-click match action ("Scanned", "Create fees now"). */
function OneClick({
  fields,
  label,
  variant = "ghost",
}: {
  fields: Record<string, string | number>;
  label: string;
  variant?: ButtonVariant;
}) {
  const [state, action, pending] = useActionState(matchFinanceAction, INITIAL);
  return (
    <form action={action} className="contents">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="sm" variant={variant} pending={pending} pendingLabel="…" disabled={state.ok}>
        {label}
      </Button>
      {state.message && !state.ok ? <FeedbackMessage ok={false} message={state.message} className="basis-full" /> : null}
    </form>
  );
}

/** Records and approves this participant's MultiSport scan. */
export function ScanButton({ matchId, playerId, guestId }: { matchId: number; playerId?: number; guestId?: number }) {
  return (
    <OneClick
      label="Scanned"
      fields={
        guestId
          ? { matchId, kind: "guest-scan", guestId }
          : { matchId, kind: "player-scan", playerId: playerId ?? "" }
      }
    />
  );
}

export function CreateFeesButton({ matchId }: { matchId: number }) {
  return <OneClick label="Create fees now" variant="primary" fields={{ matchId, kind: "issue", reviewed: "on" }} />;
}

export type CoreOption = { id: number; name: string; absent: boolean };

/** Choose which absent core player this non-core player replaced (or none). Saves on change. */
export function ReplacementSelect({
  matchId,
  identity,
  current,
  options,
}: {
  matchId: number;
  identity: string;
  current: number | null;
  options: CoreOption[];
}) {
  const [state, action, pending] = useActionState(matchFinanceAction, INITIAL);
  const absent = options.filter((o) => o.absent);
  const others = options.filter((o) => !o.absent);
  return (
    <form action={action} className="contents">
      <input type="hidden" name="matchId" value={matchId} />
      <input type="hidden" name="kind" value="replace" />
      <input type="hidden" name="identity" value={identity} />
      <select
        name="beneficiary"
        aria-label="Replaces"
        defaultValue={current ?? ""}
        disabled={pending}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-[30px] max-w-[11rem] rounded-lg border border-black/10 bg-white px-2 text-xs dark:border-white/15 dark:bg-neutral-900"
      >
        <option value="">Extra (no one)</option>
        {absent.length ? (
          <optgroup label="Marked OUT">
            {absent.map((o) => (
              <option key={o.id} value={o.id}>Replaces {o.name}</option>
            ))}
          </optgroup>
        ) : null}
        {others.length ? (
          <optgroup label="Other core">
            {others.map((o) => (
              <option key={o.id} value={o.id}>Replaces {o.name}</option>
            ))}
          </optgroup>
        ) : null}
      </select>
      {state.message && !state.ok ? <FeedbackMessage ok={false} message={state.message} className="basis-full" /> : null}
    </form>
  );
}

/** "Waive" or "Add a late player": a button that opens a short inline form. Place it in a `flex-wrap` row. */
export function MatchFinanceForm({
  matchId,
  kind,
  label,
  identity,
  candidates = [],
  variant = "ghost",
}: {
  matchId: number;
  kind: "waive" | "add";
  label: string;
  identity?: string;
  candidates?: LateCandidate[];
  variant?: ButtonVariant;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(matchFinanceAction, INITIAL);
  const suggested = candidates.filter((c) => c.suggested);
  const others = candidates.filter((c) => !c.suggested);

  return (
    <>
      <Button size="sm" variant={open ? "ghost" : variant} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? "Close" : label}
      </Button>
      {open ? (
        <form
          onSubmit={submitKeepingValues(action)}
          className="w-full basis-full space-y-3 rounded-xl border border-black/10 bg-neutral-50 p-3 text-sm dark:border-white/10 dark:bg-neutral-950/50"
        >
          <input type="hidden" name="matchId" value={matchId} />
          <input type="hidden" name="kind" value={kind} />
          {identity ? <input type="hidden" name="identity" value={identity} /> : null}

          {kind === "add" ? (
            <label className="block">
              <span className="text-xs font-medium text-neutral-500">Who played?</span>
              <select required name="identity" defaultValue="" className={field}>
                <option value="" disabled>Choose a player</option>
                {suggested.length ? (
                  <optgroup label="Signed up for this match">
                    {suggested.map((c) => (
                      <option key={c.identity} value={c.identity}>{c.name}</option>
                    ))}
                  </optgroup>
                ) : null}
                <optgroup label="Everyone else">
                  {others.map((c) => (
                    <option key={c.identity} value={c.identity}>{c.name}</option>
                  ))}
                </optgroup>
              </select>
            </label>
          ) : null}
          <label className="block">
            <span className="text-xs font-medium text-neutral-500">Reason (optional)</span>
            <input
              maxLength={300}
              name="reason"
              className={field}
              placeholder={kind === "waive" ? "e.g. injured in warm-up" : "e.g. joined after the lock"}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={state.ok} pending={pending} pendingLabel="Saving…">
              {kind === "waive" ? "Waive fee" : "Add player"}
            </Button>
            <FeedbackMessage ok={state.ok} message={state.ok ? "Done." : state.message} />
          </div>
        </form>
      ) : null}
    </>
  );
}

/** Record what the venue actually charged, and close the matchday once it's paid. */
export function FacilityReviewForm({
  matchId,
  basis,
  paid,
  approved,
  bill,
  accepted,
}: {
  matchId: number;
  basis: unknown;
  paid: number;
  approved: number;
  bill: number;
  accepted: number;
}) {
  const [state, action, pending] = useActionState(matchFinanceAction, INITIAL);
  const [key, setKey] = useState<string | null>(null);

  return (
    <>
      <Button size="sm" variant={key ? "ghost" : "secondary"} onClick={() => setKey(key ? null : crypto.randomUUID())} aria-expanded={key != null}>
        {key ? "Close" : "Check venue bill"}
      </Button>
      {key ? (
        <form
          onSubmit={submitKeepingValues(action)}
          className="w-full basis-full rounded-xl border border-black/10 bg-neutral-50 p-3 text-sm dark:border-white/10 dark:bg-neutral-950/50"
        >
          <input type="hidden" name="kind" value="facility-review" />
          <input type="hidden" name="matchId" value={matchId} />
          <input type="hidden" name="operationKey" value={key} />
          <input type="hidden" name="basis" value={JSON.stringify(basis)} />
          <input type="hidden" name="paid" value={paid} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-medium text-neutral-500">Scans the venue accepted (app has {approved})</span>
              <input required name="accepted" type="number" min={0} defaultValue={accepted} className={field} />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-neutral-500">Venue&apos;s final bill (PLN)</span>
              <input required name="bill" inputMode="decimal" defaultValue={(bill / 100).toFixed(2)} className={`${field} tabular-nums`} />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-neutral-500">Note (optional)</span>
              <input maxLength={300} name="reason" placeholder="Invoice number, or why it differs" className={field} />
            </label>
            <label className="flex items-start gap-2 text-xs sm:col-span-2">
              <input type="checkbox" name="resolved" className="mt-0.5" />
              Mark as settled — the bill is fully paid and every scan is checked.
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={state.ok} pending={pending} pendingLabel="Saving…">
              Save
            </Button>
            <FeedbackMessage ok={state.ok} message={state.ok ? "Saved." : state.message} />
          </div>
        </form>
      ) : null}
    </>
  );
}
