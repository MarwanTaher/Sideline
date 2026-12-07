-- Follow-up to 0050. Safe to re-run; apply after 0054.
--
-- New-rules matches pair replacements automatically at the 24-hour lock:
-- places beyond the standard extras (capacity minus core seats) go to core
-- players who marked OUT. The first core player to mark OUT is paired with
-- the first non-core player to join. Old-rules matches keep seat-swap pairing.
-- Admins can change the pairing until that player's fee is paid or sent.

CREATE OR REPLACE FUNCTION sideline_capture_payment_match(p_match integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m matches%ROWTYPE; s seasons%ROWTYPE; lock_at timestamptz; new_rules boolean; slots integer;
BEGIN
  SELECT * INTO m FROM matches WHERE id=p_match FOR UPDATE;
  SELECT * INTO s FROM seasons WHERE id=m.season_id AND subscription_enabled;
  IF NOT FOUND THEN RETURN; END IF;
  lock_at:=COALESCE(m.kickoff_at,((m.played_on||' 21:00')::timestamp AT TIME ZONE 'Europe/Warsaw'))-interval '24 hours';
  IF now()<lock_at AND m.matchday_status<>'closed' THEN RETURN; END IF;
  new_rules:=s.new_rules_from IS NOT NULL AND m.played_on>=s.new_rules_from;
  INSERT INTO payment_match_snapshots(match_id,season_id,locked_at,rules,review_note)
    VALUES(m.id,s.id,lock_at,jsonb_build_object('fee',s.guest_rate_minor,'scan',s.multisport_credit_minor,
      'base',s.day_rate_minor,'new_rules',new_rules,
      'core_ids',(SELECT COALESCE(jsonb_agg(player_id),'[]'::jsonb) FROM season_subscriptions
        WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at))),
      CASE WHEN lock_at<now()-interval '25 hours' THEN 'Late snapshot: confirm historical membership and attendance before issuing fees.' ELSE '' END)
    ON CONFLICT(match_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;

  slots:=CASE WHEN NOT new_rules THEN 0 ELSE GREATEST(0,LEAST(
    (SELECT count(*) FROM match_availability ma JOIN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at)) c ON c.player_id=ma.player_id
      WHERE ma.match_id=m.id AND ma.status='out'),
    (SELECT count(*) FROM match_availability ma WHERE ma.match_id=m.id AND ma.status='in'
      AND ma.player_id NOT IN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at)))
    + (SELECT count(*) FROM match_guests g WHERE g.match_id=m.id AND g.status='approved')
    - GREATEST(COALESCE(m.max_players,18)-COALESCE(s.subscriber_cap,14),0)))::integer END;

  INSERT INTO payment_participants(match_id,identity,player_id,payer_id,role,beneficiary_id,fee_minor)
    WITH absent AS (
      SELECT ma.player_id,row_number() OVER(ORDER BY ma.updated_at NULLS LAST,ma.player_id) AS rn
      FROM match_availability ma JOIN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at)) c ON c.player_id=ma.player_id
      WHERE ma.match_id=m.id AND ma.status='out'
    ), joined AS (
      SELECT ma.player_id,row_number() OVER(ORDER BY ma.updated_at NULLS LAST,ma.player_id) AS rn
      FROM match_availability ma WHERE ma.match_id=m.id AND ma.status='in'
        AND ma.player_id NOT IN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at))
    )
    SELECT m.id,'p:'||ma.player_id,ma.player_id,ma.player_id,
      CASE WHEN core.player_id IS NOT NULL THEN 'core'
        WHEN new_rules AND a.player_id IS NOT NULL THEN 'replacement'
        WHEN NOT new_rules AND so.subscriber_id IS NOT NULL THEN 'replacement' ELSE 'extra' END,
      CASE WHEN core.player_id IS NOT NULL THEN NULL WHEN new_rules THEN a.player_id ELSE so.subscriber_id END,
      CASE WHEN core.player_id IS NOT NULL THEN 0 ELSE s.guest_rate_minor END
    FROM match_availability ma
    LEFT JOIN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at)) core ON core.player_id=ma.player_id
    LEFT JOIN joined j ON j.player_id=ma.player_id
    LEFT JOIN absent a ON a.rn=j.rn AND j.rn<=slots
    LEFT JOIN seat_offers so ON so.match_id=m.id AND so.replacement_player_id=ma.player_id AND so.status='filled'
    WHERE ma.match_id=m.id AND ma.status='in';

  INSERT INTO payment_participants(match_id,identity,guest_id,payer_id,role,beneficiary_id,fee_minor)
    SELECT m.id,'g:'||g.id,g.id,g.host_player_id,
      CASE WHEN NOT new_rules AND absent.player_id IS NOT NULL THEN 'replacement' ELSE 'extra' END,
      CASE WHEN NOT new_rules THEN absent.player_id ELSE NULL END,s.guest_rate_minor
    FROM match_guests g LEFT JOIN (SELECT player_id FROM season_subscriptions WHERE season_id=s.id AND accepted_at<=lock_at AND (withdrawn_at IS NULL OR withdrawn_at>lock_at)) core ON core.player_id=g.host_player_id
    LEFT JOIN match_availability absent ON absent.match_id=m.id AND absent.player_id=core.player_id AND absent.status='out'
    WHERE g.match_id=m.id AND g.status='approved';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_payment_participant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'A financial commitment is retained even after a no-show or waiver.'; END IF;
  IF current_setting('sideline.reassigning_replacement',true)=OLD.match_id::text
    AND (to_jsonb(NEW)-'role'-'beneficiary_id') IS NOT DISTINCT FROM (to_jsonb(OLD)-'role'-'beneficiary_id') THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW)-'waived_reason') IS DISTINCT FROM (to_jsonb(OLD)-'waived_reason')
    OR (NEW.waived_reason IS DISTINCT FROM OLD.waived_reason
      AND current_setting('sideline.waiving_match_fee',true) IS DISTINCT FROM OLD.match_id::text)
    THEN RAISE EXCEPTION 'Use the explained financial review workflow to change a participant commitment.'; END IF;
  RETURN NEW;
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
  IF current_setting('sideline.reassigning_replacement',true)=OLD.match_id::text AND OLD.paid_at IS NULL
    AND (NEW.match_id,NEW.player_id,NEW.guest_id,NEW.amount_minor)
      IS NOT DISTINCT FROM (OLD.match_id,OLD.player_id,OLD.guest_id,OLD.amount_minor) THEN
    RETURN NEW;
  END IF;
  IF (NEW.match_id,NEW.player_id,NEW.guest_id,NEW.amount_minor,NEW.kind,NEW.owed_to_player_id,NEW.financial_snapshot)
      IS DISTINCT FROM (OLD.match_id,OLD.player_id,OLD.guest_id,OLD.amount_minor,OLD.kind,OLD.owed_to_player_id,OLD.financial_snapshot) THEN
    RAISE EXCEPTION 'Issued fee identity and pricing are immutable. Use an explained correction.';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- p_beneficiary NULL = plain extra (fee goes to the group, no credit).
CREATE OR REPLACE FUNCTION sideline_set_replacement(p_match integer,p_identity text,p_beneficiary integer,p_actor text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE snap payment_match_snapshots%ROWTYPE; part payment_participants%ROWTYPE; fee guest_charges%ROWTYPE; taken text;
BEGIN
  PERFORM pg_advisory_xact_lock(73549,0);
  PERFORM id FROM matches WHERE id=p_match FOR UPDATE;
  SELECT * INTO snap FROM payment_match_snapshots WHERE match_id=p_match;
  IF NOT FOUND THEN RAISE EXCEPTION 'Replacements can be set once sign-ups lock.'; END IF;
  SELECT * INTO part FROM payment_participants WHERE match_id=p_match AND identity=p_identity;
  IF NOT FOUND OR part.role='core' THEN RAISE EXCEPTION 'Choose a non-core player of this match.'; END IF;
  IF part.beneficiary_id IS NOT DISTINCT FROM p_beneficiary THEN RETURN; END IF;
  IF p_beneficiary IS NOT NULL THEN
    IF NOT (snap.rules->'core_ids') @> jsonb_build_array(p_beneficiary) THEN
      RAISE EXCEPTION 'Choose a core player of this season.'; END IF;
    IF EXISTS(SELECT 1 FROM payment_participants WHERE match_id=p_match AND player_id=p_beneficiary) THEN
      RAISE EXCEPTION 'That core player played this match.'; END IF;
    SELECT COALESCE(p.name,g.name) INTO taken FROM payment_participants x
      LEFT JOIN players p ON p.id=x.player_id LEFT JOIN match_guests g ON g.id=x.guest_id
      WHERE x.match_id=p_match AND x.beneficiary_id=p_beneficiary AND x.identity<>p_identity LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION '% already replaces that player. Change theirs first.', taken; END IF;
  END IF;
  SELECT * INTO fee FROM guest_charges WHERE match_id=p_match
    AND ((part.player_id IS NOT NULL AND player_id=part.player_id) OR (part.guest_id IS NOT NULL AND guest_id=part.guest_id)) FOR UPDATE;
  IF FOUND AND (fee.paid_at IS NOT NULL
    OR EXISTS(SELECT 1 FROM dues WHERE due_key='charge:'||fee.id AND status<>'open')
    OR EXISTS(SELECT 1 FROM season_credits WHERE guest_charge_id=fee.id)) THEN
    RAISE EXCEPTION 'This fee is already paid or marked sent. Change it before it is paid.'; END IF;
  PERFORM set_config('sideline.reassigning_replacement',p_match::text,true);
  UPDATE payment_participants SET role=CASE WHEN p_beneficiary IS NULL THEN 'extra' ELSE 'replacement' END,
    beneficiary_id=p_beneficiary WHERE match_id=p_match AND identity=p_identity RETURNING * INTO part;
  IF fee.id IS NOT NULL THEN
    UPDATE guest_charges SET kind=CASE WHEN p_beneficiary IS NULL THEN 'extra' ELSE 'replacement' END,
      owed_to_player_id=p_beneficiary,
      financial_snapshot=CASE WHEN financial_snapshot IS NULL THEN NULL
        ELSE jsonb_set(financial_snapshot,'{participant}',to_jsonb(part)) END
      WHERE id=fee.id;
    -- The dues sync keeps a row's original source, so carry the new kind over.
    UPDATE dues SET source=CASE WHEN p_beneficiary IS NULL THEN 'session_fee' ELSE 'replacement' END,updated_at=now()
      WHERE due_key='charge:'||fee.id;
  END IF;
  PERFORM set_config('sideline.reassigning_replacement','',true);
  INSERT INTO payment_review_audit(match_id,identity,operation,reason,actor)
    VALUES(p_match,p_identity,'replacement',
      CASE WHEN p_beneficiary IS NULL THEN 'Set as extra' ELSE 'Replaces player '||p_beneficiary END,p_actor);
END $$;
