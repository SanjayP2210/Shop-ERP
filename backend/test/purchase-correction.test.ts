import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import { DAY, type Document, type Shop, TOTAL, confirmPurchase, createShop, draftPurchase } from "./support/fixtures.ts";

// What the database guarantees when a confirmed purchase is corrected, whoever does it.
describe("purchase correction", () => {
  let db: TestDatabase;
  let shop: Shop;
  let purchase: Document;
  let number: string;

  before(async () => { db = await TestDatabase.create(); });
  after(() => db.drop());
  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);

  /** One line of 10 pieces at 112.50, in stock and owed. */
  beforeEach(async () => {
    shop = await createShop(db);
    await run(async (s) => {
      purchase = await draftPurchase(s, shop);
      await confirmPurchase(s, shop, purchase.id);
      await s.insert("stock_movements", movement({ purchase_item_id: purchase.itemId, previous_quantity: "0" }));
      await s.insert("inventory", { tenant_id: shop.tenantId, product_id: shop.productId, quantity: "10", updated_at: new Date() });
      await s.insert("supplier_ledger_entries", entry({ entry_type: "PURCHASE", credit: TOTAL, purchase_id: purchase.id }));
      number = String((await s.query("SELECT purchase_number FROM purchases WHERE id = $1", [purchase.id]))[0]!.purchase_number);
    });
  });
  const movement = (values: Row) => ({
    tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "PURCHASE", quantity: "10", previous_quantity: "10",
    new_quantity: "10", unit_cost: "112.5", average_cost: "112.5", movement_date: DAY, created_by_id: shop.userId, ...values,
  });
  const entry = (values: Row) => ({
    tenant_id: shop.tenantId, supplier_id: shop.supplierId, entry_date: DAY, created_by_id: shop.userId, ...values,
  });
  const history = (s: Session, values: Row = {}) => s.insert("purchase_corrections", {
    tenant_id: shop.tenantId, purchase_id: purchase.id, revision: 1, purchase_number: number, bill_date: DAY,
    modified_bill_date: DAY, reason: "Wrong price", before: "{}", after: "{}", total_difference: "1181.00",
    cost_difference: "1125.00", stock_adjustment: "1125.00", created_by_id: shop.userId, ...values,
  });
  /** Everything costs twice as much. */
  const header = {
    revision: 1, modified_bill_date: DAY, subtotal: "2500.00", discount_amount: "250.00", taxable_amount: "2250.00",
    cgst_amount: "56.26", sgst_amount: "56.26", total_tax: "112.52", round_off: "-0.52", grand_total: "2362.00",
    outstanding_amount: "2362.00",
  };
  const line = {
    unit_price: "250", gross_amount: "2500.00", line_discount_amount: "250.00", taxable_amount: "2250.00",
    cgst_amount: "56.26", sgst_amount: "56.26", line_total: "2362.52",
  };
  const goods = (id: string, values: Row = {}) => ({
    tenant_id: shop.tenantId, correction_id: id, purchase_item_id: purchase.itemId, product_id: shop.productId,
    previous_quantity: "10", new_quantity: "10", previous_unit_cost: "112.5", new_unit_cost: "225",
    remaining_quantity: "10", cost_difference: "1125.00", stock_adjustment: "1125.00", ...values,
  });
  const owe = (s: Session, id: string, credit = "1181.00") =>
    s.insert("supplier_ledger_entries", entry({ entry_type: "PURCHASE_CORRECTION", credit, purchase_correction_id: id }));
  const correct = async (s: Session, { bill = {}, item = {} }: { bill?: Row; item?: Row } = {}) => {
    const id = await history(s);
    await s.update("purchases", purchase.id, { ...header, ...bill });
    await s.update("purchase_items", purchase.itemId, { ...line, ...item });
    const change = await s.insert("purchase_correction_lines", goods(id));
    await s.insert("stock_movements", movement({
      movement_type: "PURCHASE_CORRECTION", quantity: "0", unit_cost: "225", average_cost: "225",
      purchase_correction_line_id: change,
    }));
    await owe(s, id);
    return id;
  };

  it("accepts a complete one, and a movement of cost without a quantity only from it", async () => {
    const id = await run((s) => correct(s));
    const [bill] = await run((s) => s.query("SELECT purchase_number, grand_total, revision FROM purchases WHERE id = $1", [purchase.id]));
    assert.deepEqual(bill, { purchase_number: number, grand_total: "2362.00", revision: 1 });
    await assertRejected(run((s) => s.insert("stock_movements", movement({ quantity: "0", purchase_item_id: purchase.itemId }))), /stock_movements_(quantity|direction)_check|purchase_item_id_key/);
    await assertRejected(run((s) => owe(s, id)), /purchase_correction_id_key/);
  });

  it("refuses a change without history, and a history without the change", async () => {
    await assertRejected(run((s) => s.update("purchases", purchase.id, header)), /cannot be edited/);
    await assertRejected(run((s) => s.update("purchase_items", purchase.itemId, line)), /lines of a confirmed document/);
    await assertRejected(run((s) => history(s)), /the bill was not changed/);
    // An earlier correction is no excuse for a later change.
    await run((s) => correct(s));
    await assertRejected(run((s) => s.update("purchase_items", purchase.itemId, { unit_price: "250.0001" })), /lines of a confirmed document/);
    await assertRejected(run((s) => s.update("purchases", purchase.id, { grand_total: "1.00" })), /cannot be edited/);
    await assertRejected(run(async (s) => {
      const [{ id } = {}] = await s.query("SELECT id FROM purchase_corrections");
      await s.insert("purchase_correction_lines", goods(String(id)));
    }), /is complete, or has no such line/);
  });

  it("checks a line that changes after the history was checked", async () => {
    await assertRejected(run(async (s) => {
      await correct(s);
      await s.query("SET CONSTRAINTS ALL IMMEDIATE");
      await s.update("purchase_items", purchase.itemId, { line_discount_amount: "500.00", taxable_amount: "2000.00", line_total: "2112.52" });
    }), /the totals do not match the lines/);
  });

  it("keeps what identifies the bill and its lines", async () => {
    const other = await run((s) => s.insert("suppliers", {
      tenant_id: shop.tenantId, supplier_code: "S-9", name: "Other", state_code: "24", updated_at: new Date(),
    }));
    for (const bill of [
      { purchase_number: "PUR-X" }, { invoice_date: "2026-05-01" }, { purchase_date: "2026-05-01" }, { supplier_id: other },
      { created_at: new Date(0) }, { paid_amount: "1.00", outstanding_amount: "2361.00" }, { status: "CANCELLED" }, { revision: 2 },
    ]) await assertRejected(run((s) => correct(s, { bill })), /cannot be edited|not cancelled|purchases_/);
    for (const item of [{ product_id: null }, { returned_quantity: "1" }]) {
      await assertRejected(run((s) => correct(s, { item })), /lines of a confirmed document/);
    }
    await assertRejected(run(async (s) => {
      await correct(s);
      await s.query("DELETE FROM purchase_items WHERE id = $1", [purchase.itemId]);
    }), /lines of a confirmed document/);
  });

  it("refuses totals, stock or debt that do not match", async () => {
    await assertRejected(run((s) => correct(s, { bill: { grand_total: "2361.00", outstanding_amount: "2361.00", round_off: "-1.52" } })), /ledger does not match|purchases_/);
    await assertRejected(run((s) => correct(s, { item: { quantity: "20", unit_price: "125" } })), /the stock does not match/);
    await assertRejected(run(async (s) => {
      const id = await history(s, { stock_adjustment: "1.00" });
      await s.update("purchases", purchase.id, header);
      await s.update("purchase_items", purchase.itemId, line);
      await s.insert("purchase_correction_lines", goods(id));
      await owe(s, id);
    }), /the history does not add up/);
    await assertRejected(run(async (s) => {
      const id = await history(s, { modified_bill_date: "2026-12-31" });
      await s.update("purchases", purchase.id, header);
      await s.insert("purchase_correction_lines", goods(id));
    }), /names another bill or date/);
  });

  it("never lets more go than was there, and has a reason", async () => {
    await assertRejected(run(async (s) => {
      const id = await history(s);
      await s.insert("purchase_correction_lines", goods(id, { new_quantity: "5", remaining_quantity: "4" }));
    }), /purchase_correction_lines_quantity_check/);
    await assertRejected(run((s) => history(s, { reason: " " })), /reason_check/);
  });

  it("cannot be changed or deleted, and belongs to one business", async () => {
    await run((s) => correct(s));
    for (const table of ["purchase_corrections", "purchase_correction_lines"]) {
      await assertRejected(run((s) => s.query(`DELETE FROM ${table}`)), /permission denied/);
      await assertRejected(run((s) => s.query(`UPDATE ${table} SET tenant_id = tenant_id`)), /permission denied/);
      const other = await createShop(db);
      assert.deepEqual(await db.run(other.tenantId, (s) => s.query(`SELECT id FROM ${table}`)), []);
    }
  });
});
