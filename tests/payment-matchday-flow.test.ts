import assert from "node:assert/strict";
import test from "node:test";
import { matchdayFinanceFixture, applyPaymentMigration } from "./helpers/finance-fixture";
import { FINANCE_SUMMARY_SQL } from "../src/lib/payment-accounting-sql";

test("the first post-lock change snapshots the old squad and close atomically queues retryable billing", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec("UPDATE match_availability SET status='out' WHERE player_id=2");
    assert.deepEqual((await db.query("SELECT role FROM payment_participants WHERE player_id=2")).rows,[{ role: "extra" }]);
    await db.exec("UPDATE matches SET matchday_status='closed' WHERE id=20");
    assert.deepEqual((await db.query("SELECT status FROM payment_billing_jobs")).rows,[{ status: "pending" }]);
    await db.exec("SELECT sideline_process_payment_billing(20,'admin',true); SELECT sideline_process_payment_billing(20,'admin',true)");
    assert.deepEqual((await db.query("SELECT amount_minor FROM guest_charges ORDER BY id")).rows,[{ amount_minor: 3600 },{ amount_minor: 3600 }]);
    await assert.rejects(db.exec("DELETE FROM match_guests WHERE id=1"),/foreign key/);
    await assert.rejects(db.exec("UPDATE match_guests SET host_player_id=1 WHERE id=1"),/original payer/);
    await applyPaymentMigration(db,"0050_payment_matchday_flow.sql");
  } finally { await db.close(); }
});

test("guest scans discount the host's fee; late paid scans produce member credit without rewriting the receipt", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`
      SELECT sideline_capture_payment_match(20);
      SELECT sideline_process_payment_billing(20,'admin',true);
      INSERT INTO multisport_scans(match_id,guest_id,status,credit_minor) VALUES(20,1,'pending',1500);
      SELECT sideline_review_payment_scan(1,true,'admin');
    `);
    assert.deepEqual((await db.query("SELECT amount_minor FROM dues WHERE guest_id=1")).rows,[{ amount_minor: 2100 }]);
    await db.exec(`
      INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,2,'pending',1500);
    `);
    const fee = (await db.query<{ id: number }>("SELECT id FROM guest_charges WHERE player_id=2")).rows[0].id;
    await db.query("SELECT sideline_record_receipt('late-scan',$1::jsonb,3600,'PLN','bank','fictional ref','2026-11-30 12:00Z','admin')",
      [JSON.stringify([{ key: `charge:${fee}`,amount: 3600,currency: "PLN" }])]);
    await db.exec("SELECT sideline_review_payment_scan(2,true,'admin')");
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits WHERE source_key LIKE 'credit:%'")).rows,[{ remaining_minor: 1500 }]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_cash_events")).rows,[{ amount_minor: 3600 }]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM dues WHERE due_key=$1",[`charge:${fee}`])).rows,[{ amount_minor: 3600 }]);
    await assert.rejects(db.exec("SELECT sideline_review_payment_scan(2,true,'admin')"),/Consumed scans/);
  } finally { await db.close(); }
});

test("publication rechecks booked dates, rates and active membership instead of trusting a stale draft", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
      VALUES(1,1,1,'2026-12',14286,'2099-01-01',true,now())`);
    await assert.rejects(db.exec("SELECT sideline_publish_reviewed_invoice(1,4,50000,14,'2000-01-01','admin')"),/due date has passed/);
    await assert.rejects(db.exec("SELECT sideline_publish_reviewed_invoice(1,4,49000,14,'2099-01-01','admin')"),/preview changed/);
    await assert.rejects(db.exec("SELECT sideline_publish_reviewed_invoice(1,4,50000,14,'2099-01-01','admin',100,14286)"),/credits or due date changed/);
    await db.exec("SELECT sideline_publish_reviewed_invoice(1,4,50000,14,'2099-01-01','admin')");
    await assert.rejects(db.exec("UPDATE season_invoices SET playing_days=3 WHERE id=1"),/immutable/);
  } finally { await db.close(); }
});

test("waivers and late extras require reviewed explanations and retain original commitments", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec("SELECT sideline_capture_payment_match(20); SELECT sideline_process_payment_billing(20,'admin',true)");
    await assert.rejects(db.exec("DELETE FROM guest_charges WHERE player_id=2"),/explained waiver/);
    await db.exec("SELECT sideline_review_payment_participant(20,'p:2','waive','Fictional approved fee waiver','admin')");
    await db.exec("INSERT INTO players VALUES(3,'Fictional late player'); INSERT INTO match_availability VALUES(20,3,'in')");
    await assert.rejects(db.exec("SELECT sideline_process_payment_billing(20,'admin',true)"),/added after/);
    await db.exec(`SELECT sideline_review_payment_participant(20,'p:3','add','Fictional late extra commitment','admin');
      SELECT sideline_process_payment_billing(20,'admin',true);
      SELECT sideline_report_guest_payment_scan(20,1,'admin')`);
    assert.deepEqual((await db.query("SELECT player_id,amount_minor,scan_credit_minor FROM guest_charges ORDER BY player_id NULLS FIRST")).rows,
      [{ player_id: null,amount_minor: 3600,scan_credit_minor: 1500 },{ player_id: 3,amount_minor: 3600,scan_credit_minor: 0 }]);
    assert.equal((await db.query("SELECT 1 FROM payment_review_audit")).rows.length,2);
    await assert.rejects(db.exec("DELETE FROM payment_participants"),/commitment is retained/);
    await assert.rejects(db.exec("SELECT sideline_report_guest_payment_scan(20,1,'admin')"),/already consumed/);
    await assert.rejects(db.exec("UPDATE payment_match_snapshots SET rules='{}'"),/immutable/);
  } finally { await db.close(); }
});

test("places beyond the standard extras replace absent core players automatically, first OUT with first joiner", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`ALTER TABLE match_availability DISABLE TRIGGER financial_attendance_lock;
      INSERT INTO players VALUES(3,'Fictional absent core'),(4,'Fictional late joiner');
      INSERT INTO season_subscriptions(season_id,player_id,status) VALUES(1,3,'active');
      UPDATE match_availability SET updated_at=now()-interval '3 days' WHERE player_id=2;
      INSERT INTO match_availability VALUES(20,3,'out',now()-interval '4 days'),(20,4,'in',now()-interval '1 day');
      ALTER TABLE match_availability ENABLE TRIGGER financial_attendance_lock;
      UPDATE matches SET max_players=16 WHERE id=20;
      SELECT sideline_capture_payment_match(20);`);
    assert.deepEqual((await db.query("SELECT identity,role,beneficiary_id FROM payment_participants WHERE role<>'core' ORDER BY identity")).rows,
      [{ identity: "g:1",role: "extra",beneficiary_id: null },
        { identity: "p:2",role: "replacement",beneficiary_id: 3 },
        { identity: "p:4",role: "extra",beneficiary_id: null }]);
  } finally { await db.close(); }
});

test("admins can change who replaces whom until the fee is paid; a scanned replacement pays 21 and the core gets 36", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO players VALUES(3,'Fictional absent core');
      INSERT INTO season_subscriptions(season_id,player_id,status) VALUES(1,3,'active');
      SELECT sideline_capture_payment_match(20);
      SELECT sideline_process_payment_billing(20,'admin',true);`);
    await assert.rejects(db.exec("SELECT sideline_set_replacement(20,'p:2',1,'admin')"),/played this match/);
    await db.exec("SELECT sideline_set_replacement(20,'p:2',3,'admin')");
    assert.deepEqual((await db.query("SELECT kind,owed_to_player_id FROM guest_charges WHERE player_id=2")).rows,[{ kind: "replacement",owed_to_player_id: 3 }]);
    await assert.rejects(db.exec("SELECT sideline_set_replacement(20,'g:1',3,'admin')"),/already replaces/);
    await db.exec(`INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,2,'pending',1500);
      SELECT sideline_review_payment_scan(1,true,'admin');`);
    const fee = (await db.query<{ key: string; amount: number }>("SELECT due_key AS key,amount_minor AS amount FROM dues WHERE source='replacement'")).rows[0];
    assert.equal(fee.amount,2100);
    await db.query("SELECT sideline_record_receipt('r',$1::jsonb,2100,'PLN','bank','fictional ref','2026-12-07 12:00Z','admin')",
      [JSON.stringify([{ key: fee.key,amount: 2100,currency: "PLN" }])]);
    assert.deepEqual((await db.query("SELECT player_id,credit_minor FROM season_credits")).rows,[{ player_id: 3,credit_minor: 3600 }]);
    await assert.rejects(db.exec("SELECT sideline_set_replacement(20,'p:2',NULL,'admin')"),/already paid/);
  } finally { await db.close(); }
});

test("four Sundays reconcile to 602 cash, 600 member liabilities and 2 free PLN", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`UPDATE matches SET kickoff_at=now()+interval '72 hours' WHERE id=20;
      DELETE FROM match_guests;
      INSERT INTO players SELECT n,'Fictional core '||n FROM generate_series(3,14) n;
      INSERT INTO season_subscriptions(season_id,player_id,status) SELECT 1,n,'active' FROM generate_series(2,14) n;
      INSERT INTO matches(id,played_on,season_id,kickoff_at) VALUES
        (21,'2026-12-13',1,now()+interval '72 hours'),(22,'2026-12-20',1,now()+interval '72 hours'),
        (23,'2026-12-27',1,now()+interval '72 hours');
      DELETE FROM payment_booking_commitments WHERE match_id IS NULL;
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
        SELECT n,1,n,'2026-12',14286,'2026-12-03' FROM generate_series(1,14) n;
      INSERT INTO multisport_scans(match_id,player_id,status,credit_minor)
        SELECT m,n,'pending',1500 FROM generate_series(20,23) m CROSS JOIN generate_series(1,10) n;
      SELECT sideline_review_payment_scan(id,true,'admin') FROM multisport_scans ORDER BY id;`);
    for (let player = 1; player<=14; player++) {
      await db.query("SELECT sideline_record_receipt($1,$2::jsonb,14300,'PLN','bank','fictional monthly receipt','2026-11-30 12:00Z','admin')",
        [`receipt-${player}`,JSON.stringify([{ key: `invoice:${player}`,amount: 14300,currency: "PLN" }])]);
    }
    for (let match = 20; match<=23; match++) {
      await db.query("SELECT sideline_post_cash($1,1,$2,'facility',-35000,'bank','fictional venue receipt','2026-11-30 12:00Z','admin')",
        [`facility-${match}`,match]);
    }
    const row = (await db.query<{ cash: number; credits: number; reserved: number }>(FINANCE_SUMMARY_SQL,[1])).rows[0];
    assert.equal(row.cash,60200); assert.equal(row.credits,60000); assert.equal(row.reserved,0);
    assert.equal(row.cash-row.credits-row.reserved,200);
    await db.exec("SELECT sideline_post_cash('reverse-one',1,NULL,'reversal',35000,'bank','fictional correction','2026-11-30 12:00Z','admin','facility-20')");
    assert.equal((await db.query<{ reserved: number }>(FINANCE_SUMMARY_SQL,[1])).rows[0].reserved,35000);
  } finally { await db.close(); }
});

test("short or excess cash stays held; returning excess then allocating whole bills creates no second receipt", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
      VALUES(1,1,1,'2026-12',14286,'2026-12-03');
      SELECT sideline_record_unmatched_cash('unmatched',1,1,18000,'bank','fictional excess transfer','2026-11-30 12:00Z','admin');`);
    const position = () => db.query<{ cash: number; unmatched: number }>(FINANCE_SUMMARY_SQL,[1]);
    assert.equal((await position()).rows[0].cash,18000);
    assert.equal((await position()).rows[0].unmatched,18000);
    const items = JSON.stringify([{ key: "invoice:1",amount: 14300,currency: "PLN" }]);
    const allocate = () => db.query("SELECT sideline_record_receipt('allocate',$1::jsonb,14300,'PLN','bank','fictional allocation','2026-11-30 12:00Z','admin','unmatched')",[items]);
    await assert.rejects(allocate(),/remaining unmatched/);
    await db.exec(`SELECT sideline_record_unmatched_cash('return-excess',1,1,3700,'bank','fictional excess returned','2026-11-30 12:00Z','admin','unmatched');
      SELECT sideline_record_unmatched_cash('return-excess',1,1,3700,'bank','fictional excess returned','2026-11-30 12:00Z','admin','unmatched');`);
    await allocate(); await allocate();
    assert.equal((await position()).rows[0].cash,14300);
    assert.equal((await position()).rows[0].unmatched,0);
    assert.deepEqual((await db.query("SELECT amount_minor,status,receipt_key FROM dues WHERE due_key='invoice:1'")).rows,
      [{ amount_minor: 14300,status: "confirmed",receipt_key: "unmatched" }]);
    assert.deepEqual((await db.query("SELECT kind,amount_minor FROM payment_cash_events ORDER BY operation_key")).rows,
      [{ kind: "refund",amount_minor: -3700 },{ kind: "receipt",amount_minor: 18000 }]);
    await assert.rejects(db.exec("SELECT sideline_record_unmatched_cash('too-late',1,1,100,'bank','fictional return','2026-11-30 12:00Z','admin','unmatched')"),/remaining unmatched/);
  } finally { await db.close(); }
});

test("core scan eligibility and scan rates come from the lock snapshot, not mutable attendance or rates", async () => {
  const db = await matchdayFinanceFixture();
  try {
    await db.exec(`UPDATE matches SET kickoff_at=now()+interval '72 hours' WHERE id=20;
      UPDATE match_availability SET status='out' WHERE player_id=1;
      UPDATE matches SET kickoff_at=now()+interval '12 hours' WHERE id=20;
      SELECT sideline_capture_payment_match(20);
      UPDATE seasons SET multisport_credit_minor=2000;
      INSERT INTO multisport_scans(match_id,player_id,status,credit_minor) VALUES(20,1,'pending',2000);
      SELECT sideline_review_payment_scan(1,true,'admin');`);
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits")).rows,[{ remaining_minor: 1500 }]);
    await db.exec(`UPDATE match_availability SET status='in' WHERE player_id=1;
      SELECT sideline_review_payment_participant(20,'p:1','add','Core member returned after lock','admin')`);
    assert.deepEqual((await db.query("SELECT role,fee_minor FROM payment_participants WHERE player_id=1")).rows,[{ role: "core",fee_minor: 0 }]);
  } finally { await db.close(); }
});
