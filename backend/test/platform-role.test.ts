import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { type Row, assertRejected } from "./support/database.ts";
import { type Shop, createShop } from "./support/fixtures.ts";
import { type Prepared, PlatformDatabase, newHash, prepareBusiness } from "./support/platform.ts";

/** Every right of shop_erp_platform: r select, a insert, w update, d delete. The design has the same list. */
const PLATFORM_GRANTS: Record<string, string> = {
  platform_administrators: "a, r, w(name, setup_completed_at, status, updated_at)",
  platform_audit_logs: "a, r",
  platform_credentials: "a, d, r, w(failed_attempts, locked_until, password_hash, updated_at)",
  platform_refresh_tokens: "a, d, r, w(used_at)",
  platform_sessions: "a, d, r, w(idle_expires_at, revoked_at)",
  platform_setup_tokens: "a, d, r",
  owner_invitations:
    "a, r(business_id, consumed_at, created_at, created_by_id, delivery, expires_at, id, revoked_at, user_id), w(revoked_at)",
  businesses: "a, r, w(status, status_before_suspension, updated_at)",
  users: "a, r",
  business_memberships: "a, r, w(disabled_by_platform_at, status, updated_at)",
  user_credentials: "r(user_id)",
  permissions: "r",
  roles: "a, r",
  role_permissions: "a, r",
  payment_methods: "a, r",
  payment_method_accounts: "a, r",
  expense_categories: "a, r",
  financial_accounts: "a, r(id, kind, tenant_id)",
  audit_logs: "a",
};
/** Tables without forced Row-Level Security. Any other one needs it, also if it has no tenant_id. */
const WITHOUT_RLS = [
  "_prisma_migrations", "business_memberships", "businesses", "owner_invitations", "password_reset_tokens",
  "permissions", "platform_administrators", "platform_audit_logs", "platform_credentials", "platform_refresh_tokens",
  "platform_sessions", "platform_setup_tokens", "refresh_tokens", "sessions", "user_credentials", "users",
];
/** Of administrators only, and closed to the application. */
const PLATFORM_TABLES = [
  "platform_administrators", "platform_audit_logs", "platform_credentials", "platform_refresh_tokens",
  "platform_sessions", "platform_setup_tokens",
];
const DENIED = /permission denied/;

describe("platform role", () => {
  let on: PlatformDatabase;
  let shop: Shop;
  let other: Shop;
  let prepared: Prepared;
  let tables: string[];

  before(async () => {
    on = await PlatformDatabase.create();
    shop = await createShop(on.db);
    other = await createShop(on.db);
    prepared = await prepareBusiness(on);
    tables = (await on.sql<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relkind IN ('r', 'p') AND relnamespace = 'public'::regnamespace ORDER BY 1",
    )).map(({ name }) => name);
  });
  after(() => on?.drop());

  /** Grants on tables and columns, in the notation of the list above. */
  const grants = async (grantee: string): Promise<Record<string, string>> => {
    const rows = await on.sql<{ table: string; rights: string }>(`
      WITH granted AS (
        SELECT c.relname, a.privilege_type AS kind, NULL AS columns, a.grantee, a.is_grantable
          FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace = 'public'::regnamespace
        UNION ALL
        SELECT c.relname, a.privilege_type, string_agg(t.attname, ', ' ORDER BY t.attname), a.grantee, a.is_grantable
          FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid, aclexplode(t.attacl) a
          WHERE c.relnamespace = 'public'::regnamespace GROUP BY 1, 2, 4, 5
      ), named AS (
        SELECT relname, CASE kind WHEN 'SELECT' THEN 'r' WHEN 'INSERT' THEN 'a' WHEN 'UPDATE' THEN 'w' WHEN 'DELETE' THEN 'd' ELSE kind END
          || coalesce('(' || columns || ')', '') || CASE WHEN is_grantable THEN '*' ELSE '' END AS label
        FROM granted WHERE grantee = CASE $1 WHEN 'public' THEN 0 ELSE $1::regrole::oid END
      )
      SELECT relname AS "table", string_agg(label, ', ' ORDER BY label) AS rights FROM named GROUP BY 1`, [grantee]);
    return Object.fromEntries(rows.map(({ table, rights }) => [table, rights]));
  };

  it("has exactly the documented grants, and its login and everybody have none", async () => {
    assert.deepEqual(await grants("shop_erp_platform"), PLATFORM_GRANTS);
    assert.deepEqual(await grants(on.platform.name), {});
    assert.deepEqual(await grants("public"), {});
  });

  it("gives the application only what redeeming an invitation needs", async () => {
    const application = await grants("shop_erp_app");
    assert.equal(application.owner_invitations, "r, w(consumed_at, revoked_at)");
    for (const table of PLATFORM_TABLES) {
      assert.equal(application[table], undefined, table);
      for (const sql of [`SELECT * FROM ${table}`, `INSERT INTO ${table} DEFAULT VALUES`, `DELETE FROM ${table}`]) {
        await assertRejected(on.api.run(shop.tenantId, (s) => s.query(sql)), DENIED);
      }
    }
    await assertRejected(on.api.run(null, (s) => s.query("INSERT INTO owner_invitations DEFAULT VALUES")), DENIED);
    await assertRejected(on.api.run(null, (s) => s.query("DELETE FROM owner_invitations")), DENIED);
  });

  it("leaves the application no way to create a business or an account, and everything else on them", async () => {
    const application = await grants("shop_erp_app");
    assert.equal(application.businesses, "r, w");
    assert.equal(application.users, "r, w");
    assert.equal(application.business_memberships, "a, r, w");
    const business = "INSERT INTO businesses (id, code, name, timezone, currency, updated_at)";
    const user = "INSERT INTO users (id, name, email, updated_at)";
    for (const tenant of [null, shop.tenantId]) {
      for (const sql of [
        `${business} VALUES (gen_random_uuid(), 'SPY', 'Spy', 'Asia/Kolkata', 'INR', now())`,
        `${business} SELECT id, code, name, timezone, currency, now() FROM businesses ON CONFLICT (id) DO UPDATE SET name = 'x'`,
        "INSERT INTO businesses DEFAULT VALUES",
        `${user} VALUES (gen_random_uuid(), 'Spy', 'spy@example.test', now())`,
        `${user} SELECT id, name, email, now() FROM users ON CONFLICT (id) DO UPDATE SET name = 'x'`,
        "INSERT INTO users DEFAULT VALUES",
        // Never granted.
        "DELETE FROM businesses", "DELETE FROM users", "TRUNCATE businesses CASCADE",
      ]) {
        await assertRejected(on.api.run(tenant, (s) => s.query(sql)), DENIED);
      }
    }
    // It reads and changes both as before, and adds an existing account as a member.
    await on.api.run(shop.tenantId, async (s) => {
      await s.update("businesses", shop.tenantId, { phone: "9000000000" });
      await s.update("users", shop.userId, { name: "Renamed" });
      assert.equal((await s.query("SELECT 1 FROM businesses b, users u WHERE b.id = $1 AND u.id = $2", [shop.tenantId, shop.userId])).length, 1);
      await s.insert("business_memberships", {
        tenant_id: shop.tenantId, user_id: other.userId, role_id: shop.roleId, updated_at: new Date(),
      });
    });
  });

  it("is an ordinary role that owns nothing and cannot become another", async () => {
    const roles = await on.sql(`
      SELECT rolname, rolcanlogin, rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication AS special,
        ARRAY(SELECT roleid::regrole::text FROM pg_auth_members WHERE member = r.oid) AS member_of
      FROM pg_roles r WHERE rolname IN ('shop_erp_platform', $1) ORDER BY rolname <> 'shop_erp_platform'`, [on.platform.name]);
    assert.deepEqual(roles, [
      { rolname: "shop_erp_platform", rolcanlogin: false, special: false, member_of: [] },
      { rolname: on.platform.name, rolcanlogin: true, special: false, member_of: ["shop_erp_platform"] },
    ]);
    const owned = await on.sql(
      "SELECT 1 FROM pg_shdepend WHERE deptype = 'o' AND refobjid IN ('shop_erp_platform'::regrole, $1::regrole)", [on.platform.name]);
    assert.deepEqual(owned, []);
    for (const role of ["shop_erp_app", "pg_read_all_data", "postgres", on.api.name]) {
      await assertRejected(on.platform.run(null, (s) => s.query(`SET ROLE ${role}`)), DENIED);
    }
    for (const sql of ["CREATE TABLE public.spy (id int)", "ALTER TABLE businesses DISABLE TRIGGER ALL",
      "ALTER TABLE roles DISABLE ROW LEVEL SECURITY", "SET session_replication_role = replica"]) {
      await assertRejected(on.platform.run(null, (s) => s.query(sql)), /permission denied|must be owner/);
    }
  });

  it("cannot read or change any business record, with no tenant and with a real one", async () => {
    const closed = tables.filter((table) => !(table in PLATFORM_GRANTS));
    // Tables with money, stock and parties, to be sure that the list was read.
    for (const table of ["sales", "purchases", "payments", "account_entries", "customer_ledger_entries", "inventory",
      "products", "customers", "suppliers", "expenses", "sessions", "refresh_tokens", "password_reset_tokens"]) {
      assert.ok(closed.includes(table), table);
    }
    const columns = new Map((await on.sql<{ name: string; column: string }>(`
      SELECT attrelid::regclass::text AS name, attname AS "column" FROM pg_attribute
      WHERE attrelid = ANY ($1::regclass[]) AND attnum = 1`, [closed])).map((row) => [row.name, row.column]));
    for (const tenant of [null, shop.tenantId]) {
      for (const table of closed) {
        const column = columns.get(table)!;
        for (const sql of [`SELECT count(*) FROM ${table}`, `INSERT INTO ${table} DEFAULT VALUES`,
          `UPDATE ${table} SET ${column} = ${column}`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
          await assertRejected(on.platform.run(tenant, (s) => s.query(sql)), DENIED);
        }
      }
    }
  });

  it("deletes only credentials, links and sessions of administrators, and changes nothing that it may only read", async () => {
    const kept = Object.keys(PLATFORM_GRANTS).filter((table) => !/\bd\b/.test(PLATFORM_GRANTS[table]!));
    assert.equal(kept.length, Object.keys(PLATFORM_GRANTS).length - 4);
    for (const table of kept) {
      await assertRejected(on.platform.run(prepared.tenantId, (s) => s.query(`DELETE FROM ${table}`)), DENIED);
    }
    for (const sql of [
      "UPDATE platform_administrators SET role = role",
      "UPDATE platform_administrators SET email = 'x@example.test'",
      "UPDATE platform_sessions SET expires_at = now()",
      "UPDATE platform_sessions SET administrator_id = administrator_id",
      "UPDATE platform_refresh_tokens SET token_hash = token_hash",
      "UPDATE platform_setup_tokens SET expires_at = expires_at",
      "UPDATE users SET email = 'x@example.test'",
      "UPDATE businesses SET first_activated_at = NULL",
      "UPDATE businesses SET name = 'x'",
      "UPDATE business_memberships SET role_id = role_id",
      "UPDATE business_memberships SET user_id = user_id",
      "UPDATE owner_invitations SET consumed_at = now()",
      "UPDATE owner_invitations SET expires_at = now()",
      "UPDATE role_permissions SET role_id = role_id",
      "SELECT password_hash FROM user_credentials",
      "SELECT name, account_number_last4 FROM financial_accounts",
      "SELECT 1 FROM audit_logs",
      "INSERT INTO user_credentials (user_id, password_hash, updated_at) VALUES (gen_random_uuid(), 'x', now())",
    ]) {
      await assertRejected(on.platform.run(prepared.tenantId, (s) => s.query(sql)), DENIED);
    }
  });

  it("cannot read the hash of an invitation, not even of one that it creates", async () => {
    const { tokenHash } = prepared;
    for (const sql of ["SELECT token_hash FROM owner_invitations", "SELECT * FROM owner_invitations",
      `SELECT id FROM owner_invitations WHERE token_hash = '${tokenHash}'`]) {
      await assertRejected(on.platform.run(null, (s) => s.query(sql)), DENIED);
    }
    const user = await on.platform.run(null, (s) => s.insert("users", { name: "X", phone: "9000000077", updated_at: new Date() }));
    await assertRejected(on.platform.run(null, (s) => s.query(`
      INSERT INTO owner_invitations (id, business_id, user_id, token_hash, delivery, expires_at, created_by_id)
      VALUES (gen_random_uuid(), $1, $2, $3, 'EMAIL', now() + interval '1 hour', $4) RETURNING token_hash`,
    [prepared.tenantId, user, newHash(), on.administratorId])), DENIED);

    // Nor does an error tell it.
    await on.platform.run(null, (s) => s.query("UPDATE owner_invitations SET revoked_at = now() WHERE id = $1", [prepared.invitationId]));
    let refused: { message?: string; detail?: string } = {};
    await on.platform.run(null, (s) => s.query(`
      INSERT INTO owner_invitations (id, business_id, user_id, token_hash, delivery, expires_at, created_by_id)
      VALUES (gen_random_uuid(), $1, $2, $3, 'EMAIL', clock_timestamp() + interval '1 hour', $4)`,
    [prepared.tenantId, prepared.userId, tokenHash, on.administratorId])).catch((error: unknown) => { refused = error as Error; });
    assert.match(refused.message ?? "", /owner_invitations_token_hash_key/);
    assert.ok(!`${refused.message} ${refused.detail}`.includes(tokenHash));
  });

  it("sees and changes the configuration only of a business that no owner has activated", async () => {
    const configuration = ["role_permissions", "payment_methods", "payment_method_accounts", "expense_categories", "financial_accounts"];
    const count = (tenant: string | null, table: string) => on.platform.run(tenant, async (s) =>
      (await s.query<{ count: number }>(`SELECT count(id)::int AS count FROM ${table}`))[0]!.count);
    for (const table of configuration) {
      assert.equal(await count(shop.tenantId, table), 0, table);
      assert.equal(await count(null, table), 0, table);
      if (table !== "role_permissions") assert.equal(await count(prepared.tenantId, table), 1, table);
    }
    // The application sees the same rows of the shop, so there was something to hide.
    const [methods] = await on.api.run(shop.tenantId, (s) => s.query("SELECT count(*)::int AS count FROM payment_methods"));
    assert.equal(methods!.count, 1);

    const t = (tenant: string) => ({ tenant_id: tenant, updated_at: new Date() });
    const inserts: [string, (tenant: string) => Row][] = [
      ["roles", (tenant) => ({ ...t(tenant), code: "SPY", name: "Spy" })],
      ["payment_methods", (tenant) => ({ ...t(tenant), name: "Spy", kind: "UPI" })],
      ["expense_categories", (tenant) => ({ ...t(tenant), name: "Spy" })],
      ["financial_accounts", (tenant) => ({ ...t(tenant), name: "Spy", kind: "CASH" })],
    ];
    for (const [table, values] of inserts) {
      // Of an activated business, with its tenant, without one and with that of another business.
      for (const tenant of [shop.tenantId, null, prepared.tenantId]) {
        await assertRejected(on.platform.run(tenant, (s) => s.insert(table, values(shop.tenantId))), /activated|row-level security/);
      }
    }
    const [permission] = await on.sql("INSERT INTO permissions (id, code) VALUES (gen_random_uuid(), 'test:act') RETURNING id");
    const link = (tenant_id: string, role_id: string) => on.platform.run(tenant_id, (s) =>
      s.insert("role_permissions", { tenant_id, role_id, permission_id: permission!.id }));
    await assertRejected(link(shop.tenantId, shop.roleId), /activated|row-level security/);
    await link(prepared.tenantId, prepared.roleId);
  });

  it("is held back by Row-Level Security also where no trigger refuses it first", async () => {
    const t = { tenant_id: shop.tenantId, updated_at: new Date() };
    const [permission] = await on.sql("INSERT INTO permissions (id, code) VALUES (gen_random_uuid(), 'test:policy') RETURNING id");
    const inserts: Record<string, Row> = {
      roles: { ...t, code: "SPY", name: "Spy" },
      role_permissions: { tenant_id: shop.tenantId, role_id: shop.roleId, permission_id: permission!.id },
      payment_methods: { ...t, name: "Spy", kind: "UPI" },
      payment_method_accounts: { ...t, payment_method_id: shop.cashId, financial_account_id: shop.cashAccountId },
      expense_categories: { ...t, name: "Spy" },
      financial_accounts: { ...t, name: "Spy", kind: "CASH" },
    };
    for (const [table, values] of Object.entries(inserts)) {
      await assertRejected(on.db.run(shop.tenantId, async (s) => {
        await s.query("RESET ROLE"); // The change is rolled back with the refused insert.
        await s.query(`ALTER TABLE ${table} DISABLE TRIGGER ${table}_platform_guard`);
        await s.query("SET LOCAL ROLE shop_erp_platform");
        await s.insert(table, values);
      }), /row-level security policy "platform_unactivated_only"/);
      // And with the trigger, it is the trigger that refuses.
      await assertRejected(on.platform.run(shop.tenantId, (s) => s.insert(table, values)), /was activated by its owner/);
    }
  });

  it("adds to the business log only as the platform, and with the time of the database", async () => {
    const entry = (values: Row) => on.platform.run(shop.tenantId, (s) => s.insert("audit_logs", {
      tenant_id: shop.tenantId, action: "platform.business.suspend", entity_type: "business", entity_id: shop.tenantId, ...values,
    }));
    await assertRejected(entry({ user_id: shop.userId }), /row-level security/);
    await assertRejected(entry({ action: "sale.cancel" }), /row-level security/);
    await assertRejected(entry({ tenant_id: other.tenantId }), /row-level security/);
    const id = await entry({ created_at: "2001-01-01" });
    const [row] = await on.sql("SELECT created_at > now() - interval '1 minute' AS recent FROM audit_logs WHERE id = $1", [id]);
    assert.equal(row!.recent, true);
  });

  it("keeps the application from adding an entry in the name of the platform", async () => {
    const entry = (action: string) => on.api.run(shop.tenantId, (s) => s.insert("audit_logs", {
      tenant_id: shop.tenantId, action, entity_type: "business", entity_id: shop.tenantId,
    }));
    for (const action of ["platform.business.suspend", "platform."]) {
      await assertRejected(entry(action), /row-level security/);
    }
    await entry("business.update");
  });
});

describe("platform audit log", () => {
  let on: PlatformDatabase;
  before(async () => { on = await PlatformDatabase.create(); });
  after(() => on?.drop());

  const entry = (values: Row = {}) => on.platform.run(null, (s) => s.insert("platform_audit_logs", {
    actor_type: "ADMINISTRATOR", administrator_id: on.administratorId, action: "platform.test.act", entity_type: "test",
    outcome: "SUCCESS", ...values,
  }));

  it("names exactly the actor that fits its kind", async () => {
    await entry();
    await entry({ actor_type: "OPERATOR", administrator_id: null, operator_name: "Server operator" });
    await entry({ actor_type: "ANONYMOUS", administrator_id: null, outcome: "DENIED" });
    await assertRejected(entry({ administrator_id: null }), /administrator_check/);
    await assertRejected(entry({ actor_type: "ANONYMOUS" }), /administrator_check/);
    await assertRejected(entry({ operator_name: "x" }), /operator_check/);
    await assertRejected(entry({ actor_type: "OPERATOR", administrator_id: null }), /operator_check/);
    await assertRejected(entry({ administrator_id: randomUUID() }), /administrator_id_fkey/);
    await assertRejected(entry({ business_id: randomUUID() }), /business_id_fkey/);
    await assertRejected(entry({ action: "business.suspend" }), /action_check/);
  });

  it("ignores a supplied time", async () => {
    const id = await entry({ created_at: "2001-01-01" });
    const [row] = await on.sql("SELECT created_at > now() - interval '1 minute' AS recent FROM platform_audit_logs WHERE id = $1", [id]);
    assert.equal(row!.recent, true);
  });

  it("is never changed or deleted: refused to both roles, and by a trigger to everybody else", async () => {
    await entry();
    const before = await on.sql("SELECT * FROM platform_audit_logs ORDER BY id");
    for (const sql of ["UPDATE platform_audit_logs SET reason = 'x'", "DELETE FROM platform_audit_logs", "TRUNCATE platform_audit_logs"]) {
      for (const login of [on.platform, on.api]) await assertRejected(login.run(null, (s) => s.query(sql)), DENIED);
      await assertRejected(on.sql(sql), /append-only/);
    }
    assert.deepEqual(await on.sql("SELECT * FROM platform_audit_logs ORDER BY id"), before);
  });

});

describe("platform schema rules", () => {
  let on: PlatformDatabase;
  before(async () => { on = await PlatformDatabase.create(); });
  after(() => on?.drop());

  it("knows every table without forced Row-Level Security", async () => {
    const rows = await on.sql(`SELECT relname FROM pg_class WHERE relkind IN ('r', 'p') AND relnamespace = 'public'::regnamespace
      AND NOT (relrowsecurity AND relforcerowsecurity) ORDER BY 1`);
    assert.deepEqual(rows.map((row) => row.relname), WITHOUT_RLS);
  });

  it("is what staging.sh checks on the server", () => {
    // It would notice a table that only this test knows after it has migrated and with the API stopped.
    const script = readFileSync(new URL("../../deploy/staging/staging.sh", import.meta.url), "utf8");
    const names = (start: string) => {
      const list = script.split(start)[1]?.split(")")[0];
      assert.ok(list, `staging.sh has no list after: ${start}`);
      return [...list.matchAll(/'([a-z_]+)'/g)].map(([, name]) => name);
    };
    assert.deepEqual(names("OR c.relname IN ("), WITHOUT_RLS);
    assert.deepEqual(names("AND c.relname NOT IN ("), Object.keys(PLATFORM_GRANTS).sort());
  });

  it("has no SECURITY DEFINER function and no view", async () => {
    assert.deepEqual(await on.sql(`SELECT proname FROM pg_proc WHERE prosecdef AND pronamespace = 'public'::regnamespace`), []);
    assert.deepEqual(await on.sql(`SELECT relname FROM pg_class WHERE relkind IN ('v', 'm') AND relnamespace = 'public'::regnamespace`), []);
  });

  it("has no other table for the platform than the known ones", async () => {
    const rows = await on.sql("SELECT relname FROM pg_class WHERE relkind = 'r' AND relname LIKE 'platform%' ORDER BY 1");
    assert.deepEqual(rows.map((row) => row.relname), PLATFORM_TABLES);
    const secrets = await on.sql(`SELECT attname FROM pg_attribute WHERE attrelid = 'platform_administrators'::regclass
      AND attname ~ 'password|secret|token|hash|totp'`);
    assert.deepEqual(secrets, []);
  });

  it("keeps the email of an administrator unique in lower case, and the completed setup", async () => {
    const add = (email: string) => on.platform.run(null, (s) =>
      s.insert("platform_administrators", { name: "A", email, updated_at: new Date() }));
    await assertRejected(add("Mixed@example.test"), /email_lower_check/);
    await assertRejected(add("operator@example.test"), /email_key/);
    const [added] = await on.sql("SELECT role, status, setup_completed_at FROM platform_administrators WHERE id = $1", [on.administratorId]);
    assert.deepEqual(added, { role: "PLATFORM_SUPER_ADMIN", status: "PENDING", setup_completed_at: null });
    const set = (values: Row) => on.platform.run(null, (s) => s.update("platform_administrators", on.administratorId, values));
    await set({ setup_completed_at: new Date(), status: "ACTIVE" });
    await assertRejected(set({ setup_completed_at: null }), /never cleared/);
    await set({ setup_completed_at: "2001-01-01" });
    const [row] = await on.sql("SELECT setup_completed_at > now() - interval '1 minute' AS recent FROM platform_administrators WHERE id = $1", [on.administratorId]);
    assert.equal(row!.recent, true);
  });

  it("does not make an administrator a user of any business", async () => {
    const [shared] = await on.sql("INSERT INTO users (id, name, email, updated_at) VALUES (gen_random_uuid(), 'Same person', 'operator@example.test', now()) RETURNING id");
    assert.notEqual(shared!.id, on.administratorId);
    assert.deepEqual(await on.sql("SELECT 1 FROM business_memberships WHERE user_id IN ($1, $2)", [shared!.id, on.administratorId]), []);
  });
});
