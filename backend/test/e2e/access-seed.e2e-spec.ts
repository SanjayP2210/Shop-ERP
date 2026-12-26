import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { DEFAULT_ROLES, PERMISSIONS, type RoleCode } from "../../src/modules/access/permission-catalogue.ts";
import { TestDatabase, databaseUrl, withServer } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";
import { runSeed } from "../support/seed.ts";

const TOTAL = Object.keys(PERMISSIONS).length;
const defaults = (role: RoleCode) => [...DEFAULT_ROLES[role].permissions].sort();
const DEFAULTS = {
  BUSINESS_OWNER: defaults("BUSINESS_OWNER"),
  BUSINESS_ADMIN: defaults("BUSINESS_ADMIN"),
  STAFF: defaults("STAFF"),
  // Every shop of createShop has this role of its own.
  owner: [],
};

describe("access seed", () => {
  let db: TestDatabase;
  let role: string;
  let url: string;
  let a: Shop;
  let b: Shop;
  const sql = (text: string, values: unknown[] = []) => db.pool.query(text, values);
  const seed = () => runSeed(url);

  /** The permissions of each role of a business. */
  const roles = async ({ tenantId }: Shop): Promise<Record<string, string[]>> => {
    const { rows } = await sql(
      `SELECT r.code, array_remove(array_agg(p.code::text ORDER BY p.code COLLATE "C"), NULL) AS permissions
       FROM roles r
       LEFT JOIN role_permissions rp ON rp.role_id = r.id AND rp.tenant_id = r.tenant_id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       WHERE r.tenant_id = $1 GROUP BY r.code`,
      [tenantId],
    );
    return Object.fromEntries(rows.map((row) => [row.code, row.permissions]));
  };
  const grant = (shop: Shop, roleCode: string, permission: string) =>
    sql(
      `INSERT INTO role_permissions (id, tenant_id, role_id, permission_id)
       SELECT $1, r.tenant_id, r.id, p.id FROM roles r, permissions p
       WHERE r.tenant_id = $2 AND r.code = $3 AND p.code = $4`,
      [randomUUID(), shop.tenantId, roleCode, permission],
    );
  const revoke = (shop: Shop, roleCode: string, permission: string) =>
    sql(
      `DELETE FROM role_permissions rp USING roles r, permissions p
       WHERE r.id = rp.role_id AND p.id = rp.permission_id AND r.tenant_id = $1 AND r.code = $2 AND p.code = $3`,
      [shop.tenantId, roleCode, permission],
    );
  /** Every row, with its ID and times. */
  const snapshot = async () => ({
    permissions: (await sql("SELECT * FROM permissions ORDER BY id")).rows,
    roles: (await sql("SELECT * FROM roles ORDER BY id")).rows,
    assigned: (await sql("SELECT * FROM role_permissions ORDER BY id")).rows,
  });

  beforeAll(async () => {
    db = await TestDatabase.create();
    // The tests connect as a superuser, whom Row-Level Security does not concern. The owner of a
    // production schema need not be one, so the seed runs as an ordinary role that owns the tables.
    role = `${db.name}_owner`;
    const password = randomUUID();
    await withServer((client) => client.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`));
    for (const table of [
      ...["businesses", "permissions", "roles", "role_permissions", "payment_methods"],
      ...["financial_accounts", "payment_method_accounts", "expense_categories"],
    ]) {
      await sql(`ALTER TABLE ${table} OWNER TO ${role}`);
    }
    const owner = new URL(databaseUrl(db.name));
    owner.username = role;
    owner.password = password;
    url = owner.toString();
  });
  afterAll(async () => {
    await db?.drop();
    await withServer((client) => client.query(`DROP ROLE ${role}`));
  });
  beforeEach(async () => {
    await sql("TRUNCATE permissions, role_permissions");
    a = await createShop(db);
    b = await createShop(db);
  });

  it("creates the catalogue and the default roles of every business", async () => {
    expect(await seed()).toMatchObject({ permissionsCreated: TOTAL, rolesCreated: 6 });
    const { rows } = await sql("SELECT code, description FROM permissions");
    expect(Object.fromEntries(rows.map((row) => [row.code, row.description]))).toEqual(PERMISSIONS);
    expect(await roles(a)).toEqual(DEFAULTS);
    expect(await roles(b)).toEqual(DEFAULTS);
  });

  it("changes nothing when it is repeated", async () => {
    await seed();
    const before = await snapshot();
    expect(await seed()).toMatchObject({ permissionsCreated: 0, rolesCreated: 0, permissionsAssigned: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it("creates everything once when it runs twice at the same time", async () => {
    const results = await Promise.all([seed(), seed()]);
    expect(results.map((r) => r.permissionsCreated).sort((x, y) => x - y)).toEqual([0, TOTAL]);
    expect(await roles(a)).toEqual(DEFAULTS);
    expect((await sql("SELECT count(*)::int AS count FROM permissions")).rows).toEqual([{ count: TOTAL }]);
  });

  it("keeps custom permissions, descriptions and roles", async () => {
    await sql("INSERT INTO permissions (id, code, description) VALUES ($1, 'loyalty:manage', 'Custom')", [
      randomUUID(),
    ]);
    await sql("INSERT INTO permissions (id, code, description) VALUES ($1, 'sales:view', 'Reworded')", [randomUUID()]);
    await grant(a, "owner", "loyalty:manage");
    await grant(a, "owner", "sales:view");
    const before = await snapshot();

    expect(await seed()).toMatchObject({ permissionsCreated: TOTAL - 1 });
    const after = await snapshot();
    expect(after.permissions).toEqual(expect.arrayContaining(before.permissions));
    expect(after.assigned).toEqual(expect.arrayContaining(before.assigned));
    expect(await roles(a)).toEqual({ ...DEFAULTS, owner: ["loyalty:manage", "sales:view"] });
    expect(await roles(b)).toEqual(DEFAULTS);
  });

  it("keeps what one business changed for its admins and staff, and does not apply it to others", async () => {
    await seed();
    await revoke(a, "STAFF", "sales:create");
    await grant(a, "STAFF", "sales:cancel");
    await revoke(a, "BUSINESS_ADMIN", "payments:reverse");
    await sql("UPDATE roles SET name = 'Counter', status = 'INACTIVE' WHERE tenant_id = $1 AND code = 'STAFF'", [
      a.tenantId,
    ]);
    const before = await snapshot();

    await seed();
    expect(await snapshot()).toEqual(before);
    const changed = await roles(a);
    expect(changed.STAFF).toContain("sales:cancel");
    expect(changed.STAFF).not.toContain("sales:create");
    expect(changed.BUSINESS_ADMIN).not.toContain("payments:reverse");
    expect(await roles(b)).toEqual(DEFAULTS);
  });

  it("gives a permission that is new in the catalogue to the roles meant to have it", async () => {
    await seed();
    await revoke(a, "STAFF", "sales:create");
    // As if these two had not existed in the previous release.
    const added = ["inventory:view", "ownership:transfer"];
    await sql(
      "DELETE FROM role_permissions rp USING permissions p WHERE p.id = rp.permission_id AND p.code = ANY ($1)",
      [added],
    );
    await sql("DELETE FROM permissions WHERE code = ANY ($1)", [added]);

    expect(await seed()).toMatchObject({ permissionsCreated: 2 });
    expect(await roles(a)).toEqual({ ...DEFAULTS, STAFF: DEFAULTS.STAFF.filter((code) => code !== "sales:create") });
    expect(await roles(b)).toEqual(DEFAULTS);
  });

  it("restores the full access of the owner", async () => {
    await seed();
    await revoke(a, "BUSINESS_OWNER", "ownership:transfer");
    await revoke(a, "BUSINESS_OWNER", "sales:view");
    expect(await seed()).toMatchObject({ permissionsAssigned: 2 });
    expect(await roles(a)).toEqual(DEFAULTS);
  });

  it("completes a business that was created later", async () => {
    await seed();
    const later = await createShop(db);
    expect(await seed()).toMatchObject({ permissionsCreated: 0, rolesCreated: 3 });
    expect(await roles(later)).toEqual(DEFAULTS);
  });

  describe("migration that lets existing staff confirm sales", () => {
    const APPROVED = ["sales:update", "sales:confirm"];
    /** Runs the migration as the owner of the schema, as a deployment does. */
    const migrate = async () => {
      const file = "prisma/migrations/20261224000400_staff_sales_confirmation/migration.sql";
      const client = new pg.Client({ connectionString: url });
      await client.connect();
      try {
        await client.query(await readFile(file, "utf8"));
      } finally {
        await client.end();
      }
    };

    /** Both shops as the previous release left them: seeded, before staff had these permissions. */
    beforeEach(async () => {
      await seed();
      for (const shop of [a, b]) for (const code of APPROVED) await revoke(shop, "STAFF", code);
      await sql(
        "DELETE FROM role_permissions rp USING permissions p WHERE p.id = rp.permission_id AND p.code = 'sales:authorize-discount'",
      );
      await sql("DELETE FROM permissions WHERE code = 'sales:authorize-discount'");
    });

    it("is needed, because the seed leaves existing roles alone", async () => {
      await seed();
      expect((await roles(a)).STAFF).toEqual(DEFAULTS.STAFF.filter((code) => !APPROVED.includes(code)));
    });

    it("brings every business to the new defaults, together with the seed", async () => {
      await migrate();
      expect(await seed()).toMatchObject({ permissionsCreated: 1, rolesCreated: 0 });
      expect(await roles(a)).toEqual(DEFAULTS);
      expect(await roles(b)).toEqual(DEFAULTS);
    });

    it("only adds the two permissions, and only to staff", async () => {
      await revoke(a, "STAFF", "customers:create");
      await grant(a, "STAFF", "purchases:create");
      await grant(a, "STAFF", "sales:confirm");
      await revoke(a, "BUSINESS_ADMIN", "sales:confirm");
      await grant(a, "owner", "sales:view");
      const [before, rows] = [await roles(a), await snapshot()];

      await migrate();
      expect(await roles(a)).toEqual({ ...before, STAFF: [...before.STAFF!, "sales:update"].sort() });
      const after = await snapshot();
      expect(after).toMatchObject({ permissions: rows.permissions, roles: rows.roles });
      expect(after.assigned).toEqual(expect.arrayContaining(rows.assigned));
      expect(after.assigned).toHaveLength(rows.assigned.length + 3); // One in shop a, two in shop b.
    });

    it("changes nothing when it is repeated", async () => {
      await migrate();
      const before = await snapshot();
      await migrate();
      expect(await snapshot()).toEqual(before);
    });

    it("lets a business take the permission away again", async () => {
      await migrate();
      await revoke(a, "STAFF", "sales:confirm");
      await seed();
      expect((await roles(a)).STAFF).not.toContain("sales:confirm");
      expect((await roles(b)).STAFF).toContain("sales:confirm");
    });

    it("leaves a role without permissions to the seed, which gives it all defaults", async () => {
      await sql("DELETE FROM role_permissions WHERE tenant_id = $1", [a.tenantId]);
      await migrate();
      expect(await roles(a)).toEqual({ BUSINESS_OWNER: [], BUSINESS_ADMIN: [], STAFF: [], owner: [] });
      await seed();
      expect(await roles(a)).toEqual(DEFAULTS);
    });

    it("does nothing in a new installation, where the seed has not run", async () => {
      await sql("TRUNCATE permissions, role_permissions");
      await migrate();
      expect((await snapshot()).assigned).toEqual([]);
      await seed();
      expect(await roles(a)).toEqual(DEFAULTS);
    });
  });
});
