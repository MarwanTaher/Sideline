import "server-only";
import { sqlClient } from "./db";
import { logAppError } from "./error-log";

export async function processPaymentBilling(matchId?: number, acknowledge = false, actor = "scheduled billing"): Promise<number> {
  const jobs = await sqlClient.query(`SELECT match_id FROM payment_billing_jobs
    WHERE ($1::int IS NULL AND status IN ('pending','error')) OR match_id=$1
    ORDER BY updated_at LIMIT 20`,[matchId ?? null]);
  if (matchId != null && !jobs.length) throw new Error("No billing job exists. Close this season matchday before issuing fees.");
  let processed = 0;
  for (const job of jobs) {
    const id = Number(job.match_id);
    try {
      await sqlClient.query("SELECT sideline_process_payment_billing($1,$2,$3)",[id,actor,acknowledge]);
      processed += 1;
    } catch (error) {
      await logAppError(error,"payments.billing-job");
      await sqlClient.query(`UPDATE payment_billing_jobs SET status='error',attempts=attempts+1,last_error=$2,updated_at=now() WHERE match_id=$1`,
        [id,error instanceof Error ? error.message : "Billing failed. Review the match."]);
      if (matchId != null) throw error;
    }
  }
  return processed;
}

export async function captureDuePaymentSnapshots(): Promise<void> {
  await sqlClient.query(`SELECT sideline_capture_payment_match(m.id) FROM matches m JOIN seasons s ON s.id=m.season_id
    WHERE s.subscription_enabled AND m.kickoff_at<=now()+interval '24 hours'
      AND m.kickoff_at>=now()-interval '7 days'
      AND NOT EXISTS(SELECT 1 FROM payment_match_snapshots WHERE match_id=m.id)`);
}
