-- Follow-up to 0050/0051. Safe to re-run; apply after 0052.

-- Admins can record a registered player's scan for them (same as guests).
CREATE OR REPLACE FUNCTION sideline_report_player_payment_scan(p_match integer,p_player integer,p_actor text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE scan_id integer; rate integer;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  IF NOT EXISTS(SELECT 1 FROM players WHERE id=p_player) THEN RAISE EXCEPTION 'Player not found.'; END IF;
  SELECT COALESCE((snap.rules->>'scan')::integer,s.multisport_credit_minor) INTO rate
    FROM matches m JOIN seasons s ON s.id=m.season_id LEFT JOIN payment_match_snapshots snap ON snap.match_id=m.id
    WHERE m.id=p_match;
  IF rate IS NULL THEN RAISE EXCEPTION 'Scans are only recorded for season matches.'; END IF;
  INSERT INTO multisport_scans(match_id,player_id,status,credit_minor)
    VALUES(p_match,p_player,'pending',rate)
    ON CONFLICT(match_id,player_id) DO UPDATE SET status='pending',credit_minor=EXCLUDED.credit_minor
      WHERE multisport_scans.status<>'approved' AND multisport_scans.settled_at IS NULL
        AND multisport_scans.credit_used_minor=0 AND multisport_scans.applied_invoice_id IS NULL
        AND multisport_scans.corrected_at IS NULL
    RETURNING id INTO scan_id;
  IF scan_id IS NULL THEN RAISE EXCEPTION 'This player''s scan is already approved.'; END IF;
  RETURN sideline_review_payment_scan(scan_id,true,p_actor);
END $$;
--> statement-breakpoint
-- The venue's accepted scan count is whatever the admin enters; it is no
-- longer capped by the scans reported in the app.
CREATE OR REPLACE FUNCTION sideline_review_facility(p_key text,p_match integer,p_accepted integer,p_bill integer,
 p_resolved boolean,p_reason text,p_basis jsonb,p_paid integer,p_actor text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE basis jsonb; paid integer; approved integer; rate integer; expected integer; prior payment_facility_reviews%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  SELECT * INTO prior FROM payment_facility_reviews WHERE operation_key=p_key;
  IF FOUND THEN
    IF prior.match_id<>p_match OR prior.accepted_count<>p_accepted OR prior.vendor_bill_minor<>p_bill
      OR prior.resolved<>p_resolved OR prior.reason<>p_reason OR prior.basis IS DISTINCT FROM p_basis OR prior.paid_minor<>p_paid
      THEN RAISE EXCEPTION 'Review key already belongs to a different facility decision.'; END IF;
    RETURN;
  END IF;
  basis:=sideline_facility_basis(p_match);
  SELECT COALESCE(-SUM(amount_minor),0)::integer INTO paid FROM payment_cash_events
    WHERE match_id=p_match AND (kind='facility' OR (kind='reversal' AND reverses IN(SELECT operation_key FROM payment_cash_events WHERE kind='facility')));
  IF basis IS NULL OR basis IS DISTINCT FROM p_basis OR paid IS DISTINCT FROM p_paid
    THEN RAISE EXCEPTION 'Scans, booking or actual payments changed. Refresh the facility review.'; END IF;
  approved:=jsonb_array_length(basis->'scans');
  SELECT (rules->>'scan')::integer INTO rate FROM payment_match_snapshots WHERE match_id=p_match;
  IF rate IS NULL THEN RAISE EXCEPTION 'Capture and review the locked match before reconciling its facility bill.'; END IF;
  IF p_accepted IS NULL OR p_accepted<0 OR p_bill IS NULL OR p_bill<0 OR length(btrim(p_reason))<5
    THEN RAISE EXCEPTION 'Enter the accepted scans (zero or more), the final bill and a short note.'; END IF;
  IF p_resolved AND (paid<>p_bill OR EXISTS(SELECT 1 FROM multisport_scans WHERE match_id=p_match AND status='pending')
    OR EXISTS(SELECT 1 FROM payment_booking_commitments WHERE match_id=p_match AND legacy_paid_minor>0))
    THEN RAISE EXCEPTION 'Resolve pending scans and reconcile the actual full vendor payment before closing the variance.'; END IF;
  expected:=CASE WHEN (basis->>'waived')::boolean THEN 0 ELSE GREATEST((basis->>'contract')::integer-p_accepted*rate,0) END;
  INSERT INTO payment_facility_reviews(operation_key,match_id,approved_count,accepted_count,vendor_bill_minor,expected_minor,paid_minor,resolved,reason,actor,basis)
    VALUES(p_key,p_match,approved,p_accepted,p_bill,expected,paid,p_resolved,p_reason,p_actor,basis);
END $$;
