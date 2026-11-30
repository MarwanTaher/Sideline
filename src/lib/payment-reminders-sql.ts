export const PAYMENT_REMINDER_CANDIDATES_SQL = `
  SELECT d.due_key,d.payer_player_id,d.due_on,d.amount_minor,d.currency
  FROM dues d LEFT JOIN payment_due_reminders r ON r.due_key=d.due_key
  WHERE d.status='open' AND d.amount_minor>0 AND d.due_on<>''
    AND (d.due_on<=$1 OR d.due_on=$2)
    AND (r.sent_at IS NULL OR (r.stage='soon' AND d.due_on<=$1)
      OR r.sent_at<=now()-make_interval(days=>$3))
  ORDER BY d.due_on,d.due_key LIMIT 500`;

export const CLAIM_PAYMENT_REMINDER_SQL = `
  INSERT INTO payment_due_reminders(due_key,stage,leased_at,attempts)
  VALUES($1,$2,now(),1)
  ON CONFLICT(due_key) DO UPDATE SET stage=EXCLUDED.stage,leased_at=now(),
    sent_at=NULL,attempts=payment_due_reminders.attempts+1,last_error=NULL
  WHERE (payment_due_reminders.leased_at IS NULL OR payment_due_reminders.leased_at<now()-interval '5 minutes')
    AND (payment_due_reminders.sent_at IS NULL
      OR (payment_due_reminders.stage='soon' AND EXCLUDED.stage='due')
      OR payment_due_reminders.sent_at<=now()-make_interval(days=>$3))
  RETURNING due_key`;
