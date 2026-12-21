import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const url = process.env.STAFF_TEST_DATABASE_URL;
test(
  'revocation archives only alerts that lose their final grant, including pre-migration alerts',
  { skip: !url },
  async () => {
    const db = new Client(url);
    assert.ok(['127.0.0.1', 'localhost', '::1'].includes(db.host));
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`
 CREATE SCHEMA staff_alert_test;
 SET LOCAL search_path TO staff_alert_test;
 CREATE TABLE user_roles(user_id uuid,role_id uuid);
 CREATE TABLE role_permissions(role_id uuid,permission_id uuid);
 CREATE TABLE permissions(id uuid,code text);
 CREATE TABLE staff_requests(id uuid,owner uuid,status text);
 CREATE TABLE notifications(user_id uuid,entity_id text,entity_type text,metadata jsonb,archived_at timestamptz);
 INSERT INTO permissions VALUES(gen_random_uuid(),'hr.leave');
 INSERT INTO staff_requests VALUES(gen_random_uuid(),gen_random_uuid(),'HR');
 INSERT INTO role_permissions SELECT gen_random_uuid(),id FROM permissions CROSS JOIN generate_series(1,2);
 WITH reviewer AS (SELECT gen_random_uuid() AS id)
 INSERT INTO user_roles SELECT reviewer.id,r.role_id FROM reviewer CROSS JOIN role_permissions r;
 INSERT INTO notifications SELECT DISTINCT user_id,s.id::text,'StaffRequest',NULL::jsonb,NULL::timestamptz FROM user_roles CROSS JOIN staff_requests s;
 INSERT INTO notifications SELECT owner,id::text,'StaffRequest',NULL::jsonb,NULL::timestamptz FROM staff_requests;
 INSERT INTO notifications SELECT DISTINCT user_id,'different entity','Shipment',NULL::jsonb,NULL::timestamptz FROM user_roles;
 `);
      const migration = readFileSync(
        'prisma/migrations/202612210001_staff_alert_access/migration.sql',
        'utf8'
      );
      await db.query(migration.replace(/^BEGIN;/, '').replace(/COMMIT;\s*$/, ''));
      async function check(expected: number) {
        await db.query('SET CONSTRAINTS ALL IMMEDIATE');
        assert.equal(
          (await db.query('SELECT count(*)::int n FROM notifications WHERE archived_at IS NULL')).rows[0].n,
          expected
        );
        await db.query('SET CONSTRAINTS ALL DEFERRED');
      }
      await check(3);
      await db.query('DELETE FROM user_roles WHERE role_id=(SELECT role_id FROM user_roles LIMIT 1)');
      await check(3);
      await db.query(
        'WITH old AS (DELETE FROM role_permissions RETURNING *) INSERT INTO role_permissions SELECT * FROM old'
      );
      await check(3);
      await db.query('DELETE FROM role_permissions');
      await check(2);
      assert.equal(
        (
          await db.query(
            "SELECT metadata->>'requiredPermission' AS code FROM notifications WHERE archived_at IS NOT NULL"
          )
        ).rows[0].code,
        'hr.leave'
      );
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  }
);
