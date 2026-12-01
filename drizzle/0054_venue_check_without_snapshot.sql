-- Follow-up to 0053. Safe to re-run; apply after 0053.

-- The venue check captures the match's locked snapshot itself when it is
-- missing, and falls back to the season's scan rate, instead of refusing.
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
    THEN RAISE EXCEPTION 'Scans, booking or payments changed. Refresh the page and try again.'; END IF;
  approved:=jsonb_array_length(basis->'scans');
  PERFORM sideline_capture_payment_match(p_match);
  SELECT COALESCE((snap.rules->>'scan')::integer,s.multisport_credit_minor) INTO rate
    FROM matches m JOIN seasons s ON s.id=m.season_id LEFT JOIN payment_match_snapshots snap ON snap.match_id=m.id
    WHERE m.id=p_match;
  IF p_accepted IS NULL OR p_accepted<0 OR p_bill IS NULL OR p_bill<0 OR length(btrim(p_reason))<5
    THEN RAISE EXCEPTION 'Enter the accepted scans (zero or more) and the final bill.'; END IF;
  IF p_resolved AND (paid<>p_bill OR EXISTS(SELECT 1 FROM multisport_scans WHERE match_id=p_match AND status='pending')
    OR EXISTS(SELECT 1 FROM payment_booking_commitments WHERE match_id=p_match AND legacy_paid_minor>0))
    THEN RAISE EXCEPTION 'To mark it settled, first pay the full bill and check every pending scan.'; END IF;
  expected:=CASE WHEN (basis->>'waived')::boolean THEN 0 ELSE GREATEST((basis->>'contract')::integer-p_accepted*COALESCE(rate,0),0) END;
  INSERT INTO payment_facility_reviews(operation_key,match_id,approved_count,accepted_count,vendor_bill_minor,expected_minor,paid_minor,resolved,reason,actor,basis)
    VALUES(p_key,p_match,approved,p_accepted,p_bill,expected,paid,p_resolved,p_reason,p_actor,basis);
END $$;
