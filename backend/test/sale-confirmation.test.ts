import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import {
  DAY, type Document, type Shop, TOTAL, cancelled, confirmSale, createShop, draftSale, issueStock, next, openStock,
} from "./support/fixtures.ts";

// What the database guarantees when a sale is confirmed, whoever confirms it. The sales service does not
// exist yet, so the test writes the rows that it will write. Which role may confirm is tested in
// e2e/permissions.e2e-spec.ts.
describe("sale confirmation", () => {
  let db: TestDatabase;
  let shop: Shop;
  /** The same shop, used by a staff member. */
  let staff: Shop;
  let sale: Document;

  before(async () => { db = await TestDatabase.create(); });
  beforeEach(async () => {
    shop = await createShop(db);
    staff = { ...shop, userId: await addStaff(shop) };
    sale = await run((s) => draftSale(s, staff)); // 10 pieces for 1181.00.
  });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const addStaff = async ({ tenantId }: Shop) => {
    const t = { tenant_id: tenantId, updated_at: new Date() };
    const user_id = await db.insert("users", { name: "Staff Member", email: `${next("staff")}@example.test`, updated_at: new Date() });
    await db.run(tenantId, async (s) => {
      const role_id = await s.insert("roles", { ...t, code: "STAFF", name: "Staff" });
      await s.insert("business_memberships", { ...t, user_id, role_id });
    });
    return user_id;
  };
  /** Status, ledger and stock in one transaction. Stock comes last, so a shortage must undo the rest. */
  const confirm = ({ id, itemId }: Document, values: Row = {}) => run(async (s) => {
    await confirmSale(s, staff, id, values);
    await s.insert("customer_ledger_entries", {
      tenant_id: shop.tenantId, customer_id: shop.customerId, entry_date: DAY, entry_type: "SALE", debit: TOTAL,
      sale_id: id, created_by_id: staff.userId,
    });
    await issueStock(s, staff, itemId, 10);
  });
  const state = async () => {
    const [row] = await run((s) => s.query(`SELECT
      (SELECT count(*)::int FROM sales WHERE status = 'CONFIRMED') AS confirmed,
      (SELECT quantity FROM inventory) AS stock,
      (SELECT sum(quantity) FROM stock_movements) AS movements,
      (SELECT count(*)::int FROM stock_movements WHERE movement_type = 'SALE') AS issues,
      (SELECT coalesce(sum(debit - credit), 0)::text FROM customer_ledger_entries) AS receivable`));
    return row;
  };
  const untouched = (stock: string) => ({ confirmed: 0, stock, movements: stock, issues: 0, receivable: "0" });

  it("moves stock and ledger together, and records who confirmed", async () => {
    await run((s) => openStock(s, shop, "12"));
    await confirm(sale);
    assert.deepEqual(await state(), { confirmed: 1, stock: "2.000", movements: "2.000", issues: 1, receivable: TOTAL });
    const actors = await run((s) => s.query(`
      SELECT s.confirmed_by_id, m.created_by_id AS moved_by, l.created_by_id AS posted_by, s.confirmed_at IS NOT NULL AS timed
      FROM sales s JOIN sale_items i ON i.sale_id = s.id
      JOIN stock_movements m ON m.sale_item_id = i.id JOIN customer_ledger_entries l ON l.sale_id = s.id`));
    const { userId } = staff;
    assert.deepEqual(actors, [{ confirmed_by_id: userId, moved_by: userId, posted_by: userId, timed: true }]);
  });

  it("saves nothing when stock is insufficient, and keeps the draft", async () => {
    await run((s) => openStock(s, shop, "9"));
    await assertRejected(confirm(sale), /stock_movements_quantity_check/);
    assert.deepEqual(await state(), untouched("9.000"));
    const [draft] = await run((s) => s.query(
      "SELECT status, invoice_number, confirmed_by_id, outstanding_amount FROM sales WHERE id = $1", [sale.id]));
    assert.deepEqual(draft, { status: "DRAFT", invoice_number: null, confirmed_by_id: null, outstanding_amount: "0.00" });
  });

  it("confirms only one of two sales that need the same stock", async () => {
    await run((s) => openStock(s, shop, "12"));
    const other = await run((s) => draftSale(s, staff));
    const results = await Promise.allSettled([confirm(sale), confirm(other)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.deepEqual(await state(), { confirmed: 1, stock: "2.000", movements: "2.000", issues: 1, receivable: TOTAL });
  });

  it("cannot be confirmed anonymously or by a user of another business", async () => {
    await run((s) => openStock(s, shop, "12"));
    const outsider = (await createShop(db)).userId;
    await assertRejected(confirm(sale, { confirmed_by_id: null }), /sales_lifecycle_check/);
    await assertRejected(confirm(sale, { confirmed_by_id: outsider }), /sales_tenant_id_confirmed_by_id_fkey/);
    assert.deepEqual(await state(), untouched("12.000"));
  });

  it("lets a draft be edited until it is confirmed, but not afterwards", async () => {
    await run((s) => openStock(s, shop, "12"));
    const rename = (customer_name: string) =>
      run((s) => s.update("sales", sale.id, { customer_name, updated_by_id: staff.userId }));
    await rename("Corrected");
    await confirm(sale);
    await assertRejected(rename("Changed later"), /cannot be edited/);
    await assertRejected(run((s) => s.query("DELETE FROM sales WHERE id = $1", [sale.id])), /cannot be deleted/);
    await assertRejected(confirm(sale), /cannot be edited/);
  });

  it("does not cancel a draft", () =>
    assertRejected(run((s) => s.update("sales", sale.id, cancelled(staff))), /a draft is deleted, not cancelled/));
});
