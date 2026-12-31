import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { type Row, databaseUrl, withServer } from "./support/database.ts";

describe("migration that adds the platform foundation", () => {
  const folder = new URL("../prisma/migrations/", import.meta.url);
  const sql = (name: string) => readFileSync(new URL(`${name}/migration.sql`, folder), "utf8");
  const NAME = "20261231000000_platform_foundation";
  const database = `shop_erp_test_${randomUUID().replaceAll("-", "")}`;
  const owner = `${database}_owner`;
  let pool: pg.Pool;

  before(async () => {
    await withServer(async (client) => {
      // As on a server: not a superuser, and it may not create roles.
      await client.query(`CREATE ROLE ${owner} NOCREATEROLE`);
      await client.query(`CREATE DATABASE ${database} OWNER ${owner}`);
    });
    pool = new pg.Pool({ connectionString: databaseUrl(database), max: 1 });
    await pool.query(`SET ROLE ${owner}`);
    for (const name of readdirSync(folder).filter((name) => /^\d/.test(name) && name < NAME).sort()) await pool.query(sql(name));
  });
  after(async () => {
    await pool?.end();
    await withServer(async (client) => {
      await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await client.query(`DROP ROLE ${owner}`);
    });
  });

  const rows = async <T extends Row = Row>(text: string) => (await pool.query<T>(text)).rows;
  /** Every right that the application has on the tables there are. */
  const applicationGrants = (tables: string[]) => rows<{ table_name: string; privilege_type: string }>(`
    SELECT table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee = 'shop_erp_app' AND table_name IN (${tables.map((t) => `'${t}'`).join(", ")}) ORDER BY 1, 2`);

  it("keeps every business, user and membership, and counts existing businesses as activated", async () => {
    await pool.query(`
      INSERT INTO businesses (id, code, name, timezone, currency, status, created_at, updated_at) VALUES
        ('11111111-1111-4111-8111-111111111111', 'OPEN', 'Open', 'Asia/Kolkata', 'INR', 'ACTIVE', '2026-01-02', now()),
        ('22222222-2222-4222-8222-222222222222', 'CLOSED', 'Closed', 'Asia/Kolkata', 'INR', 'INACTIVE', '2026-03-04', now());
      SELECT set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', false);
      INSERT INTO roles (id, tenant_id, code, name, updated_at)
        VALUES ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'BUSINESS_OWNER', 'Owner', now());
      INSERT INTO users (id, name, email, updated_at)
        VALUES ('44444444-4444-4444-8444-444444444444', 'Owner', 'owner@example.test', now());
      INSERT INTO business_memberships (id, tenant_id, user_id, role_id, status, updated_at) VALUES
        (gen_random_uuid(), '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444',
         '33333333-3333-4333-8333-333333333333', 'INACTIVE', now())`);
    const data = () => Promise.all([
      rows("SELECT to_jsonb(b) - '{first_activated_at,status_before_suspension}'::text[] AS row FROM businesses b ORDER BY code"),
      rows("SELECT to_jsonb(u) - 'email_verified_at' AS row FROM users u"),
      rows("SELECT to_jsonb(m) - 'disabled_by_platform_at' AS row FROM business_memberships m"),
      rows("SELECT to_jsonb(r) AS row FROM roles r"),
    ]);
    const tables = (await rows<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace")).map(({ name }) => name);
    const [dataBefore, grantsBefore] = [await data(), await applicationGrants(tables)];
    assert.ok(grantsBefore.length > 50);

    await pool.query(sql(NAME));

    assert.deepEqual(await data(), dataBefore);
    // Of the rights of the application, exactly these two are gone (NF-04).
    const revoked = grantsBefore.filter(({ table_name, privilege_type }) =>
      ["businesses", "users"].includes(table_name) && privilege_type === "INSERT");
    assert.equal(revoked.length, 2);
    assert.deepEqual(await applicationGrants(tables), grantsBefore.filter((grant) => !revoked.includes(grant)));
    assert.deepEqual(await rows("SELECT code, status, first_activated_at = created_at AS activated, status_before_suspension AS before FROM businesses ORDER BY code"), [
      { code: "CLOSED", status: "INACTIVE", activated: true, before: null },
      { code: "OPEN", status: "ACTIVE", activated: true, before: null },
    ]);
  });

  it("counts a business that is created without the platform as activated", async () => {
    // The columns of the SQL in the runbook.
    const { rows: [row] } = await pool.query(`INSERT INTO businesses (id, code, name, timezone, currency, updated_at)
      VALUES (gen_random_uuid(), 'STAGING', 'Demo', 'Asia/Kolkata', 'INR', now()) RETURNING first_activated_at IS NOT NULL AS activated`);
    assert.equal(row.activated, true);
  });

  it("applies its rules to the schema owner too", async () => {
    await assert.rejects(pool.query("UPDATE businesses SET first_activated_at = now() WHERE code = 'OPEN'"), /permanent/);
    await assert.rejects(pool.query("DELETE FROM platform_audit_logs"), /append-only/);
    await assert.rejects(pool.query("TRUNCATE platform_audit_logs"), /append-only/);
  });
});
