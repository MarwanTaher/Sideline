import assert from "node:assert/strict";
import test from "node:test";
import { financeFixture, applyPaymentMigration } from "./helpers/finance-fixture";
import { PAYMENT_REMINDER_CANDIDATES_SQL,CLAIM_PAYMENT_REMINDER_SQL } from "../src/lib/payment-reminders-sql";

test("exact credit allocation settles 143 with 135 scan + 8 replacement, preserves 28 and is retry safe", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`
      INSERT INTO multisport_scans(match_id,player_id,credit_minor) VALUES(20,1,13500);
      INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',14286,'2026-12-03',true,now());
      SELECT sideline_publish_invoice(1,4,50000,14,'2026-12-03','test-admin');
      SELECT sideline_publish_invoice(1,4,50000,14,'2026-12-03','test-admin');
    `);
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,[{ amount_minor: 0,status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits WHERE source_key='credit:1'")).rows,[{ remaining_minor: 2800 }]);
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_credit_uses ORDER BY id")).rows,[{ amount_minor: 13500 },{ amount_minor: 800 }]);
    await assert.rejects(db.exec("UPDATE multisport_scans SET status='rejected' WHERE id=1"),/Consumed credit/);
    await assert.rejects(db.exec("UPDATE payment_credit_uses SET amount_minor=1"),/immutable/);
    await applyPaymentMigration(db,"0049_payment_financial_facts.sql");
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits WHERE source_key='credit:1'")).rows,[{ remaining_minor: 2800 }]);
  } finally { await db.close(); }
});

test("receipts require exact whole bills and create cash only once, not from legacy flags", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind,owed_to_player_id)
      VALUES(1,20,2,3600,'replacement',1)`);
    const items = JSON.stringify([{ key: "charge:1",amount: 3600,currency: "PLN" }]);
    const record = (key = "receipt-1",amount = 3600) => db.query(
      "SELECT sideline_record_receipt($1,$2::jsonb,$3,'PLN','bank','fictional ref','2026-11-30 12:00Z','test-admin')",
      [key,items,amount]);
    await assert.rejects(record("bad",2100),/exactly/);
    assert.deepEqual((await db.query("SELECT operation_key FROM payment_cash_events")).rows,[]);
    await record();
    await record();
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_cash_events")).rows,[{ amount_minor: 3600 }]);
    assert.deepEqual((await db.query("SELECT credit_minor FROM season_credits")).rows,[{ credit_minor: 3600 }]);
    await assert.rejects(record("duplicate"),/exactly/);
    await assert.rejects(record("receipt-1",2100),/different receipt/);
    await assert.rejects(db.exec("DELETE FROM payment_cash_events"),/immutable/);
  } finally { await db.close(); }
});

test("a receipt can confirm an unpaid match share, but a verified share cannot be un-marked", async () => {
  const db = await financeFixture();
  try {
    await applyPaymentMigration(db,"0052_receipt_flag_and_extension_override.sql");
    await db.exec(`INSERT INTO matches(id,played_on) VALUES(30,'2026-10-18');
      UPDATE matches SET payments_active=1,total_payment=36 WHERE id=30;
      INSERT INTO match_players(match_id,player_id) VALUES(30,1);
      INSERT INTO payments(match_id,player_id,paid) VALUES(30,1,0);`);
    await db.query("SELECT sideline_record_receipt('share',$1::jsonb,3600,'PLN','bank','fictional ref','2026-11-30 12:00Z','test-admin')",
      [JSON.stringify([{ key: "share:30:p1",amount: 3600,currency: "PLN" }])]);
    assert.deepEqual((await db.query("SELECT status FROM dues WHERE due_key='share:30:p1'")).rows,[{ status: "confirmed" }]);
    await assert.rejects(db.exec("UPDATE payments SET paid=0 WHERE match_id=30"),/linked correction/);
  } finally { await db.close(); }
});

test("partial credit refunds preserve the remainder, are idempotent and cannot silently donate", async () => {
  const db = await financeFixture();
  try {
    await db.exec("INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600)");
    const refund = (amount = 800,donate = false) => db.query(
      "SELECT sideline_refund_credit('refund-1',1,1,$1,$2,'requested early refund','bank','fictional refund','2026-11-30 12:00Z','admin')",
      [amount,donate]);
    await assert.rejects(refund(3700),/balance/);
    await assert.rejects(refund(800,true),/member consent/);
    await refund(); await refund();
    assert.deepEqual((await db.query("SELECT amount_minor FROM payment_cash_events")).rows,[{ amount_minor: -800 }]);
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits")).rows,[{ remaining_minor: 2800 }]);
  } finally { await db.close(); }
});

test("opening cash and facility outflows have linked exact reversals, not destructive corrections", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`
      SELECT sideline_post_cash('opening',1,NULL,'opening',200200,'bank checkpoint','fictional statement','2026-11-30 12:00Z','admin');
      SELECT sideline_post_cash('facility',1,20,'facility',-35000,'bank','fictional venue','2026-11-30 12:00Z','admin');
      SELECT sideline_post_cash('reverse',1,NULL,'reversal',35000,'bank','wrong venue amount','2026-11-30 12:00Z','admin','facility');
    `);
    await assert.rejects(db.exec("SELECT sideline_post_cash('second',1,20,'reversal',35000,'bank','duplicate','2026-11-30 12:00Z','admin','facility')"),/unique/);
    assert.deepEqual((await db.query("SELECT SUM(amount_minor)::int AS cash FROM payment_cash_events")).rows,[{ cash: 200200 }]);
    assert.deepEqual((await db.query("SELECT match_id FROM payment_cash_events WHERE operation_key='reverse'")).rows,[{ match_id: 20 }]);
  } finally { await db.close(); }
});

test("cash checkpoints retain the ledger position at recording, and issued instructions cannot drift", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`ALTER TABLE seasons ADD COLUMN payment_name text,ADD COLUMN payment_account text;
      UPDATE seasons SET payment_name='Fictional group',payment_account='fictional account';
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
        VALUES(1,1,1,'2026-12',14286,'2026-12-03');
      SELECT sideline_post_cash('opening',1,NULL,'opening',200200,'bank checkpoint','fictional statement','2026-11-30 12:00Z','admin');
      SELECT sideline_record_payment_checkpoint('checkpoint',1,200200,'fictional statement','admin');
      SELECT sideline_record_payment_checkpoint('checkpoint',1,200200,'fictional statement','admin');
      SELECT sideline_post_cash('facility',1,20,'facility',-35000,'bank','fictional venue','2026-11-30 12:00Z','admin');
      UPDATE seasons SET payment_name='Different organizer';
      UPDATE season_invoices SET declared_note='request sent' WHERE id=1;`);
    assert.deepEqual((await db.query("SELECT actual_minor-ledger_minor AS difference FROM payment_checkpoints")).rows,[{ difference: 0 }]);
    assert.deepEqual((await db.query("SELECT payment_profile->>'paymentName' AS name FROM dues WHERE due_key='invoice:1'")).rows,[{ name: "Fictional group" }]);
    await assert.rejects(db.exec("SELECT sideline_record_payment_checkpoint('checkpoint',1,1,'fictional statement','admin')"),/different position/);
    await assert.rejects(db.exec("UPDATE dues SET payment_profile='{}'"),/instructions are immutable/);
  } finally { await db.close(); }
});

test("reminders select actionable whole dues only and lease/retry without double claiming", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,declared_paid_at,is_draft,hidden_at) VALUES
      (1,1,1,'2026-12',10000,'2026-12-03',NULL,false,NULL),
      (2,1,2,'2026-12',10000,'2026-12-03',now(),false,NULL),
      (3,1,1,'2027-01',0,'2026-12-03',NULL,false,NULL),
      (4,1,2,'2027-01',10000,'2026-12-03',NULL,true,now());`);
    const candidates = () => db.query<{ due_key: string }>(PAYMENT_REMINDER_CANDIDATES_SQL,["2026-12-03","2026-12-06",7]);
    assert.deepEqual((await candidates()).rows.map((row) => row.due_key),["invoice:1"]);
    assert.equal((await db.query(CLAIM_PAYMENT_REMINDER_SQL,["invoice:1","due",7])).rows.length,1);
    assert.equal((await db.query(CLAIM_PAYMENT_REMINDER_SQL,["invoice:1","due",7])).rows.length,0);
    await db.exec("UPDATE payment_due_reminders SET leased_at=NULL,last_error='fictional transient failure'");
    assert.equal((await db.query(CLAIM_PAYMENT_REMINDER_SQL,["invoice:1","due",7])).rows.length,1);
    await db.exec("UPDATE payment_due_reminders SET leased_at=NULL,sent_at=now()");
    assert.deepEqual((await candidates()).rows,[]);
  } finally { await db.close(); }
});

test("member-consented donations reduce liability once without inventing cash", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      SELECT sideline_donate_member_credit('consent-1',1,1,800,'Fictional member consent','member:1');
      SELECT sideline_donate_member_credit('consent-1',1,1,800,'Fictional member consent','member:1');`);
    assert.deepEqual((await db.query("SELECT remaining_minor FROM sideline_available_credits")).rows,[{ remaining_minor: 2800 }]);
    assert.deepEqual((await db.query("SELECT amount_minor,donation_key,operation_key FROM payment_credit_uses")).rows,
      [{ amount_minor: 800,donation_key: "consent-1",operation_key: null }]);
    assert.deepEqual((await db.query("SELECT 1 FROM payment_cash_events")).rows,[]);
    await assert.rejects(db.exec("SELECT sideline_donate_member_credit('consent-1',1,1,900,'Fictional member consent','member:1')"),/different consent/);
    await assert.rejects(db.exec("SELECT sideline_donate_member_credit('wrong',1,2,100,'Fictional member consent','member:2')"),/balance/);
  } finally { await db.close(); }
});

test("requested refunds are reserved from automatic billing until the member cancels", async () => {
  const db = await financeFixture();
  try {
    await db.exec(`INSERT INTO season_credits(season_id,player_id,match_id,credit_minor) VALUES(1,1,20,3600);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',14286,'2026-12-03',true,now()),
              (2,1,1,'2027-01',17857,'2027-01-03',true,now());
      SELECT sideline_request_member_refund(1,1,false);
      SELECT sideline_publish_invoice(1,4,50000,14,'2026-12-03','admin');`);
    assert.deepEqual((await db.query("SELECT credit_minor FROM season_invoices WHERE id=1")).rows,[{ credit_minor: 0 }]);
    await db.exec(`SELECT sideline_request_member_refund(1,1,true);
      SELECT sideline_publish_invoice(2,5,50000,14,'2027-01-03','admin');`);
    assert.deepEqual((await db.query("SELECT credit_minor FROM season_invoices WHERE id=2")).rows,[{ credit_minor: 3600 }]);
  } finally { await db.close(); }
});
