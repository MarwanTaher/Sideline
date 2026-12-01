import assert from "node:assert/strict";
import test from "node:test";
import { applyPaymentMigration,matchdayFinanceFixture } from "./helpers/finance-fixture";
import { FINANCE_SUMMARY_SQL } from "../src/lib/payment-accounting-sql";
import { PAYMENT_AUDIT_SQL } from "../src/lib/payment-audit-sql";

test("reviewed credit correction voids only unused credit, recovers spent credit separately and rejects stale previews", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      SELECT sideline_refund_credit('refund',1,1,800,false,'requested refund','bank','fictional ref','2026-11-30 12:00Z','admin');`);
    const preview = (await db.query<{ p: object }>("SELECT sideline_payment_correction_preview('credit','credit:1') AS p")).rows[0].p;
    const correct = (key = "correct", expected = preview) => db.query(
      "SELECT sideline_apply_payment_correction($1,'credit','credit:1','recover','Wrong replacement credit','2099-01-01',$2::jsonb,'admin')",
      [key,JSON.stringify(expected)]);
    await assert.rejects(correct("stale",{}),/impact changed/);
    await correct(); await correct();
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits")).rows,[{ remaining_minor: 0 }]);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE source='adjustment'")).rows,[{ amount_minor: 800,status: "open" }]);
    assert.deepEqual((await db.query("SELECT SUM(amount_minor)::int AS cash FROM payment_cash_events")).rows,[{ cash: -800 }]);
    await db.exec(`SELECT sideline_declare_selected_dues(1,'[{"key":"adjustment:1","amount":800,"currency":"PLN"}]',false,'recovery sent');
      SELECT sideline_record_receipt('recovery','[{"key":"adjustment:1","amount":800,"currency":"PLN"}]',800,'PLN','bank','fictional recovery','2026-11-30 12:00Z','admin');`);
    assert.deepEqual((await db.query("SELECT status FROM dues WHERE source='adjustment'")).rows,[{ status: "confirmed" }]);
    await assert.rejects(db.exec("UPDATE dues SET amount_minor=1 WHERE source='adjustment'"),/locked|reviewed amount/);
    await assert.rejects(db.exec("DELETE FROM payment_corrections"),/immutable/);
  } finally { await db.close(); }
});

test("donated credit is not recovered from a member and fund absorption creates neither debt nor fake cash", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      SELECT sideline_donate_member_credit('consent',1,1,800,'I consent to donate','member');
      SELECT sideline_refund_credit('refund',1,1,800,false,'requested refund','bank','fictional ref','2026-11-30 12:00Z','admin');
      SELECT sideline_apply_payment_correction('correct','credit','credit:1','fund','Absorb reviewed error',NULL,
        sideline_payment_correction_preview('credit','credit:1'),'admin');`);
    assert.deepEqual((await db.query("SELECT preview->>'recoverable' AS recoverable,preview->>'donated' AS donated,recovery_minor FROM payment_corrections")).rows,
      [{ recoverable: "800",donated: "800",recovery_minor: 0 }]);
    assert.deepEqual((await db.query("SELECT due_key FROM dues WHERE source='adjustment'")).rows,[]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_cash_events")).rows,[{ amount_minor: -800 }]);
  } finally { await db.close(); }
});

test("receipt and refund record corrections preserve paid history, restore liabilities and cannot repeat", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind,owed_to_player_id)
        VALUES(1,20,2,3600,'replacement',1);
      SELECT sideline_record_receipt('receipt','[{"key":"charge:1","amount":3600,"currency":"PLN"}]',3600,'PLN','bank','fictional receipt','2026-11-30 12:00Z','admin');
      SELECT sideline_apply_payment_correction('correct-receipt','receipt','receipt','recover','Receipt never arrived','2099-01-01',
        sideline_payment_correction_preview('receipt','receipt'),'admin');
      SELECT sideline_refund_credit('refund',1,1,800,false,'requested refund','bank','fictional ref','2026-11-30 12:00Z','admin');
      SELECT sideline_apply_payment_correction('correct-refund','refund','refund','restore','Refund never left bank',NULL,
        sideline_payment_correction_preview('refund','refund'),'admin');`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='charge:1'")).rows,[{ amount_minor: 3600,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE source='adjustment'")).rows,[{ amount_minor: 3600,status: "open" }]);
    assert.deepEqual((await db.query("SELECT SUM(amount_minor)::int AS cash FROM payment_cash_events")).rows,[{ cash: 0 }]);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 3600 }]);
    await assert.rejects(db.exec("SELECT sideline_payment_correction_preview('receipt','receipt')"),/unreversed/);
  } finally { await db.close(); }
});

test("paid bill overcharge restores credit without changing the receipt or manufacturing cash", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
        VALUES(1,1,1,'2026-12',14286,'2026-12-03');
      SELECT sideline_record_receipt('receipt','[{"key":"invoice:1","amount":14300,"currency":"PLN"}]',14300,'PLN','bank','fictional receipt','2026-11-30 12:00Z','admin');
      SELECT sideline_apply_payment_correction('correct-bill','bill','invoice:1','restore','Reviewed overcharge',NULL,
        sideline_payment_correction_preview('bill','invoice:1',800),'admin',800);`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,[{ amount_minor: 14300,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 800 }]);
    assert.deepEqual((await db.query("SELECT SUM(amount_minor)::int AS cash FROM payment_cash_events")).rows,[{ cash: 14300 }]);
    await assert.rejects(db.exec("SELECT sideline_payment_correction_preview('bill','invoice:1',15000)"),/original billed/);
    await db.exec(`SELECT sideline_apply_payment_correction('second-review','bill','invoice:1','restore','Additional reviewed overcharge',NULL,
      sideline_payment_correction_preview('bill','invoice:1',800),'admin',800);`);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 1600 }]);
    await assert.rejects(db.exec("SELECT sideline_payment_correction_preview('bill','invoice:1',13000)"),/previous restorations/);
  } finally { await db.close(); }
});

test("credit-settled invoices restore audited allocations, while historical paid flags cannot manufacture refundable credit", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,14300);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',14286,'2099-01-01',true,now());
      SELECT sideline_publish_invoice(1,4,50000,14,'2099-01-01','admin');
      SELECT sideline_apply_payment_correction('cancel-credit-bill','bill','invoice:1','restore','Confirmed duplicate bill',NULL,
        sideline_payment_correction_preview('bill','invoice:1',14300),'admin',14300);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,paid_at)
        VALUES(2,1,2,'2026-12',14286,'2026-12-03',now());`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,[{ amount_minor: 0,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 14300 }]);
    await assert.rejects(db.exec("SELECT sideline_payment_correction_preview('bill','invoice:2',14300)"),/Historical paid flags/);
  } finally { await db.close(); }
});

test("unpaid invoice correction removes debt before restoring only actually consumed credit, without rewriting issued pricing", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,13500);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',14286,'2099-01-01',true,now());
      SELECT sideline_publish_invoice(1,4,50000,14,'2099-01-01','admin');
      SELECT sideline_declare_selected_dues(1,'[{"key":"invoice:1","amount":800,"currency":"PLN"}]',false,'sent');`);
    await assert.rejects(db.exec("SELECT sideline_payment_correction_preview('bill','invoice:1',1000)"),/sent declaration/);
    await db.exec(`SELECT sideline_declare_selected_dues(1,'[{"key":"invoice:1","amount":800,"currency":"PLN"}]',true,'');
      SELECT sideline_apply_payment_correction('reduce','bill','invoice:1','restore','Reviewed invoice error',NULL,
        sideline_payment_correction_preview('bill','invoice:1',1000),'admin',1000);
      SELECT sideline_sync_dues(NULL,1);`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,[{ amount_minor: 0,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT gross_minor,credit_minor FROM season_invoices")).rows,[{ gross_minor: 14286,credit_minor: 13500 }]);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 200 }]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_cash_events")).rows,[]);
    await applyPaymentMigration(db,"0051_payment_corrections_and_review.sql");
    await db.exec("SELECT sideline_sync_dues(NULL,1)");
    assert.equal((await db.query<{ amount_minor: number }>("SELECT amount_minor FROM dues WHERE due_key='invoice:1'")).rows[0].amount_minor,0);
  } finally { await db.close(); }
});

test("mistaken recovery bills can be waived through another audited correction, and partial waivers preserve exact receipt amounts", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      SELECT sideline_refund_credit('refund',1,1,3600,false,'requested refund','bank','fictional ref','2020-12-31 12:00Z','admin');
      SELECT sideline_apply_payment_correction('recover','credit','credit:1','recover','Reviewed credit mistake','2099-01-01',
        sideline_payment_correction_preview('credit','credit:1'),'admin');
      SELECT sideline_apply_payment_correction('waive-recovery','bill','adjustment:1','restore','Group absorbs this instead',NULL,
        sideline_payment_correction_preview('bill','adjustment:1',3600),'admin',3600);`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='adjustment:1'")).rows,[{ amount_minor: 0,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT SUM(remaining_minor)::int AS credit FROM sideline_available_credits")).rows,[{ credit: 0 }]);
    await db.exec(`INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
        VALUES(1,1,2,'2026-12',14286,'2099-01-01');
      SELECT sideline_apply_payment_correction('reduce-open','bill','invoice:1','restore','Reviewed partial overcharge',NULL,
        sideline_payment_correction_preview('bill','invoice:1',800),'admin',800);`);
    await assert.rejects(db.exec(`SELECT sideline_record_receipt('stale','[{"key":"invoice:1","amount":14300,"currency":"PLN"}]',
      14300,'PLN','bank','fictional receipt','2020-12-31 12:00Z','admin')`),/exactly/);
    await db.exec(`SELECT sideline_record_receipt('actual','[{"key":"invoice:1","amount":13500,"currency":"PLN"}]',
      13500,'PLN','bank','fictional receipt','2020-12-31 12:00Z','admin'); SELECT sideline_sync_dues(NULL,1)`);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,[{ amount_minor: 13500,status: "confirmed" }]);
  } finally { await db.close(); }
});

test("a replacement fee reduction earns only the cash and valid scan benefit actually funding its beneficiary", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind,owed_to_player_id)
        VALUES(1,20,2,3600,'replacement',1);
      SELECT sideline_apply_payment_correction('reduce-replacement','bill','charge:1','restore','Reviewed replacement pricing error',NULL,
        sideline_payment_correction_preview('bill','charge:1',800),'admin',800);
      SELECT sideline_record_receipt('actual','[{"key":"charge:1","amount":2800,"currency":"PLN"}]',2800,'PLN','bank','fictional ref','2020-12-31 12:00Z','admin');`);
    assert.deepEqual((await db.query("SELECT credit_minor FROM season_credits WHERE source='replacement'")).rows,[{ credit_minor: 2800 }]);
  } finally { await db.close(); }
});

test("fee scan correction charges only the previously provided benefit and canonicalizes its late credit", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`SELECT sideline_capture_payment_match(20); SELECT sideline_process_payment_billing(20,'admin',true);
      SELECT sideline_report_guest_payment_scan(20,1,'admin');
      SELECT sideline_apply_payment_correction('wrong-guest-scan','credit','scan:1','recover','Card was not accepted','2099-01-01',
        sideline_payment_correction_preview('credit','scan:1'),'admin');`);
    assert.deepEqual((await db.query("SELECT amount_minor FROM dues WHERE source='adjustment'")).rows,[{ amount_minor: 1500 }]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM dues WHERE source='session_fee' AND guest_id=1")).rows,[{ amount_minor: 2100 }]);
    await db.exec(`INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,2,'pending',1500);
      SELECT sideline_record_receipt('extra-receipt',(SELECT jsonb_build_array(jsonb_build_object('key',due_key,'amount',amount_minor,'currency',currency))
        FROM dues WHERE source='session_fee' AND payer_player_id=2 AND guest_id IS NULL),3600,'PLN','bank','fictional receipt','2020-12-31 12:00Z','admin');`);
    await db.exec("SELECT sideline_review_payment_scan(2,true,'admin')");
    const preview = (await db.query<{ p: { source: string; recoverable: number; unused: number } }>(
      "SELECT sideline_payment_correction_preview('credit','credit:1') AS p")).rows[0].p;
    assert.equal(preview.source,"scan:2"); assert.equal(preview.recoverable,0); assert.equal(preview.unused,1500);
  } finally { await db.close(); }
});

test("accepted vendor bill drives the reserve while new payments and reversals remain separate facts", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`DELETE FROM payment_booking_commitments WHERE match_id IS NULL;
      SELECT sideline_capture_payment_match(20);
      SELECT sideline_review_facility('review',20,0,55000,false,'Approved vendor surcharge',sideline_facility_basis(20),0,'admin');`);
    const summary = async () => (await db.query<{ reserved: number; cash: number }>(FINANCE_SUMMARY_SQL,[1])).rows[0];
    assert.equal((await summary()).reserved,55000);
    await db.exec(`INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,1,'pending',1500);
      SELECT sideline_review_payment_scan(1,true,'admin')`);
    assert.equal((await summary()).reserved,55000);
    await db.exec("SELECT sideline_post_cash('part',1,20,'facility',-5000,'bank','fictional venue','2020-12-31 12:00Z','admin')");
    assert.equal((await summary()).reserved,50000);
    await db.exec("SELECT sideline_post_cash('undo',1,NULL,'reversal',5000,'bank','mistaken venue entry','2020-12-31 12:00Z','admin','part')");
    assert.equal((await summary()).reserved,55000);
    assert.equal((await summary()).cash,0);
    await db.exec("UPDATE payment_booking_commitments SET waived=true WHERE match_id=20");
    assert.equal((await summary()).reserved,55000);
    await applyPaymentMigration(db,"0051_payment_corrections_and_review.sql");
    assert.equal((await summary()).reserved,55000);
  } finally { await db.close(); }
});

test("audit pagination has stable unique facts, Warsaw date filters and player isolation; draft changes stay private", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,1000),(1,2,20,1000);
      SELECT sideline_refund_credit('p1',1,1,100,false,'requested refund','bank','fictional ref','2020-12-31 23:30Z','admin');
      SELECT sideline_refund_credit('p2',1,2,100,false,'requested refund','bank','fictional ref','2020-12-31 23:30Z','admin');
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',14286,'2099-01-01',true,now());
      UPDATE season_invoices SET playing_days=5,gross_minor=17857 WHERE id=1;`);
    const query = (player: number | null,from: string | null,to: string | null,kind: string | null,limit: number,offset: number,admin: boolean) =>
      db.query<{ record_key: string; kind: string; player_id: number; event_at: string }>(PAYMENT_AUDIT_SQL,[null,player,from,to,kind,null,limit,offset,admin]);
    const ownCash = (await query(1,"2021-01-01","2021-01-01","cash_",25,0,false)).rows;
    assert.equal(ownCash.length,1); assert.equal(ownCash[0].record_key,"cash:p1"); assert.match(ownCash[0].event_at,/2021-01-01/);
    const own = (await query(1,null,null,null,100,0,false)).rows;
    assert.ok(own.every((row) => row.player_id===1 && row.kind!=="draft_change"));
    const all = (await query(null,null,null,null,100,0,true)).rows;
    const pages = [];
    for (let offset=0;offset<all.length;offset+=2) pages.push(...(await query(null,null,null,null,2,offset,true)).rows);
    assert.deepEqual(pages.map((r) => r.record_key),all.map((r) => r.record_key));
    assert.equal(new Set(pages.map((r) => r.record_key)).size,pages.length);
    assert.equal(all.filter((row) => row.kind==="draft_change").length,2);
    assert.deepEqual((await db.query("SELECT before_state->>'gross_minor' AS before,after_state->>'gross_minor' AS after FROM payment_draft_changes WHERE operation='UPDATE'")).rows,
      [{ before: "14286",after: "17857" }]);
    await assert.rejects(db.exec("UPDATE payment_draft_changes SET actor='other'"),/immutable/);
  } finally { await db.close(); }
});

test("facility review separates accepted scans and actual money, invalidates stale decisions and preserves variance audit", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`UPDATE matches SET matchday_status='closed' WHERE id=20;
      SELECT sideline_process_payment_billing(20,'admin',true);
      INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,1,'pending',1500);
      SELECT sideline_review_payment_scan(1,true,'admin');
      SELECT sideline_post_cash('venue',1,20,'facility',-50000,'bank','fictional venue','2026-11-30 12:00Z','admin');
      SELECT sideline_review_facility('review',20,0,50000,true,'Vendor rejected the scan',
        sideline_facility_basis(20),50000,'admin');
      SELECT sideline_review_facility('review',20,0,50000,true,'Vendor rejected the scan',
        sideline_facility_basis(20),50000,'admin');`);
    assert.deepEqual((await db.query("SELECT approved_count,accepted_count,expected_minor,resolved FROM payment_facility_reviews")).rows,
      [{ approved_count: 1,accepted_count: 0,expected_minor: 50000,resolved: true }]);
    await db.exec("SELECT sideline_review_facility('more',20,2,47000,false,'Venue took two scans',sideline_facility_basis(20),50000,'admin')");
    assert.deepEqual((await db.query("SELECT approved_count,accepted_count,expected_minor FROM payment_facility_reviews WHERE operation_key='more'")).rows,
      [{ approved_count: 1,accepted_count: 2,expected_minor: 47000 }]);
    await assert.rejects(db.exec("SELECT sideline_review_facility('stale',20,0,50000,true,'Stale cash amount',sideline_facility_basis(20),49000,'admin')"),/changed/);
    await db.exec(`SELECT sideline_apply_payment_correction('scan-error','credit','scan:1','fund','Scan never validated',NULL,
      sideline_payment_correction_preview('credit','scan:1'),'admin');`);
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_booking_commitments WHERE match_id=20")).rows,[{ amount_minor: 50000 }]);
    assert.deepEqual((await db.query("SELECT basis=sideline_facility_basis(20) AS current FROM payment_facility_reviews WHERE operation_key='review'")).rows,[{ current: false }]);
    await assert.rejects(db.exec("UPDATE multisport_scans SET corrected_at=NULL WHERE id=1"),/immutable/);
  } finally { await db.close(); }
});

test("the venue check works before the match has a lock snapshot, using the season scan rate", async () => {
  const db = await matchdayFinanceFixture();
  try {
    assert.deepEqual((await db.query("SELECT match_id FROM payment_match_snapshots")).rows,[]);
    await db.exec("SELECT sideline_review_facility('venue',20,11,33500,false,'Venue bill checked',sideline_facility_basis(20),0,'admin')");
    assert.deepEqual((await db.query("SELECT accepted_count,vendor_bill_minor,expected_minor FROM payment_facility_reviews")).rows,
      [{ accepted_count: 11,vendor_bill_minor: 33500,expected_minor: 33500 }]);
  } finally { await db.close(); }
});

test("an admin can record a player's scan for them, which lowers the venue cost once", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec("SELECT sideline_report_player_payment_scan(20,1,'admin')");
    assert.deepEqual((await db.query("SELECT player_id,status,credit_minor FROM multisport_scans")).rows,
      [{ player_id: 1,status: "approved",credit_minor: 1500 }]);
    assert.deepEqual((await db.query("SELECT discount_minor FROM payment_booking_commitments WHERE match_id=20")).rows,[{ discount_minor: 1500 }]);
    await assert.rejects(db.exec("SELECT sideline_report_player_payment_scan(20,1,'admin')"),/already approved/);
  } finally { await db.close(); }
});

test("consolidated checkpoint includes archived and unassigned cash exactly once, not the season checkpoint totals", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO seasons(id,subscription_enabled,new_rules_from,extension_cost_minor) VALUES(2,true,'2027-01-01',10000);
      SELECT sideline_post_cash('opening1',1,NULL,'opening',10000,'bank','fictional opening','2026-11-30 12:00Z','admin');
      SELECT sideline_post_cash('opening2',2,NULL,'opening',2000,'bank','additional separate cash','2026-11-30 12:00Z','admin');
      SELECT sideline_record_bank_checkpoint('bank',12000,'Combined fictional statement','admin');
      SELECT sideline_record_bank_checkpoint('bank',12000,'Combined fictional statement','admin');
      SELECT sideline_post_cash('venue',1,20,'facility',-1000,'bank','fictional venue','2026-11-30 12:00Z','admin');`);
    assert.deepEqual((await db.query("SELECT actual_minor-ledger_minor AS difference FROM payment_bank_checkpoints")).rows,[{ difference: 0 }]);
    assert.equal((await db.query<{ cash: number }>(FINANCE_SUMMARY_SQL,[null])).rows[0].cash,11000);
    await assert.rejects(db.exec("SELECT sideline_record_bank_checkpoint('bank',11000,'Combined fictional statement','admin')"),/different bank position/);
  } finally { await db.close(); }
});
