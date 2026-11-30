"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { matchFinanceAction } from "./match-finance-actions";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/banner";
import type { FinanceActionState } from "./finance-actions";

const INITIAL: FinanceActionState = { ok: false,message: "" };
export function MatchFinanceForm({ matchId,kind,identity,guestId }: {
  matchId: number; kind: "issue" | "waive" | "add" | "guest-scan"; identity?: string; guestId?: number;
}) {
  const [state,action,pending] = useActionState(matchFinanceAction,INITIAL);
  const router = useRouter();
  useEffect(() => { if (state.ok) router.refresh(); },[state,router]);
  return <form action={action} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
    <input type="hidden" name="matchId" value={matchId} /><input type="hidden" name="kind" value={kind} />
    {identity ? <input type="hidden" name="identity" value={identity} /> : null}
    {guestId ? <input type="hidden" name="guestId" value={guestId} /> : null}
    {kind === "issue" || kind === "guest-scan" ? <label className="flex items-center gap-2">
      <input required type="checkbox" name="reviewed" />{kind === "issue" ? "I reviewed the committed participants and fee snapshots" : "I verified this guest's actual scan"}
    </label> : <><label>Participant identity <input required name="identity" defaultValue={identity} placeholder="p:123 or g:123"
      className="rounded border border-black/15 bg-transparent p-2 dark:border-white/15" disabled={Boolean(identity)} /></label>
      <label>Reason <input required minLength={5} maxLength={300} name="reason" className="rounded border border-black/15 bg-transparent p-2 dark:border-white/15" /></label></>}
    <Button type="submit" variant="secondary" pending={pending} pendingLabel="Saving...">
      {kind === "issue" ? "Issue / retry fees" : kind === "waive" ? "Waive unpaid fee" : kind === "guest-scan" ? "Approve guest scan" : "Add reviewed late participant"}
    </Button>
    <FeedbackMessage ok={state.ok} message={state.message} />
  </form>;
}
