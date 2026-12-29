import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { TestDatabase, assertRejected } from "./support/database.ts";
import { type Shop, createShop, insertCustomer, insertProduct } from "./support/fixtures.ts";

describe("tenant isolation", () => {
  let db: TestDatabase;
  let a: Shop;
  let b: Shop;

  before(async () => {
    db = await TestDatabase.create();
    a = await createShop(db);
    b = await createShop(db); // Uses the same product, supplier and customer codes as shop a.
  });
  after(() => db.drop());

  it("rejects a duplicate product code within a business", () =>
    assertRejected(db.run(a.tenantId, (s) => insertProduct(s, a, { product_code: "P-1" })), /products_tenant_id_product_code_key/));

  it("allows the same product code in another business", async () => {
    const { rows } = await db.pool.query("SELECT tenant_id FROM products WHERE product_code = 'P-1'");
    assert.equal(rows.length, 2);
  });

  it("allows many products without a barcode but not a repeated barcode", async () => {
    await db.run(a.tenantId, async (s) => {
      await insertProduct(s, a);
      await insertProduct(s, a, { barcode: "8900000000001" });
    });
    await assertRejected(
      db.run(a.tenantId, (s) => insertProduct(s, a, { barcode: "8900000000001" })), /products_tenant_id_barcode_key/);
  });

  it("lets one user join two businesses but not the same one twice", async () => {
    const membership = (shop: Shop) => db.run(shop.tenantId, (s) => s.insert("business_memberships", {
      tenant_id: shop.tenantId, user_id: a.userId, role_id: shop.roleId, updated_at: new Date(),
    }));
    await assertRejected(membership(a), /business_memberships_tenant_id_user_id_key/);
    await membership(b);
  });

  it("rejects a role from another business", () =>
    assertRejected(db.run(a.tenantId, async (s) => {
      const user = await s.insert("users", { name: "New", phone: "9000000001", updated_at: new Date() });
      await s.insert("business_memberships", {
        tenant_id: a.tenantId, user_id: user, role_id: b.roleId, updated_at: new Date(),
      });
    }), /business_memberships_tenant_id_role_id_fkey/));

  it("rejects references that do not exist or belong to another business", async () => {
    for (const category_id of [randomUUID(), b.categoryId]) {
      await assertRejected(
        db.run(a.tenantId, (s) => insertProduct(s, a, { category_id })), /products_tenant_id_category_id_fkey/);
    }
  });

  it("rejects a user of another business as the actor", async () => {
    const outsider = (await createShop(db)).userId;
    await assertRejected(
      db.run(a.tenantId, (s) => insertProduct(s, a, { created_by_id: outsider })), /products_tenant_id_created_by_id_fkey/);
  });

  it("hides other businesses even when a query has no filter", async () => {
    const rows = await db.run(a.tenantId, (s) => s.query("SELECT DISTINCT tenant_id FROM products"));
    assert.deepEqual(rows, [{ tenant_id: a.tenantId }]);
  });

  it("cannot update or delete another business's rows", async () => {
    const changed = await db.run(a.tenantId, async (s) => [
      ...(await s.query("UPDATE customers SET name = 'x' WHERE id = $1 RETURNING id", [b.customerId])),
      ...(await s.query("DELETE FROM customers WHERE id = $1 RETURNING id", [b.customerId])),
    ]);
    assert.deepEqual(changed, []);
  });

  it("rejects writing a row for another business", () =>
    assertRejected(db.run(a.tenantId, (s) => insertCustomer(s, b.tenantId)), /row-level security/));

  it("returns nothing and writes nothing without a tenant", async () => {
    assert.deepEqual(await db.run(null, (s) => s.query("SELECT id FROM products")), []);
    await assertRejected(db.run(null, (s) => insertCustomer(s, a.tenantId)), /row-level security/);
  });

  it("does not leak the tenant setting to the next transaction", async () => {
    await db.run(a.tenantId, (s) => s.query("SELECT 1"));
    const { rows } = await db.pool.query("SELECT NULLIF(current_setting('app.tenant_id', true), '') AS tenant");
    assert.equal(rows[0].tenant, null);
  });

  it("lets a business only add to its own audit log", async () => {
    const entry = (shop: Shop, user_id = shop.userId) => ({
      tenant_id: shop.tenantId, user_id, action: "test.act", entity_type: "test", entity_id: randomUUID(),
    });
    await db.run(b.tenantId, (s) => s.insert("audit_logs", entry(b)));
    assert.deepEqual(await db.run(a.tenantId, (s) => s.query("SELECT id FROM audit_logs")), []);
    await assertRejected(db.run(a.tenantId, (s) => s.insert("audit_logs", entry(b))), /row-level security/);
    const outsider = (await createShop(db)).userId;
    await assertRejected(db.run(a.tenantId, (s) => s.insert("audit_logs", entry(a, outsider))), /audit_logs_tenant_id_user_id_fkey/);
    for (const change of ["UPDATE audit_logs SET action = 'x'", "DELETE FROM audit_logs", "TRUNCATE audit_logs"]) {
      await assertRejected(db.run(b.tenantId, (s) => s.query(change)), /permission denied/);
    }
  });

  it("does not delete a referenced record", () =>
    assertRejected(
      db.run(a.tenantId, (s) => s.query("DELETE FROM product_categories WHERE id = $1", [a.categoryId])),
      /products_tenant_id_category_id_fkey/));
});

describe("schema rules", () => {
  let db: TestDatabase;
  before(async () => { db = await TestDatabase.create(); });
  after(() => db.drop());

  it("protects every tenant-owned table with a forced RLS policy", async () => {
    const { rows } = await db.pool.query(`
      SELECT c.relname FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
      WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
        AND NOT (c.relrowsecurity AND c.relforcerowsecurity
                 AND EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid
                             AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL))`);
    // Identity data, read before the tenant is known (see multi-tenancy-architecture.md).
    assert.deepEqual(rows.map((r) => r.relname).sort(), ["business_memberships", "sessions"]);
  });

  it("includes tenant_id in every foreign key between tenant-owned tables", async () => {
    const { rows } = await db.pool.query(`
      SELECT f.conname FROM pg_constraint f
      JOIN pg_attribute s ON s.attrelid = f.conrelid AND s.attname = 'tenant_id'
      JOIN pg_attribute t ON t.attrelid = f.confrelid AND t.attname = 'tenant_id'
      WHERE f.contype = 'f' AND NOT (s.attnum = ANY (f.conkey) AND t.attnum = ANY (f.confkey))`);
    assert.deepEqual(rows, []);
  });

  it("cascades only from a document to its lines and from a role to its permissions", async () => {
    const { rows } = await db.pool.query(
      "SELECT conrelid::regclass::text AS child FROM pg_constraint WHERE contype = 'f' AND confdeltype <> 'r' ORDER BY 1");
    assert.deepEqual(rows.map((r) => r.child),
      ["purchase_items", "purchase_return_items", "role_permissions", "sale_items", "sales_return_items"]);
  });

  it("gives the application role no way to rewrite history", async () => {
    const { rows } = await db.pool.query(`
      SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
      FROM information_schema.role_table_grants WHERE grantee = 'shop_erp_app' GROUP BY 1`);
    const granted = new Map(rows.map((r) => [r.table_name, r.privileges]));
    for (const table of ["stock_movements", "customer_ledger_entries", "supplier_ledger_entries", "account_entries", "audit_logs"]) {
      assert.equal(granted.get(table), "INSERT,SELECT", table);
    }
    for (const table of [
      "payments", "payment_allocations", "opening_balances", "inventory", "dispatches", "financial_accounts",
      "payment_method_accounts", "account_transfers", "account_adjustments", "expense_categories", "expenses",
    ]) {
      assert.equal(granted.get(table), "INSERT,SELECT,UPDATE", table);
    }
    assert.equal(granted.get("dispatch_items"), "INSERT,SELECT");
    assert.equal(granted.get("business_qr_images"), "INSERT,SELECT");
    // Versions of the bank details can go out of use, and nothing else of them can change.
    assert.equal(granted.get("business_bank_details"), "INSERT,SELECT");
    const { rows: columns } = await db.pool.query(`
      SELECT column_name FROM information_schema.role_column_grants
      WHERE grantee = 'shop_erp_app' AND table_name = 'business_bank_details' AND privilege_type = 'UPDATE'`);
    assert.deepEqual(columns, [{ column_name: "replaced_at" }]);
    // These have drafts, which may be changed and deleted. A trigger protects every row that is no draft.
    const { rows: guards } = await db.pool.query(`
      SELECT tgrelid::regclass::text AS "table" FROM pg_trigger
      WHERE tgname = tgrelid::regclass::text || '_guard' AND tgenabled = 'O'
        AND tgtype & 31 = 31 -- FOR EACH ROW, BEFORE INSERT OR UPDATE OR DELETE
      ORDER BY 1`);
    const documents = ["purchases", "purchase_returns", "sales", "sales_returns"];
    const lines = ["purchase_items", "purchase_return_items", "sale_items", "sales_return_items"];
    const others = ["dispatches", "stock_adjustments"]; // A dispatch can only be cancelled.
    assert.deepEqual(guards.map((r) => r.table), [...documents, ...lines, ...others].sort());
  });

  it("stores no floating-point columns", async () => {
    const { rows } = await db.pool.query(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('real', 'double precision', 'money')`);
    assert.deepEqual(rows, []);
  });
});
