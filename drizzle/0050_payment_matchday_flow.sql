-- Payment-only schema after 0049. Historic classification requires cutover review.
ALTER TABLE multisport_scans ALTER COLUMN player_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE multisport_scans ADD COLUMN IF NOT EXISTS guest_id integer REFERENCES match_guests(id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE multisport_scans ADD COLUMN IF NOT EXISTS corrected_at timestamptz;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS multisport_scans_guest_idx ON multisport_scans(match_id,guest_id) WHERE guest_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE multisport_scans DROP CONSTRAINT IF EXISTS multisport_scan_identity;
--> statement-breakpoint
ALTER TABLE multisport_scans ADD CONSTRAINT multisport_scan_identity CHECK((player_id IS NOT NULL)<>(guest_id IS NOT NULL));
--> statement-breakpoint
ALTER TABLE guest_charges ADD COLUMN IF NOT EXISTS financial_snapshot jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_match_snapshots(
  match_id integer PRIMARY KEY REFERENCES matches(id) ON DELETE RESTRICT,
  season_id integer NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  locked_at timestamptz NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  rules jsonb NOT NULL,
  review_note text NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_participants(
  match_id integer NOT NULL REFERENCES payment_match_snapshots(match_id) ON DELETE RESTRICT,
  identity text NOT NULL,
  player_id integer REFERENCES players(id) ON DELETE RESTRICT,
  guest_id integer REFERENCES match_guests(id) ON DELETE RESTRICT,
  payer_id integer NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK(role IN ('core','extra','replacement')),
  beneficiary_id integer REFERENCES players(id) ON DELETE RESTRICT,
  fee_minor integer NOT NULL CHECK(fee_minor>=0),
  waived_reason text NOT NULL DEFAULT '',
  PRIMARY KEY(match_id,identity)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_billing_jobs(
  match_id integer PRIMARY KEY REFERENCES matches(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','review','error')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_booking_commitments(
  season_id integer NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
  booking_date date NOT NULL,
  match_id integer UNIQUE REFERENCES matches(id) ON DELETE RESTRICT,
  amount_minor integer NOT NULL CHECK(amount_minor>=0),
  discount_minor integer NOT NULL DEFAULT 0,
  legacy_paid_minor integer NOT NULL DEFAULT 0 CHECK(legacy_paid_minor>=0),
  waived boolean NOT NULL DEFAULT false,
  review_note text NOT NULL DEFAULT '',
  PRIMARY KEY(season_id,booking_date)
);
--> statement-breakpoint
INSERT INTO payment_booking_commitments(season_id,booking_date,match_id,amount_minor,legacy_paid_minor,waived,review_note)
SELECT s.id,d.day::date,m.id,COALESCE(o.base_cost_minor,s.day_rate_minor)+
  CASE WHEN m.extended THEN COALESCE(m.extension_cost_minor,s.extension_cost_minor) ELSE 0 END,
  COALESCE(ds.paid_minor,0),COALESCE(o.waive_cost,false),
  CASE WHEN d.day::date<(now() AT TIME ZONE 'Europe/Warsaw')::date AND o.base_cost_minor IS NULL
    THEN 'Historical booking inferred from contract: verify cost at opening reconciliation.' ELSE '' END
FROM seasons s
LEFT JOIN season_match_automation a ON a.season_id=s.id AND (a.enabled OR a.activated_at IS NOT NULL)
CROSS JOIN LATERAL generate_series(s.start_date::date,s.end_date::date,interval '1 day') d(day)
LEFT JOIN season_match_occurrences o ON o.season_id=s.id AND o.local_date=d.day::date
LEFT JOIN LATERAL(SELECT x.* FROM matches x WHERE x.season_id=s.id AND x.played_on=d.day::date::text ORDER BY x.id LIMIT 1) m ON true
LEFT JOIN matchday_settlements ds ON ds.match_id=m.id
WHERE s.subscription_enabled AND (
  o.id IS NOT NULL OR (a.scheduled_dates IS NOT NULL AND a.scheduled_dates ? d.day::date::text)
  OR (a.scheduled_dates IS NULL AND EXTRACT(DOW FROM d.day)=COALESCE(a.weekday,0))
)
ON CONFLICT(season_id,booking_date) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_sync_payment_bookings(p_season integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE contract seasons%ROWTYPE; template season_match_automation%ROWTYPE;
BEGIN
  SELECT * INTO contract FROM seasons WHERE id=p_season FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO template FROM season_match_automation WHERE season_id=p_season AND (enabled OR activated_at IS NOT NULL);
  DELETE FROM payment_booking_commitments b WHERE b.season_id=p_season AND b.match_id IS NULL
    AND b.booking_date>=(now() AT TIME ZONE 'Europe/Warsaw')::date
    AND NOT EXISTS(SELECT 1 FROM season_match_occurrences o WHERE o.season_id=p_season AND o.local_date=b.booking_date)
    AND (NOT contract.subscription_enabled OR b.booking_date<contract.start_date::date
      OR b.booking_date>contract.end_date::date
      OR CASE WHEN template.scheduled_dates IS NOT NULL THEN NOT(template.scheduled_dates ? b.booking_date::text)
        ELSE EXTRACT(DOW FROM b.booking_date)<>COALESCE(template.weekday,0) END);
  INSERT INTO payment_booking_commitments(season_id,booking_date,match_id,amount_minor,waived)
  SELECT s.id,d.day::date,m.id,COALESCE(o.base_cost_minor,s.day_rate_minor)+
    CASE WHEN m.extended THEN COALESCE(m.extension_cost_minor,s.extension_cost_minor) ELSE 0 END,COALESCE(o.waive_cost,false)
  FROM seasons s LEFT JOIN season_match_automation a ON a.season_id=s.id AND (a.enabled OR a.activated_at IS NOT NULL)
  CROSS JOIN LATERAL generate_series(s.start_date::date,s.end_date::date,interval '1 day') d(day)
  LEFT JOIN season_match_occurrences o ON o.season_id=s.id AND o.local_date=d.day::date
  LEFT JOIN LATERAL(SELECT x.* FROM matches x WHERE x.season_id=s.id AND x.played_on=d.day::date::text ORDER BY x.id LIMIT 1) m ON true
  WHERE s.id=p_season AND s.subscription_enabled AND d.day::date>=(now() AT TIME ZONE 'Europe/Warsaw')::date
    AND (o.id IS NOT NULL OR (a.scheduled_dates IS NOT NULL AND a.scheduled_dates ? d.day::date::text)
      OR (a.scheduled_dates IS NULL AND EXTRACT(DOW FROM d.day)=COALESCE(a.weekday,0)))
  ON CONFLICT(season_id,booking_date) DO UPDATE SET
    amount_minor=GREATEST(EXCLUDED.amount_minor-payment_booking_commitments.discount_minor,0),
    waived=EXCLUDED.waived,match_id=COALESCE(payment_booking_commitments.match_id,EXCLUDED.match_id)
    WHERE NOT EXISTS(SELECT 1 FROM payment_match_snapshots WHERE match_id=payment_booking_commitments.match_id)
      AND NOT EXISTS(SELECT 1 FROM payment_cash_events WHERE match_id=payment_booking_commitments.match_id AND kind='facility');
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_sync_payment_booking_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='seasons' THEN PERFORM sideline_sync_payment_bookings(NEW.id);
  ELSIF TG_OP='DELETE' THEN PERFORM sideline_sync_payment_bookings(OLD.season_id);
  ELSE PERFORM sideline_sync_payment_bookings(NEW.season_id); END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_contract_bookings ON seasons;
--> statement-breakpoint
CREATE TRIGGER financial_contract_bookings AFTER INSERT OR UPDATE OF start_date,end_date,day_rate_minor,subscription_enabled ON seasons
  FOR EACH ROW EXECUTE FUNCTION sideline_sync_payment_booking_trigger();
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_occurrence_bookings ON season_match_occurrences;
--> statement-breakpoint
CREATE TRIGGER financial_occurrence_bookings AFTER INSERT OR UPDATE OR DELETE ON season_match_occurrences
  FOR EACH ROW EXECUTE FUNCTION sideline_sync_payment_booking_trigger();
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_template_bookings ON season_match_automation;
--> statement-breakpoint
CREATE TRIGGER financial_template_bookings AFTER INSERT OR UPDATE OR DELETE ON season_match_automation
  FOR EACH ROW EXECUTE FUNCTION sideline_sync_payment_booking_trigger();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_capture_payment_match(p_match integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m matches%ROWTYPE; s seasons%ROWTYPE; lock_at timestamptz;
BEGIN
  SELECT * INTO m FROM matches WHERE id=p_match FOR UPDATE;
  SELECT * INTO s FROM seasons WHERE id=m.season_id AND subscription_enabled;
  IF NOT FOUND THEN RETURN; END IF;
  lock_at:=COALESCE(m.kickoff_at,((m.played_on||' 21:00')::timestamp AT TIME ZONE 'Europe/Warsaw'))-interval '24 hours';
  IF now()<lock_at AND m.matchday_status<>'closed' THEN RETURN; END IF;
  INSERT INTO payment_match_snapshots(match_id,season_id,locked_at,rules,review_note)
    VALUES(m.id,s.id,lock_at,jsonb_build_object('fee',s.guest_rate_minor,'scan',s.multisport_credit_minor,
      'base',s.day_rate_minor,'new_rules',s.new_rules_from IS NOT NULL AND m.played_on>=s.new_rules_from,
      'core_ids',(SELECT COALESCE(jsonb_agg(player_id),'[]'::jsonb) FROM season_subscriptions
        WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at))),
      CASE WHEN lock_at<now()-interval '25 hours' THEN 'Late snapshot: confirm historical membership and attendance before issuing fees.' ELSE '' END)
    ON CONFLICT(match_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO payment_participants(match_id,identity,player_id,payer_id,role,beneficiary_id,fee_minor)
    SELECT m.id,'p:'||ma.player_id,ma.player_id,ma.player_id,
      CASE WHEN core.player_id IS NOT NULL THEN 'core' WHEN so.subscriber_id IS NOT NULL THEN 'replacement' ELSE 'extra' END,
      so.subscriber_id,CASE WHEN core.player_id IS NOT NULL THEN 0 ELSE s.guest_rate_minor END
    FROM match_availability ma
    LEFT JOIN season_subscriptions core ON core.season_id=s.id AND core.player_id=ma.player_id
      AND core.accepted_at<=lock_at AND (core.withdrawn_at IS NULL OR core.withdrawn_at>lock_at)
    LEFT JOIN seat_offers so ON so.match_id=m.id AND so.replacement_player_id=ma.player_id AND so.status='filled'
    WHERE ma.match_id=m.id AND ma.status='in';
  INSERT INTO payment_participants(match_id,identity,guest_id,payer_id,role,beneficiary_id,fee_minor)
    SELECT m.id,'g:'||g.id,g.id,g.host_player_id,
      CASE WHEN NOT COALESCE(s.new_rules_from IS NOT NULL AND m.played_on>=s.new_rules_from,false)
        AND absent.player_id IS NOT NULL THEN 'replacement' ELSE 'extra' END,
      CASE WHEN NOT COALESCE(s.new_rules_from IS NOT NULL AND m.played_on>=s.new_rules_from,false)
        THEN absent.player_id ELSE NULL END,s.guest_rate_minor
    FROM match_guests g LEFT JOIN season_subscriptions core ON core.season_id=s.id AND core.player_id=g.host_player_id
      AND core.accepted_at<=lock_at AND (core.withdrawn_at IS NULL OR core.withdrawn_at>lock_at)
    LEFT JOIN match_availability absent ON absent.match_id=m.id AND absent.player_id=core.player_id AND absent.status='out'
    WHERE g.match_id=m.id AND g.status='approved';
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_review_audit(
  id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  match_id integer NOT NULL REFERENCES matches(id) ON DELETE RESTRICT,
  identity text NOT NULL,
  operation text NOT NULL,
  reason text NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_review_payment_participant(p_match integer,p_identity text,p_kind text,p_reason text,p_actor text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE snap payment_match_snapshots%ROWTYPE; person integer; guest integer; payer integer;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  PERFORM id FROM matches WHERE id=p_match FOR UPDATE;
  SELECT * INTO snap FROM payment_match_snapshots WHERE match_id=p_match;
  IF NOT FOUND OR length(btrim(p_reason))<5 THEN RAISE EXCEPTION 'Capture the commitment snapshot and provide a correction reason.'; END IF;
  IF p_identity LIKE 'p:%' THEN person:=split_part(p_identity,':',2)::integer;
  ELSIF p_identity LIKE 'g:%' THEN guest:=split_part(p_identity,':',2)::integer;
  ELSE RAISE EXCEPTION 'Invalid participant identity.'; END IF;
  IF p_kind='waive' THEN
    IF NOT EXISTS(SELECT 1 FROM payment_participants WHERE match_id=p_match AND identity=p_identity AND role<>'core')
      THEN RAISE EXCEPTION 'Choose a committed non-core participant.'; END IF;
    IF EXISTS(SELECT 1 FROM guest_charges gc JOIN dues d ON d.due_key='charge:'||gc.id WHERE gc.match_id=p_match
      AND ((person IS NOT NULL AND gc.player_id=person) OR (guest IS NOT NULL AND gc.guest_id=guest))
      AND (gc.paid_at IS NOT NULL OR d.status='declared')) THEN RAISE EXCEPTION 'Paid or sent fees cannot be waived. Resolve through a reviewed credit correction.'; END IF;
    PERFORM set_config('sideline.waiving_match_fee',p_match::text,true);
    DELETE FROM guest_charges WHERE match_id=p_match AND
      ((person IS NOT NULL AND player_id=person) OR (guest IS NOT NULL AND guest_id=guest));
    UPDATE payment_participants SET waived_reason=p_reason WHERE match_id=p_match AND identity=p_identity;
    PERFORM set_config('sideline.waiving_match_fee','',true);
  ELSIF p_kind='add' THEN
    IF person IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM match_availability WHERE match_id=p_match AND player_id=person AND status='in')
        THEN RAISE EXCEPTION 'Late player must be explicitly IN for this booking.'; END IF;
      payer:=person;
    ELSE
      SELECT host_player_id INTO payer FROM match_guests WHERE match_id=p_match AND id=guest AND status='approved';
      IF NOT FOUND THEN RAISE EXCEPTION 'Late guest must be approved for this booking.'; END IF;
    END IF;
    INSERT INTO payment_participants(match_id,identity,player_id,guest_id,payer_id,role,fee_minor)
      VALUES(p_match,p_identity,person,guest,payer,
        CASE WHEN person IS NOT NULL AND snap.rules->'core_ids' @>jsonb_build_array(person) THEN 'core' ELSE 'extra' END,
        CASE WHEN person IS NOT NULL AND snap.rules->'core_ids' @>jsonb_build_array(person) THEN 0 ELSE (snap.rules->>'fee')::integer END);
  ELSE RAISE EXCEPTION 'Invalid participant correction.'; END IF;
  INSERT INTO payment_review_audit(match_id,identity,operation,reason,actor) VALUES(p_match,p_identity,p_kind,p_reason,p_actor);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_issued_fee() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.financial_snapshot IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    IF current_setting('sideline.waiving_match_fee',true) IS DISTINCT FROM OLD.match_id::text THEN
      RAISE EXCEPTION 'Committed fees need an explained waiver in matchday financial review.';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.match_id,NEW.player_id,NEW.guest_id,NEW.amount_minor,NEW.kind,NEW.owed_to_player_id,NEW.financial_snapshot)
      IS DISTINCT FROM (OLD.match_id,OLD.player_id,OLD.guest_id,OLD.amount_minor,OLD.kind,OLD.owed_to_player_id,OLD.financial_snapshot) THEN
    RAISE EXCEPTION 'Issued fee identity and pricing are immutable. Use an explained correction.';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS immutable_issued_fee ON guest_charges;
--> statement-breakpoint
CREATE TRIGGER immutable_issued_fee BEFORE UPDATE OR DELETE ON guest_charges FOR EACH ROW EXECUTE FUNCTION sideline_protect_issued_fee();
--> statement-breakpoint
DROP TRIGGER IF EXISTS immutable_match_snapshot ON payment_match_snapshots;
--> statement-breakpoint
CREATE TRIGGER immutable_match_snapshot BEFORE UPDATE OR DELETE ON payment_match_snapshots FOR EACH ROW EXECUTE FUNCTION sideline_finance_immutable();
--> statement-breakpoint
DROP TRIGGER IF EXISTS immutable_payment_review ON payment_review_audit;
--> statement-breakpoint
CREATE TRIGGER immutable_payment_review BEFORE UPDATE OR DELETE ON payment_review_audit FOR EACH ROW EXECUTE FUNCTION sideline_finance_immutable();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_payment_participant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'A financial commitment is retained even after a no-show or waiver.'; END IF;
  IF (to_jsonb(NEW)-'waived_reason') IS DISTINCT FROM (to_jsonb(OLD)-'waived_reason')
    OR (NEW.waived_reason IS DISTINCT FROM OLD.waived_reason
      AND current_setting('sideline.waiving_match_fee',true) IS DISTINCT FROM OLD.match_id::text)
    THEN RAISE EXCEPTION 'Use the explained financial review workflow to change a participant commitment.'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS immutable_payment_participant ON payment_participants;
--> statement-breakpoint
CREATE TRIGGER immutable_payment_participant BEFORE UPDATE OR DELETE ON payment_participants FOR EACH ROW EXECUTE FUNCTION sideline_protect_payment_participant();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_report_guest_payment_scan(p_match integer,p_guest integer,p_actor text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE scan_id integer; rate integer;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  IF NOT EXISTS(SELECT 1 FROM match_guests WHERE id=p_guest AND match_id=p_match AND status='approved')
    THEN RAISE EXCEPTION 'Choose an approved guest for this match.'; END IF;
  SELECT COALESCE((snap.rules->>'scan')::integer,s.multisport_credit_minor) INTO rate
    FROM matches m JOIN seasons s ON s.id=m.season_id LEFT JOIN payment_match_snapshots snap ON snap.match_id=m.id
    WHERE m.id=p_match;
  INSERT INTO multisport_scans(match_id,guest_id,status,credit_minor)
    VALUES(p_match,p_guest,'pending',rate)
    ON CONFLICT(match_id,guest_id) WHERE guest_id IS NOT NULL DO UPDATE SET status='pending'
      WHERE multisport_scans.settled_at IS NULL AND multisport_scans.credit_used_minor=0
    RETURNING id INTO scan_id;
  IF scan_id IS NULL THEN RAISE EXCEPTION 'This guest scan was already consumed.'; END IF;
  RETURN sideline_review_payment_scan(scan_id,true,p_actor);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_capture_before_attendance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN PERFORM sideline_capture_payment_match(OLD.match_id); RETURN OLD; END IF;
  PERFORM sideline_capture_payment_match(NEW.match_id);
  IF TG_TABLE_NAME='match_guests' AND TG_OP='UPDATE'
    AND to_jsonb(NEW)->>'host_player_id' IS DISTINCT FROM to_jsonb(OLD)->>'host_player_id'
    AND EXISTS(SELECT 1 FROM payment_participants WHERE guest_id=(to_jsonb(NEW)->>'id')::integer)
    THEN RAISE EXCEPTION 'A committed guest keeps their original payer.'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_attendance_lock ON match_availability;
--> statement-breakpoint
CREATE TRIGGER financial_attendance_lock BEFORE INSERT OR UPDATE OR DELETE ON match_availability
 FOR EACH ROW EXECUTE FUNCTION sideline_capture_before_attendance();
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_guest_lock ON match_guests;
--> statement-breakpoint
CREATE TRIGGER financial_guest_lock BEFORE INSERT OR UPDATE OR DELETE ON match_guests
 FOR EACH ROW EXECUTE FUNCTION sideline_capture_before_attendance();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_queue_payment_billing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.matchday_status='closed' AND OLD.matchday_status IS DISTINCT FROM 'closed'
    AND EXISTS(SELECT 1 FROM seasons WHERE id=NEW.season_id AND subscription_enabled) THEN
    PERFORM sideline_capture_payment_match(NEW.id);
    INSERT INTO payment_billing_jobs(match_id) VALUES(NEW.id) ON CONFLICT(match_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_close_job ON matches;
--> statement-breakpoint
CREATE TRIGGER financial_close_job AFTER UPDATE OF matchday_status ON matches FOR EACH ROW EXECUTE FUNCTION sideline_queue_payment_billing();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_process_payment_billing(p_match integer,p_actor text,p_acknowledge boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE snap payment_match_snapshots%ROWTYPE; n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  PERFORM id FROM matches WHERE id=p_match FOR UPDATE;
  PERFORM sideline_capture_payment_match(p_match);
  SELECT * INTO snap FROM payment_match_snapshots WHERE match_id=p_match;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF snap.review_note<>'' AND NOT p_acknowledge THEN RAISE EXCEPTION 'Late financial snapshot requires an admin to review and acknowledge its participants.'; END IF;
  IF EXISTS(SELECT 1 FROM match_availability ma WHERE ma.match_id=p_match AND ma.status='in'
    AND NOT EXISTS(SELECT 1 FROM payment_participants pp WHERE pp.match_id=p_match AND pp.player_id=ma.player_id))
    OR EXISTS(SELECT 1 FROM match_guests g WHERE g.match_id=p_match AND g.status='approved'
    AND NOT EXISTS(SELECT 1 FROM payment_participants pp WHERE pp.match_id=p_match AND pp.guest_id=g.id))
  THEN RAISE EXCEPTION 'A participant was added after the commitment snapshot. Add a reviewed charge before issuing billing.'; END IF;
  INSERT INTO guest_charges(match_id,player_id,guest_id,amount_minor,kind,owed_to_player_id,financial_snapshot)
    SELECT p_match,p.player_id,p.guest_id,p.fee_minor,CASE WHEN p.role='replacement' THEN 'replacement' ELSE 'extra' END,
      p.beneficiary_id,jsonb_build_object('participant',to_jsonb(p),'rules',snap.rules,'issued_by',p_actor)
    FROM payment_participants p WHERE p.match_id=p_match AND p.role<>'core' AND p.waived_reason=''
      AND NOT EXISTS(SELECT 1 FROM guest_charges gc WHERE gc.match_id=p_match
        AND ((gc.player_id=p.player_id AND p.player_id IS NOT NULL) OR (gc.guest_id=p.guest_id AND p.guest_id IS NOT NULL)));
  GET DIAGNOSTICS n=ROW_COUNT;
  UPDATE guest_charges gc SET financial_snapshot=jsonb_build_object('participant',to_jsonb(p),'rules',snap.rules,'issued_by',p_actor)
    FROM payment_participants p WHERE p.match_id=p_match AND gc.match_id=p_match AND gc.financial_snapshot IS NULL
      AND ((p.player_id=gc.player_id AND p.player_id IS NOT NULL) OR (p.guest_id=gc.guest_id AND p.guest_id IS NOT NULL));
  UPDATE payment_billing_jobs SET status='review',attempts=attempts+1,last_error=NULL,updated_at=now() WHERE match_id=p_match;
  RETURN n;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_review_payment_scan(p_scan integer,p_approve boolean,p_actor text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE scan multisport_scans%ROWTYPE; charge guest_charges%ROWTYPE; m matches%ROWTYPE;
 s seasons%ROWTYPE; payer integer; benefit integer; is_core boolean; new_rules boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  SELECT * INTO scan FROM multisport_scans WHERE id=p_scan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scan not found.'; END IF;
  IF scan.corrected_at IS NOT NULL OR scan.credit_used_minor>0 OR scan.applied_invoice_id IS NOT NULL OR scan.settled_at IS NOT NULL
    THEN RAISE EXCEPTION 'Consumed scans require a reviewed correction.'; END IF;
  SELECT * INTO m FROM matches WHERE id=scan.match_id;
  SELECT * INTO s FROM seasons WHERE id=m.season_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'A scan requires an explicit subscription booking.'; END IF;
  PERFORM sideline_capture_payment_match(m.id);
  new_rules:=COALESCE((SELECT (rules->>'new_rules')::boolean FROM payment_match_snapshots WHERE match_id=m.id),
    s.new_rules_from IS NOT NULL AND m.played_on>=s.new_rules_from);
  IF EXISTS(SELECT 1 FROM payment_match_snapshots WHERE match_id=m.id) THEN
    SELECT rules->'core_ids' @>jsonb_build_array(scan.player_id) INTO is_core FROM payment_match_snapshots WHERE match_id=m.id;
  ELSE
    SELECT EXISTS(SELECT 1 FROM season_subscriptions WHERE season_id=s.id AND player_id=scan.player_id AND status='active') INTO is_core;
  END IF;
  SELECT COALESCE((rules->>'scan')::integer,scan.credit_minor) INTO benefit FROM payment_match_snapshots WHERE match_id=m.id;
  scan.credit_minor:=COALESCE(benefit,s.multisport_credit_minor);
  UPDATE multisport_scans SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,credit_minor=scan.credit_minor,
    reviewed_at=now(),reviewed_by=p_actor WHERE id=p_scan;
  UPDATE payment_booking_commitments b SET
    amount_minor=GREATEST(b.amount_minor+b.discount_minor-(
      SELECT COALESCE(SUM(credit_minor),0) FROM multisport_scans WHERE match_id=m.id AND status='approved' AND corrected_at IS NULL),0),
    discount_minor=LEAST(b.amount_minor+b.discount_minor,
      (SELECT COALESCE(SUM(credit_minor),0) FROM multisport_scans WHERE match_id=m.id AND status='approved' AND corrected_at IS NULL))
    WHERE b.match_id=m.id;
  IF NOT p_approve OR NOT new_rules OR is_core THEN RETURN m.id; END IF;
  SELECT * INTO charge FROM guest_charges WHERE match_id=m.id
    AND ((scan.player_id IS NOT NULL AND player_id=scan.player_id) OR (scan.guest_id IS NOT NULL AND guest_id=scan.guest_id)) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue this participant''s fee before approving their fee discount.'; END IF;
  payer:=COALESCE(charge.player_id,(SELECT host_player_id FROM match_guests WHERE id=charge.guest_id));
  benefit:=LEAST(scan.credit_minor,charge.amount_minor);
  IF EXISTS(SELECT 1 FROM dues WHERE due_key='charge:'||charge.id AND status='declared')
    THEN RAISE EXCEPTION 'Reject the sent declaration before revising this unpaid fee.'; END IF;
  IF charge.scan_credit_minor<>0 THEN RAISE EXCEPTION 'This fee already has a scan discount.'; END IF;
  UPDATE guest_charges SET scan_credit_minor=benefit WHERE id=charge.id;
  IF charge.paid_at IS NOT NULL OR scan.credit_minor>benefit THEN
    INSERT INTO season_credits(season_id,player_id,source,match_id,credit_minor,source_ref)
      VALUES(s.id,payer,'scan_refund',m.id,CASE WHEN charge.paid_at IS NOT NULL THEN scan.credit_minor ELSE scan.credit_minor-benefit END,'fee-scan:'||scan.id)
      ON CONFLICT(source_ref) WHERE source_ref IS NOT NULL DO NOTHING;
  END IF;
  UPDATE multisport_scans SET settled_at=now(),settled_as='fee',credit_used_minor=credit_minor WHERE id=p_scan;
  IF charge.amount_minor=benefit AND charge.amount_minor>0 AND charge.paid_at IS NULL AND charge.kind='replacement' THEN
    INSERT INTO season_credits(season_id,player_id,source,guest_charge_id,match_id,credit_minor)
      VALUES(s.id,charge.owed_to_player_id,'replacement',charge.id,m.id,charge.amount_minor)
      ON CONFLICT(guest_charge_id) WHERE guest_charge_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN m.id;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_attach_booking_commitment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE extra integer;
BEGIN
  IF TG_OP='UPDATE' AND OLD.extended IS DISTINCT FROM NEW.extended
    AND EXISTS(SELECT 1 FROM payment_cash_events WHERE match_id=NEW.id AND kind='facility')
    THEN RAISE EXCEPTION 'A paid booking extension requires a reviewed correction.'; END IF;
  IF TG_OP='UPDATE' AND (OLD.played_on IS DISTINCT FROM NEW.played_on OR OLD.season_id IS DISTINCT FROM NEW.season_id)
    AND EXISTS(SELECT 1 FROM payment_match_snapshots WHERE match_id=NEW.id)
    THEN RAISE EXCEPTION 'Financially committed matches cannot change date or season.'; END IF;
  extra:=CASE WHEN NEW.extended THEN COALESCE(NEW.extension_cost_minor,0) ELSE 0 END;
  UPDATE payment_booking_commitments b SET match_id=NEW.id,
    amount_minor=CASE WHEN TG_OP='INSERT' THEN b.amount_minor+extra
      ELSE b.amount_minor+extra-CASE WHEN OLD.extended THEN COALESCE(OLD.extension_cost_minor,0) ELSE 0 END END
    WHERE b.season_id=NEW.season_id AND b.booking_date=NEW.played_on::date;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS financial_booking_link ON matches;
--> statement-breakpoint
CREATE TRIGGER financial_booking_link AFTER INSERT OR UPDATE OF played_on,season_id,extended,extension_cost_minor ON matches
 FOR EACH ROW EXECUTE FUNCTION sideline_attach_booking_commitment();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_publish_reviewed_invoice(p_invoice integer,p_days integer,p_rate integer,p_split integer,p_due text,p_actor text,
 p_expected_credit integer DEFAULT NULL,p_expected_gross integer DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE inv season_invoices%ROWTYPE; s seasons%ROWTYPE; days integer; denominator integer;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  SELECT * INTO inv FROM season_invoices WHERE id=p_invoice FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found.'; END IF;
  IF NOT inv.is_draft THEN RETURN inv.credit_minor; END IF;
  IF p_due::date<(now() AT TIME ZONE 'Europe/Warsaw')::date THEN
    RAISE EXCEPTION 'This draft due date has passed. Refresh with a reviewed current or future deadline before publishing.';
  END IF;
  SELECT * INTO s FROM seasons WHERE id=inv.season_id FOR SHARE;
  IF NOT EXISTS(SELECT 1 FROM season_subscriptions WHERE season_id=s.id AND player_id=inv.player_id AND status='active')
    THEN RAISE EXCEPTION 'Membership changed. Refresh drafts before publishing.'; END IF;
  SELECT COUNT(*) INTO days FROM payment_booking_commitments WHERE season_id=s.id AND NOT waived
    AND to_char(booking_date,'YYYY-MM')=inv.period;
  denominator:=CASE WHEN s.split_mode='active' THEN
    (SELECT COUNT(*) FROM season_subscriptions WHERE season_id=s.id AND status='active') ELSE s.subscriber_cap END;
  IF days<>p_days OR s.day_rate_minor<>p_rate OR denominator<>p_split
    THEN RAISE EXCEPTION 'Contract preview changed. Refresh and review before publishing.'; END IF;
  IF inv.playing_days<>p_days OR inv.day_rate_minor<>p_rate OR inv.split_between<>p_split THEN
    RAISE EXCEPTION 'Draft is stale. Prepare / refresh drafts and review the new amounts before publishing.';
  END IF;
  PERFORM ms.id FROM multisport_scans ms JOIN matches m ON m.id=ms.match_id
    WHERE m.season_id=s.id AND ms.player_id=inv.player_id ORDER BY ms.id FOR UPDATE OF ms;
  PERFORM id FROM season_credits WHERE season_id=s.id AND player_id=inv.player_id ORDER BY id FOR UPDATE;
  IF p_expected_credit IS NOT NULL AND p_expected_credit<>LEAST(
    CEIL(inv.gross_minor::numeric/100)*100,
    (SELECT COALESCE(SUM(remaining_minor),0) FROM sideline_available_credits WHERE season_id=s.id AND player_id=inv.player_id
      AND NOT EXISTS(SELECT 1 FROM payment_refund_requests WHERE season_id=s.id AND player_id=inv.player_id AND resolved_at IS NULL))
  ) OR (p_expected_gross IS NOT NULL AND p_expected_gross<>inv.gross_minor) OR p_due<>inv.due_date THEN
    RAISE EXCEPTION 'Bill amount, credits or due date changed. Refresh and review the preview before publishing.';
  END IF;
  RETURN sideline_publish_invoice(p_invoice,p_days,p_rate,p_split,p_due,p_actor);
END $$;
