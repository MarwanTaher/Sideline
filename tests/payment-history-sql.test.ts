import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ledgerDb } from "./helpers/ledger-fixture";
import { CONFIRM_INVOICE_SQL, REALLOCATE_CREDIT_SQL } from "../src/lib/season-billing-sql";
import { PLAYER_CHARGES_SQL } from "../src/lib/season-fund-sql";

async function fixture() {
  const db = await ledgerDb(`
    INSERT INTO players VALUES(1,'Fictional core'),(2,'Fictional extra');
    INSERT INTO seasons VALUES(1,true,NULL,10000);
    INSERT INTO matches(id,played_on,season_id) VALUES(20,'2026-12-06',1);
    INSERT INTO matches(id,played_on,payments_active,total_payment) VALUES(10,'2026-12-01',1,100);
    INSERT INTO match_players VALUES(10,1),(10,2);
  `);
  try {
    const sql = readFileSync(new URL("../drizzle/0048_payment_history_guards.sql", import.meta.url), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) if (statement.trim()) await db.query(statement);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

test("credit-settled invoices stay in history; drafts remain invisible", async () => {
  const db = await fixture();
  try {
    await db.exec(`
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,credit_minor,due_date)
        VALUES(1,1,1,'2026-12',14286,14300,'2026-12-03');
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,credit_minor,due_date,is_draft,hidden_at)
        VALUES(2,1,2,'2026-12',14286,14300,'2026-12-03',true,now());
    `);
    assert.deepEqual((await db.query("SELECT due_key,status,amount_minor FROM dues WHERE source='season_invoice'")).rows,
      [{ due_key: "invoice:1", status: "confirmed", amount_minor: 0 }]);
    await assert.rejects(db.exec("DELETE FROM season_invoices WHERE id=1"), /reviewed correction/);
    await assert.rejects(db.exec("UPDATE season_invoices SET hidden_at=now() WHERE id=1"), /locked/);
    await db.exec("DELETE FROM season_invoices WHERE id=2");
  } finally { await db.close(); }
});

test("paid charges and dependent histories cannot be erased, repriced or reclassified", async () => {
  const db = await fixture();
  try {
    await db.exec(`INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind,paid_at)
      VALUES(1,20,2,3600,'extra',now())`);
    for (const sql of [
      "DELETE FROM guest_charges WHERE id=1",
      "UPDATE guest_charges SET amount_minor=4000 WHERE id=1",
      "UPDATE guest_charges SET kind='replacement',owed_to_player_id=1 WHERE id=1",
      "UPDATE guest_charges SET paid_at=NULL WHERE id=1",
      "DELETE FROM matches WHERE id=20",
      "DELETE FROM dues WHERE due_key='charge:1'",
    ]) await assert.rejects(db.exec(sql), /locked|cannot be deleted/);
    assert.equal((await db.query<{ amount_minor: number }>("SELECT amount_minor FROM fund_entries WHERE entry_key='fee:1'")).rows[0].amount_minor,3600);
    await db.exec("UPDATE guest_charges SET scan_credit_minor=1500 WHERE id=1");
    assert.equal((await db.query<{ amount_minor: number }>("SELECT amount_minor FROM dues WHERE due_key='charge:1'")).rows[0].amount_minor,3600,
      "late scan does not rewrite the recorded payment");
  } finally { await db.close(); }
});

test("a cutover cannot change an existing replacement's destination; future-only changes remain possible", async () => {
  const db = await fixture();
  try {
    await db.exec(`INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind,owed_to_player_id,paid_at)
      VALUES(1,20,2,3600,'replacement',1,now())`);
    await assert.rejects(db.exec("UPDATE seasons SET new_rules_from='2026-12-01'"), /cutover would change/);
    await db.exec("UPDATE seasons SET new_rules_from='2027-01-01'");
    assert.equal((await db.query<{ payee: string }>("SELECT payee FROM dues WHERE due_key='charge:1'")).rows[0].payee,"player");
    await assert.rejects(db.exec("UPDATE seasons SET subscription_enabled=false"), /payment models/);
  } finally { await db.close(); }
});

test("new-rules host replacing their own core place still owes the group for their guest", async () => {
  const db = await fixture();
  try {
    await db.exec(`
      CREATE TABLE multisport_scans(match_id integer,player_id integer,settled_at timestamptz,settled_as text);
      UPDATE seasons SET new_rules_from='2026-12-01';
      INSERT INTO match_guests(id,match_id,name,host_player_id,paid,status) VALUES(1,20,'Fictional guest',1,0,'approved');
      INSERT INTO guest_charges(id,match_id,guest_id,amount_minor,kind,owed_to_player_id)
        VALUES(1,20,1,3600,'replacement',1);
      INSERT INTO matches(id,played_on,season_id) VALUES(21,'2026-11-29',1);
      INSERT INTO match_guests(id,match_id,name,host_player_id,paid,status) VALUES(2,21,'Fictional old guest',1,0,'approved');
      INSERT INTO guest_charges(id,match_id,guest_id,amount_minor,kind,owed_to_player_id)
        VALUES(2,21,2,3600,'replacement',1);
    `);
    assert.deepEqual((await db.query("SELECT payer_player_id,payee,amount_minor FROM dues WHERE due_key='charge:1'")).rows,
      [{ payer_player_id: 1, payee: "group", amount_minor: 3600 }]);
    assert.deepEqual((await db.query<{ id: number }>(PLAYER_CHARGES_SQL,[1,null,false])).rows.map((row) => row.id),[1],
      "player charge and refund reads include the new group debt but exclude legacy self-payment");
  } finally { await db.close(); }
});

test("selected-bill declarations are exact, atomic, payer-checked and amount-checked", async () => {
  const db = await fixture();
  try {
    await db.exec(`
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,due_date)
        VALUES(1,1,1,'2026-12',14286,'2026-12-03'),(2,1,1,'2027-01',14286,'2027-01-03');
      INSERT INTO guest_charges(id,match_id,player_id,amount_minor,kind) VALUES(1,20,1,3600,'extra');
    `);
    const items = [{ key: "invoice:1", amount: 14300, currency: "PLN" },{ key: "charge:1", amount: 3600, currency: "PLN" }];
    const declare = (player: number, selection = items, undo = false) =>
      db.query<{ changed: number }>("SELECT sideline_declare_selected_dues($1,$2::jsonb,$3,'reference') AS changed",[player,JSON.stringify(selection),undo]);
    await assert.rejects(declare(2), /selected bill changed/);
    await assert.rejects(declare(1,[items[0],{ ...items[1], amount: 2100 }]), /selected bill changed/);
    assert.equal((await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM dues WHERE status='declared'")).rows[0].n,0);
    assert.equal((await declare(1)).rows[0].changed,2);
    assert.equal((await declare(1)).rows[0].changed,0,"repeat does not alter the declaration");
    assert.equal((await db.query<{ status: string }>("SELECT status FROM dues WHERE due_key='invoice:2'")).rows[0].status,"open",
      "another invoice in the same season is not implicitly declared");
    await assert.rejects(db.exec("UPDATE guest_charges SET scan_credit_minor=1500 WHERE id=1"), /already declared sent/);
    assert.equal((await declare(1,items,true)).rows[0].changed,2);
    await db.exec("UPDATE guest_charges SET scan_credit_minor=1500 WHERE id=1");
    await assert.rejects(declare(1), /selected bill changed/);
  } finally { await db.close(); }
});

test("receipt confirmation is idempotent and excludes drafts, hidden, settled and missing invoices", async () => {
  const db = await fixture();
  try {
    await db.exec(`
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,credit_minor,due_date,is_draft,hidden_at,paid_at) VALUES
        (1,1,1,'2026-12',14286,0,'2026-12-03',false,NULL,'2026-12-01 10:00:00+00'),
        (2,1,1,'2027-01',14286,0,'2027-01-03',true,now(),NULL),
        (3,1,1,'2027-02',14286,14300,'2027-02-03',false,NULL,NULL),
        (4,1,1,'2027-03',14286,0,'2027-03-03',false,now(),NULL);
    `);
    const before = (await db.query("SELECT paid_at FROM season_invoices WHERE id=1")).rows;
    await db.query(CONFIRM_INVOICE_SQL,[1]);
    await db.query(CONFIRM_INVOICE_SQL,[1]);
    assert.deepEqual((await db.query("SELECT paid_at FROM season_invoices WHERE id=1")).rows,before);
    for (const id of [2,3,4,999]) {
      assert.equal((await db.query(CONFIRM_INVOICE_SQL,[id])).rows.length,0);
    }
    await db.exec("SELECT sideline_sync_dues(NULL,1); SELECT sideline_sync_dues(NULL,3)");
    const migration = readFileSync(new URL("../drizzle/0048_payment_history_guards.sql", import.meta.url), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) if (statement.trim()) await db.query(statement);
    assert.deepEqual((await db.query("SELECT paid_at FROM season_invoices WHERE id=1")).rows,before,
      "reapplying the follow-up preserves settled history");
  } finally { await db.close(); }
});

test("publishing a draft can allocate full credit and settle it atomically", async () => {
  const db = await fixture();
  try {
    await db.exec(`
      CREATE TABLE multisport_scans(id integer PRIMARY KEY,player_id integer,credit_minor integer,
        status text,applied_invoice_id integer,settled_at timestamptz);
      CREATE TABLE season_credits(id integer PRIMARY KEY,season_id integer,player_id integer,
        credit_minor integer,applied_invoice_id integer,settled_at timestamptz);
      INSERT INTO multisport_scans VALUES(1,1,1500,'approved',NULL,NULL),(2,1,1500,'approved',NULL,NULL);
      INSERT INTO season_invoices(id,season_id,player_id,period,gross_minor,credit_minor,due_date,is_draft,hidden_at)
        VALUES(1,1,1,'2026-12',3000,0,'2026-12-03',true,now());
      BEGIN;
      UPDATE season_invoices SET is_draft=false,hidden_at=NULL WHERE id=1;
    `);
    for (const statement of REALLOCATE_CREDIT_SQL) await db.query(statement,[1]);
    await db.exec("COMMIT");
    assert.deepEqual((await db.query("SELECT amount_minor,status FROM dues WHERE due_key='invoice:1'")).rows,
      [{ amount_minor: 0, status: "confirmed" }]);
    assert.deepEqual((await db.query("SELECT applied_invoice_id FROM multisport_scans ORDER BY id")).rows,
      [{ applied_invoice_id: 1 },{ applied_invoice_id: 1 }]);
  } finally { await db.close(); }
});

test("settled normal-match price and recorded adjustments are protected", async () => {
  const db = await fixture();
  try {
    await db.exec("INSERT INTO payments(match_id,player_id,paid) VALUES(10,1,1)");
    await assert.rejects(db.exec("UPDATE matches SET total_payment=120 WHERE id=10"), /price, currency and season/);
    await assert.rejects(db.exec("UPDATE matches SET payment_currency='EUR' WHERE id=10"), /price, currency and season/);
    await assert.rejects(db.exec("UPDATE payments SET paid=0 WHERE match_id=10 AND player_id=1"), /history is locked/);
    await db.exec("UPDATE matches SET payments_active=0 WHERE id=10");
    assert.equal((await db.query<{ status: string }>("SELECT status FROM dues WHERE due_key='share:10:p1'")).rows[0].status,
      "confirmed","closing collection preserves paid history");
    await db.exec("INSERT INTO fund_adjustments(season_id,amount_minor,note) VALUES(1,500,'Fictional opening correction')");
    await assert.rejects(db.exec("DELETE FROM fund_adjustments"), /reversing adjustment/);
  } finally { await db.close(); }
});
