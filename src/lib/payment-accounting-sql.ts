export const FINANCE_SUMMARY_SQL = `SELECT
    COALESCE((SELECT SUM(amount_minor) FROM payment_cash_events WHERE ($1::int IS NULL OR season_id=$1) AND currency='PLN'),0)::bigint AS cash,
    COALESCE((SELECT SUM(remaining_minor) FROM sideline_available_credits WHERE ($1::int IS NULL OR season_id=$1)),0)::bigint AS credits,
    COALESCE((SELECT SUM(e.amount_minor-COALESCE(r.resolved,0)) FROM payment_cash_events e
      LEFT JOIN LATERAL(SELECT SUM(amount_minor) AS resolved FROM payment_cash_resolutions WHERE receipt_key=e.operation_key) r ON true
      WHERE ($1::int IS NULL OR e.season_id=$1) AND e.kind='receipt' AND e.request->>'unmatched'='true'),0)::bigint AS unmatched,
    EXISTS(SELECT 1 FROM payment_cash_events original WHERE season_id=$1 AND kind='opening'
      AND NOT EXISTS(SELECT 1 FROM payment_cash_events reversal WHERE reversal.reverses=original.operation_key)) AS opening,
    COALESCE((SELECT SUM(GREATEST(GREATEST(COALESCE(review.vendor_bill_minor,0),
        CASE WHEN b.waived OR review.basis=sideline_facility_basis(b.match_id) THEN 0 ELSE b.amount_minor END)
        -b.legacy_paid_minor-COALESCE(p.paid,0),0))
      FROM payment_booking_commitments b LEFT JOIN LATERAL (
        SELECT -SUM(e.amount_minor) AS paid FROM payment_cash_events e
        WHERE e.match_id=b.match_id AND (e.kind='facility' OR (e.kind='reversal' AND e.reverses IN
          (SELECT operation_key FROM payment_cash_events WHERE kind='facility')))
      ) p ON true LEFT JOIN LATERAL (
        SELECT vendor_bill_minor,basis FROM payment_facility_reviews WHERE match_id=b.match_id
        ORDER BY id DESC LIMIT 1
      ) review ON true
      WHERE ($1::int IS NULL OR b.season_id=$1)),0)::bigint AS reserved,
    CASE WHEN $1::int IS NULL THEN
      (SELECT actual_minor-ledger_minor FROM payment_bank_checkpoints ORDER BY id DESC LIMIT 1)
    ELSE (SELECT actual_minor-ledger_minor FROM payment_checkpoints WHERE season_id=$1 ORDER BY id DESC LIMIT 1) END AS difference`;
