import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import { type Shop, createShop, draftPurchase, draftSale, next } from "./support/fixtures.ts";

const GSTIN = "24AAAAA0000A1Z5";

const insertSupplier = (s: Session, tenantId: string, values: Row = {}) =>
  s.insert("suppliers", {
    tenant_id: tenantId, supplier_code: next("S"), supplier_type: "COMPANY", name: "Test Supplier", state_code: "24",
    updated_at: new Date(), ...values,
  });
const insertCustomer = (s: Session, tenantId: string, values: Row = {}) =>
  s.insert("customers", {
    tenant_id: tenantId, customer_code: next("C"), customer_type: "CLINIC", name: "Test Customer", state_code: "24",
    updated_at: new Date(), ...values,
  });
const insertAddress = (s: Session, tenantId: string, customerId: string, values: Row = {}) =>
  s.insert("customer_shipping_addresses", {
    tenant_id: tenantId, customer_id: customerId, label: "Main", address: "1 Road", state_code: "24",
    updated_at: new Date(), ...values,
  });

describe("suppliers and customers", () => {
  let db: TestDatabase;
  let a: Shop;
  let b: Shop;

  before(async () => {
    db = await TestDatabase.create();
    a = await createShop(db);
    b = await createShop(db);
  });
  after(() => db.drop());

  for (const { table, code, insert, party } of [
    { table: "suppliers", code: "supplier_code", insert: insertSupplier, party: (shop: Shop) => shop.supplierId },
    { table: "customers", code: "customer_code", insert: insertCustomer, party: (shop: Shop) => shop.customerId },
  ]) {
    describe(table, () => {
      it("have a unique code and GSTIN within a business only", async () => {
        const values = { [code]: "SAME", gstin: GSTIN };
        await db.run(a.tenantId, (s) => insert(s, a.tenantId, values));
        await db.run(b.tenantId, (s) => insert(s, b.tenantId, values));
        await assertRejected(
          db.run(a.tenantId, (s) => insert(s, a.tenantId, { [code]: "SAME" })), new RegExp(`${table}_tenant_id_${code}_key`));
        await assertRejected(
          db.run(a.tenantId, (s) => insert(s, a.tenantId, { gstin: GSTIN })), new RegExp(`${table}_tenant_id_gstin_key`));
      });

      it("may have no GSTIN, and share a name and phone number", () =>
        db.run(a.tenantId, async (s) => {
          for (let i = 0; i < 2; i++) await insert(s, a.tenantId, { name: "Same", phone: "9876543210" });
        }));

      it("reject malformed GSTINs, states and countries", async () => {
        for (const [values, constraint] of [
          [{ gstin: "24aaaaa0000a1z5" }, "gstin"], [{ gstin: "" }, "gstin"], [{ state_code: "GJ" }, "state_code"],
          [{ country: "in" }, "country"], [{ country: "I" }, "country"],
        ] as const) {
          await assertRejected(db.run(a.tenantId, (s) => insert(s, a.tenantId, values)), new RegExp(`${table}_${constraint}_check`));
        }
      });

      it("are invisible and unchangeable for another business, even by ID and without a filter", async () => {
        const [seen, changed, deleted, count] = await db.run(a.tenantId, async (s) => [
          await s.query(`SELECT id FROM ${table} WHERE id = $1`, [party(b)]),
          await s.query(`UPDATE ${table} SET status = 'INACTIVE' WHERE id = $1 RETURNING id`, [party(b)]),
          await s.query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [party(b)]),
          await s.query(`SELECT DISTINCT tenant_id FROM ${table}`),
        ]);
        assert.deepEqual([seen, changed, deleted, count], [[], [], [], [{ tenant_id: a.tenantId }]]);
      });

      it("cannot be created for, or moved to, another business", async () => {
        await assertRejected(db.run(a.tenantId, (s) => insert(s, b.tenantId)), /row-level security/);
        await assertRejected(
          db.run(a.tenantId, (s) => s.update(table, party(a), { tenant_id: b.tenantId })), /row-level security/);
      });

      it("cannot name a user of another business as the one who acted", async () => {
        for (const column of ["created_by_id", "updated_by_id"]) {
          await assertRejected(
            db.run(a.tenantId, (s) => insert(s, a.tenantId, { [column]: b.userId })), new RegExp(`${table}_tenant_id_${column}_fkey`));
        }
      });
    });
  }

  it("keep their documents when deactivated, and cannot be deleted then", async () => {
    await db.run(a.tenantId, async (s) => {
      await draftPurchase(s, a);
      await draftSale(s, a);
      await s.update("suppliers", a.supplierId, { status: "INACTIVE" });
      await s.update("customers", a.customerId, { status: "INACTIVE" });
      assert.equal((await s.query("SELECT id FROM purchases WHERE supplier_id = $1", [a.supplierId])).length, 1);
      assert.equal((await s.query("SELECT id FROM sales WHERE customer_id = $1", [a.customerId])).length, 1);
    });
    await assertRejected(
      db.run(a.tenantId, (s) => s.query("DELETE FROM suppliers WHERE id = $1", [a.supplierId])), /purchases_tenant_id_supplier_id_fkey/);
    await assertRejected(
      db.run(a.tenantId, (s) => s.query("DELETE FROM customers WHERE id = $1", [a.customerId])), /sales_tenant_id_customer_id_fkey/);
  });

  it("give a customer at most one default shipping address", async () => {
    await db.run(a.tenantId, async (s) => {
      await insertAddress(s, a.tenantId, a.customerId, { is_default: true });
      await insertAddress(s, a.tenantId, a.customerId);
      await insertAddress(s, a.tenantId, await insertCustomer(s, a.tenantId), { is_default: true });
    });
    await assertRejected(
      db.run(a.tenantId, (s) => insertAddress(s, a.tenantId, a.customerId, { is_default: true })),
      /customer_shipping_addresses_default_key/);
  });

  it("keep shipping addresses within the business of the customer", async () => {
    await assertRejected(
      db.run(a.tenantId, (s) => insertAddress(s, a.tenantId, b.customerId)),
      /customer_shipping_addresses_tenant_id_customer_id_fkey/);
    await assertRejected(db.run(a.tenantId, (s) => insertAddress(s, b.tenantId, b.customerId)), /row-level security/);
    await db.run(b.tenantId, (s) => insertAddress(s, b.tenantId, b.customerId));
    const rows = await db.run(a.tenantId, (s) => s.query("SELECT DISTINCT tenant_id FROM customer_shipping_addresses"));
    assert.deepEqual(rows, [{ tenant_id: a.tenantId }]);
  });
});
