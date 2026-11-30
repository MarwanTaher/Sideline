-- Payment-only follow-up to 0038/0039. Numbers 0040-0047 belong to the
-- separate platform branch and are not dependencies of this migration.
-- Apply only after 0038/0039, during the approved payment release.

CREATE OR REPLACE VIEW sideline_dues_source AS
WITH pot AS (
  SELECT m.id, m.played_on, COALESCE(m.payment_currency, 'PLN') AS currency,
         COALESCE(m.share_minor, (CEIL(m.total_payment::numeric / h.heads) * 100)::int) AS share_minor
    FROM matches m
    CROSS JOIN LATERAL (
      SELECT (SELECT COUNT(*) FROM match_players mp WHERE mp.match_id = m.id)
           + (SELECT COUNT(*) FROM match_guests g
               WHERE g.match_id = m.id AND g.status = 'approved') AS heads
    ) h
   WHERE COALESCE(m.payments_active, 0) = 1 AND COALESCE(m.total_payment, 0) > 0
     AND h.heads > 0
     AND NOT EXISTS (SELECT 1 FROM seasons s WHERE s.id = m.season_id AND s.subscription_enabled)
)
SELECT 'share:' || pot.id || ':p' || mp.player_id AS due_key,
       'match_share'::text AS source, pot.id AS source_id,
       mp.player_id AS payer_player_id, NULL::int AS guest_id,
       'group'::text AS payee, NULL::int AS payee_player_id,
       pot.id AS match_id, NULL::int AS season_id, NULL::text AS period,
       pot.share_minor AS amount_minor, pot.currency,
       CASE WHEN COALESCE(pay.paid, 0) = 1 THEN 'confirmed' ELSE 'open' END AS status,
       NULL::timestamptz AS declared_at, ''::text AS declared_note,
       CASE WHEN COALESCE(pay.paid, 0) = 1 THEN pay.updated_at::timestamptz END AS confirmed_at,
       pot.played_on AS due_on
  FROM pot JOIN match_players mp ON mp.match_id = pot.id
  LEFT JOIN payments pay ON pay.match_id = pot.id AND pay.player_id = mp.player_id
UNION ALL
SELECT 'share:' || pot.id || ':g' || g.id, 'match_share', pot.id,
       g.host_player_id, g.id, 'group', NULL::int, pot.id, NULL::int, NULL::text,
       pot.share_minor, pot.currency,
       CASE WHEN g.paid = 1 THEN 'confirmed' ELSE 'open' END,
       NULL::timestamptz, '', NULL::timestamptz, pot.played_on
  FROM pot JOIN match_guests g ON g.match_id = pot.id AND g.status = 'approved'
UNION ALL
SELECT 'invoice:' || si.id, 'season_invoice', si.id, si.player_id, NULL::int,
       'group', NULL::int, NULL::int, si.season_id, si.period,
       GREATEST(CEIL(si.gross_minor::numeric / 100) * 100 - si.credit_minor, 0)::int, 'PLN',
       CASE WHEN si.paid_at IS NOT NULL OR si.credit_minor >= CEIL(si.gross_minor::numeric / 100) * 100 THEN 'confirmed'
            WHEN si.declared_paid_at IS NOT NULL THEN 'declared' ELSE 'open' END,
       si.declared_paid_at, COALESCE(si.declared_note, ''), si.paid_at, si.due_date
  FROM season_invoices si
 WHERE (si.hidden_at IS NULL OR si.paid_at IS NOT NULL) AND NOT si.is_draft
UNION ALL
SELECT 'charge:' || gc.id,
       CASE WHEN gc.kind = 'replacement' THEN 'replacement' ELSE 'session_fee' END, gc.id,
       COALESCE(gc.player_id, mg.host_player_id), gc.guest_id,
       CASE WHEN gc.kind = 'replacement'
             AND NOT COALESCE(s.new_rules_from IS NOT NULL AND m.played_on >= s.new_rules_from, false)
            THEN 'player' ELSE 'group' END,
       gc.owed_to_player_id, gc.match_id, m.season_id, NULL::text,
       gc.amount_minor - gc.scan_credit_minor, 'PLN',
       CASE WHEN gc.paid_at IS NOT NULL OR gc.scan_credit_minor>=gc.amount_minor THEN 'confirmed' ELSE 'open' END,
       NULL::timestamptz, '', gc.paid_at, m.played_on
  FROM guest_charges gc JOIN matches m ON m.id = gc.match_id
  LEFT JOIN seasons s ON s.id = m.season_id
  LEFT JOIN match_guests mg ON mg.id = gc.guest_id
 WHERE COALESCE(gc.player_id, mg.host_player_id) IS NOT NULL
   AND (gc.owed_to_player_id IS DISTINCT FROM COALESCE(gc.player_id, mg.host_player_id)
        OR (s.new_rules_from IS NOT NULL AND m.played_on >= s.new_rules_from));

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_due_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status IN ('confirmed','declared') THEN
      RAISE EXCEPTION 'Settled or declared payment history cannot be deleted. Resolve it through a reviewed correction.';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status='confirmed' AND (
    NEW.status IS DISTINCT FROM OLD.status OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
    OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.payer_player_id IS DISTINCT FROM OLD.payer_player_id
    OR NEW.payee IS DISTINCT FROM OLD.payee OR NEW.payee_player_id IS DISTINCT FROM OLD.payee_player_id
    OR NEW.match_id IS DISTINCT FROM OLD.match_id OR NEW.season_id IS DISTINCT FROM OLD.season_id
  ) THEN RAISE EXCEPTION 'Settled payment history is locked. Use a reviewed correction.'; END IF;
  IF OLD.status='declared' AND NEW.status='declared' AND (
    NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.payee IS DISTINCT FROM OLD.payee OR NEW.payee_player_id IS DISTINCT FROM OLD.payee_player_id
  ) THEN RAISE EXCEPTION 'This amount was already declared sent. Resolve the declaration before changing the bill.'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_due ON dues;
--> statement-breakpoint
CREATE TRIGGER payment_history_due BEFORE UPDATE OR DELETE ON dues
FOR EACH ROW EXECUTE FUNCTION sideline_protect_due_history();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_payment_source() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sealed boolean;
BEGIN
  IF TG_TABLE_NAME='season_invoices' THEN
    sealed := OLD.paid_at IS NOT NULL OR (NOT OLD.is_draft AND OLD.hidden_at IS NULL
      AND OLD.credit_minor >= CEIL(OLD.gross_minor::numeric/100)*100);
    IF TG_OP='DELETE' AND (sealed OR NOT OLD.is_draft) THEN
      RAISE EXCEPTION 'Only an unissued draft invoice can be deleted. Issued bills require a reviewed correction.';
    END IF;
    IF TG_OP='UPDATE' AND sealed AND (
      NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.gross_minor IS DISTINCT FROM OLD.gross_minor
      OR NEW.credit_minor IS DISTINCT FROM OLD.credit_minor OR NEW.player_id IS DISTINCT FROM OLD.player_id
      OR NEW.season_id IS DISTINCT FROM OLD.season_id OR NEW.period IS DISTINCT FROM OLD.period
      OR NEW.hidden_at IS DISTINCT FROM OLD.hidden_at OR NEW.is_draft IS DISTINCT FROM OLD.is_draft
    ) THEN RAISE EXCEPTION 'Settled invoices are locked. Use a reviewed correction.'; END IF;
  ELSIF TG_TABLE_NAME='guest_charges' THEN
    sealed := OLD.paid_at IS NOT NULL;
    IF TG_OP='DELETE' AND sealed THEN RAISE EXCEPTION 'Paid charges cannot be deleted. Use a reviewed correction.'; END IF;
    IF TG_OP='UPDATE' AND sealed AND (
      NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
      OR NEW.player_id IS DISTINCT FROM OLD.player_id OR NEW.guest_id IS DISTINCT FROM OLD.guest_id
      OR NEW.match_id IS DISTINCT FROM OLD.match_id OR NEW.kind IS DISTINCT FROM OLD.kind
      OR NEW.owed_to_player_id IS DISTINCT FROM OLD.owed_to_player_id
    ) THEN RAISE EXCEPTION 'Paid charges are locked. Use a reviewed correction.'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_invoice ON season_invoices;
--> statement-breakpoint
CREATE TRIGGER payment_history_invoice BEFORE UPDATE OR DELETE ON season_invoices
FOR EACH ROW EXECUTE FUNCTION sideline_protect_payment_source();
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_charge ON guest_charges;
--> statement-breakpoint
CREATE TRIGGER payment_history_charge BEFORE UPDATE OR DELETE ON guest_charges
FOR EACH ROW EXECUTE FUNCTION sideline_protect_payment_source();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_payment_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.new_rules_from IS DISTINCT FROM OLD.new_rules_from AND EXISTS (
    SELECT 1 FROM guest_charges gc JOIN matches m ON m.id=gc.match_id
    WHERE m.season_id=OLD.id
      AND (OLD.new_rules_from IS NOT NULL AND m.played_on>=OLD.new_rules_from)
        IS DISTINCT FROM (NEW.new_rules_from IS NOT NULL AND m.played_on>=NEW.new_rules_from)
  ) THEN RAISE EXCEPTION 'This cutover would change existing charges. Choose a future date that preserves their rules.'; END IF;
  IF NEW.subscription_enabled IS DISTINCT FROM OLD.subscription_enabled AND (
    EXISTS(SELECT 1 FROM season_invoices WHERE season_id=OLD.id)
    OR EXISTS(SELECT 1 FROM dues d JOIN matches m ON m.id=d.match_id WHERE m.season_id=OLD.id)
  ) THEN RAISE EXCEPTION 'A billed season cannot switch payment models. Archive it without changing historical rules.'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_rules ON seasons;
--> statement-breakpoint
CREATE TRIGGER payment_history_rules BEFORE UPDATE ON seasons
FOR EACH ROW EXECUTE FUNCTION sideline_protect_payment_rules();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_match_pricing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.total_payment IS DISTINCT FROM OLD.total_payment OR NEW.share_minor IS DISTINCT FROM OLD.share_minor
    OR NEW.payment_currency IS DISTINCT FROM OLD.payment_currency OR NEW.season_id IS DISTINCT FROM OLD.season_id)
    AND EXISTS(SELECT 1 FROM dues WHERE match_id=OLD.id AND status IN ('confirmed','declared')) THEN
    RAISE EXCEPTION 'This match has settled or declared payments. Its price, currency and season cannot be rewritten.';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_match ON matches;
--> statement-breakpoint
CREATE TRIGGER payment_history_match BEFORE UPDATE ON matches
FOR EACH ROW EXECUTE FUNCTION sideline_protect_match_pricing();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_protect_fund_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Recorded adjustments cannot be edited or deleted. Record a named reversing adjustment instead.';
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_history_adjustment ON fund_adjustments;
--> statement-breakpoint
CREATE TRIGGER payment_history_adjustment BEFORE UPDATE OR DELETE ON fund_adjustments
FOR EACH ROW EXECUTE FUNCTION sideline_protect_fund_adjustment();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION sideline_declare_selected_dues(p_player integer,p_items jsonb,p_undo boolean,p_note text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE expected integer; actual integer; changed integer; source_changed integer;
BEGIN
  expected:=jsonb_array_length(p_items);
  IF expected<1 OR expected>100 OR (
    SELECT COUNT(DISTINCT value->>'key') FROM jsonb_array_elements(p_items)
  )<>expected THEN RAISE EXCEPTION 'Choose distinct bills to update.'; END IF;

  -- Source mutations synchronize dues, so lock in the same source -> due order.
  PERFORM si.id FROM season_invoices si JOIN dues d ON d.due_key='invoice:'||si.id
    WHERE d.due_key IN (SELECT value->>'key' FROM jsonb_array_elements(p_items))
    ORDER BY si.id FOR UPDATE OF si;
  PERFORM gc.id FROM guest_charges gc JOIN dues d ON d.due_key='charge:'||gc.id
    WHERE d.due_key IN (SELECT value->>'key' FROM jsonb_array_elements(p_items))
    ORDER BY gc.id FOR UPDATE OF gc;
  PERFORM due_key FROM dues WHERE due_key IN (SELECT value->>'key' FROM jsonb_array_elements(p_items))
    ORDER BY due_key FOR UPDATE;

  SELECT COUNT(*) INTO actual FROM dues d JOIN jsonb_array_elements(p_items) item ON item->>'key'=d.due_key
    WHERE d.payer_player_id=p_player AND d.source IN ('season_invoice','session_fee','replacement','adjustment')
      AND d.amount_minor=(item->>'amount')::integer AND d.currency=item->>'currency'
      AND d.amount_minor>0 AND d.status IN ('open','declared');
  IF actual<>expected THEN RAISE EXCEPTION 'A selected bill changed or is no longer payable. Refresh before marking it sent.'; END IF;

  UPDATE season_invoices SET declared_paid_at=CASE WHEN p_undo THEN NULL ELSE now() END,
      declared_note=CASE WHEN p_undo THEN '' ELSE left(p_note,200) END
    WHERE id IN (SELECT source_id FROM dues WHERE source='season_invoice'
      AND payer_player_id=p_player AND due_key IN (SELECT value->>'key' FROM jsonb_array_elements(p_items))
      AND status=CASE WHEN p_undo THEN 'declared' ELSE 'open' END);
  GET DIAGNOSTICS changed=ROW_COUNT;
  UPDATE dues SET status=CASE WHEN p_undo THEN 'open' ELSE 'declared' END,
      declared_at=CASE WHEN p_undo THEN NULL ELSE now() END,
      declared_note=CASE WHEN p_undo THEN '' ELSE left(p_note,200) END,updated_at=now()
    WHERE source IN ('session_fee','replacement','adjustment') AND payer_player_id=p_player
      AND due_key IN (SELECT value->>'key' FROM jsonb_array_elements(p_items))
      AND status=CASE WHEN p_undo THEN 'declared' ELSE 'open' END;
  GET DIAGNOSTICS source_changed=ROW_COUNT;
  RETURN changed+source_changed;
END
$$;

--> statement-breakpoint
SELECT sideline_sync_dues(NULL,id) FROM season_invoices;
--> statement-breakpoint
SELECT sideline_sync_dues(id,NULL) FROM matches;
