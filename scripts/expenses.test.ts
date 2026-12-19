import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { localDay, summarize } from '../lib/cash-outflows';

test('petty cash is counted only after verification and excludes returned money', () => {
  assert.deepEqual(
    summarize([
      { source: 'MANUAL', amount: 30000, expenseAmount: 30000, returned: 0 },
      { source: 'PETTY_CASH', amount: 10000, expenseAmount: 8000, returned: 2000 },
      { source: 'PETTY_CASH', amount: 5000, expenseAmount: null, returned: 0 },
      { source: 'PETTY_CASH', amount: 1000, expenseAmount: 0, returned: 1000 },
    ]),
    { paid: 46000, expenses: 38000, pending: 5000, returned: 3000 }
  );
});

test('payment date uses Tanzania time across month boundaries', () => {
  assert.equal(localDay(new Date('2026-01-31T22:00:00Z')), '2026-02-01');
});

test(
  'backfill includes paid petty cash once, excludes other requests and uses payment date',
  {
    skip: !process.env.EXPENSE_TEST_DATABASE_URL,
  },
  async () => {
    const db = new Client(process.env.EXPENSE_TEST_DATABASE_URL);
    assert.ok(['127.0.0.1', 'localhost', '::1'].includes(db.host));
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`
     CREATE SCHEMA expense_test;
     SET LOCAL search_path TO expense_test;
     CREATE TABLE users(id uuid PRIMARY KEY);
     INSERT INTO users VALUES(gen_random_uuid());
     CREATE TABLE staff_requests AS
     SELECT gen_random_uuid() AS id,kind,status,'Staff' AS requester,'Trip' AS purpose,10000 AS amount,
       'CASH' AS method,kind||status AS reference,
       jsonb_build_array(jsonb_build_object('action','PAY','at','2026-01-31T22:00:00Z','actor',u.id,'name','Accounts')) AS history
     FROM users u CROSS JOIN unnest(ARRAY['PETTY_CASH','LOAN','SALARY_ADVANCE','PAYMENT','LEAVE']) AS kind
     CROSS JOIN unnest(ARRAY['FINANCE','READY','DISBURSED','RECEIVED','REJECTED']) AS status;
     ALTER TABLE staff_requests ADD PRIMARY KEY(id);
   `);
      const sql = readFileSync('prisma/migrations/202612190003_expenses/migration.sql', 'utf8');
      await db.query(sql.replace(/^BEGIN;/, '').replace(/COMMIT;\s*$/, ''));
      const rows = await db.query(
        "SELECT reference FROM cash_outflows WHERE paid_on='2026-02-01' AND expense_amount IS NULL ORDER BY reference"
      );
      assert.deepEqual(
        rows.rows.map((r) => r.reference),
        ['PETTY_CASHDISBURSED', 'PETTY_CASHRECEIVED']
      );
      assert.equal((await db.query('SELECT * FROM cash_outflows')).rowCount, 2);
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  }
);
