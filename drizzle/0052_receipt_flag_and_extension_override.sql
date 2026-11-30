-- Follow-up to 0049 and 0038. Safe to re-run; apply after 0051.

-- Recording a receipt marks an unpaid match share paid. Only un-marking or
-- deleting an already verified receipt is blocked.
CREATE OR REPLACE FUNCTION sideline_protect_match_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE due text;
BEGIN
  due:='share:'||OLD.match_id||CASE WHEN TG_TABLE_NAME='payments' THEN ':p'||(to_jsonb(OLD)->>'player_id') ELSE ':g'||(to_jsonb(OLD)->>'id') END;
  IF EXISTS(SELECT 1 FROM payment_receipt_lines WHERE due_key=due) THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'A verified receipt cannot be removed through a legacy paid flag.'; END IF;
    IF COALESCE(OLD.paid,0)=1 AND COALESCE(NEW.paid,0)<>1 THEN
      RAISE EXCEPTION 'A verified receipt requires a linked correction, not an unpaid toggle.';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Admins may book the optional extension below the player threshold.
CREATE OR REPLACE FUNCTION sideline_confirm_extension(p_match integer, p_extended boolean, p_override boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE threshold integer; m matches%ROWTYPE; below boolean;
BEGIN
  SELECT * INTO m FROM matches WHERE id=p_match FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Match not found.'; END IF;
  IF p_extended AND m.extension_minutes=0 THEN RAISE EXCEPTION 'This booking has no optional extension.'; END IF;
  threshold := m.extension_threshold;
  below := threshold IS NOT NULL AND p_extended AND NOT m.extended AND sideline_squad_count(p_match) < threshold;
  IF below AND NOT p_override THEN
    RAISE EXCEPTION 'Confirm at least % participants before purchasing the extension.', threshold;
  END IF;
  UPDATE matches
     SET extended=p_extended,
         extension_cost_minor = CASE
           WHEN NOT p_extended THEN NULL
           WHEN m.extended AND m.extension_cost_minor IS NOT NULL THEN m.extension_cost_minor
           ELSE (SELECT s.extension_cost_minor FROM seasons s WHERE s.id = m.season_id)
         END
   WHERE id=p_match;
  INSERT INTO match_automation_audit(season_id,match_id,event,actor)
    SELECT season_id,p_match,CASE WHEN below THEN 'Extension booked by admin below the player threshold'
      WHEN p_extended THEN 'Extension confirmed' ELSE 'Extension removed explicitly' END,'admin'
    FROM season_match_occurrences WHERE match_id=p_match;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_confirm_extension(p_match integer, p_extended boolean)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sideline_confirm_extension(p_match, p_extended, false);
END
$$;
