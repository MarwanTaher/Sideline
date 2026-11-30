export const PAYMENT_AUDIT_SQL = `SELECT a.*,p.name AS player_name,s.name AS season_name,
  to_char(a.occurred_at AT TIME ZONE 'Europe/Warsaw','YYYY-MM-DD HH24:MI') AS event_at
  FROM sideline_payment_audit a LEFT JOIN players p ON p.id=a.player_id LEFT JOIN seasons s ON s.id=a.season_id
  WHERE ($1::int IS NULL OR a.season_id=$1) AND ($2::int IS NULL OR a.player_id=$2)
    AND ($3::date IS NULL OR (a.occurred_at AT TIME ZONE 'Europe/Warsaw')::date >= $3::date)
    AND ($4::date IS NULL OR (a.occurred_at AT TIME ZONE 'Europe/Warsaw')::date <= $4::date)
    AND ($5::text IS NULL OR a.kind LIKE $5||'%') AND ($6::text IS NULL OR a.source_key=$6)
    AND ($9::boolean OR a.kind<>'draft_change')
  ORDER BY a.occurred_at DESC NULLS LAST,a.record_key DESC LIMIT $7 OFFSET $8`;
