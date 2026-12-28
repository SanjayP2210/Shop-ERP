import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import {
  DAY, type Document, type Shop, TOTAL, cancelled, confirmPurchase, confirmedPurchaseReturn, createShop, draftPurchase,
  next,
} from "./support/fixtures.ts";

// What the database guarantees when a confirmed purchase is corrected, whoever does it.
describe("purchase amendment", () => {
  let db: TestDatabase;
  let shop: Shop;
  let purchase: Document;
  let movementId: string;
  let entryId: string;

  before(async () => { db = await TestDatabase.create(); });
  after(() => db.drop());
  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);

  /** One line of 10 pieces, in stock and owed. */
  beforeEach(async () => {
    shop = await createShop(db);
    await run(async (s) => {
      purchase = await draftPurchase(s, shop);
      await confirmPurchase(s, shop, purchase.id);
      movementId = await s.insert("stock_movements", movement({ purchase_item_id: purchase.itemId }));
      await s.insert("inventory", { tenant_id: shop.tenantId, product_id: shop.productId, quantity: "10", updated_at: new Date() });
      entryId = await s.insert("supplier_ledger_entries", entry({ entry_type: "PURCHASE", credit: TOTAL, purchase_id: purchase.id }));
    });
  });
  const movement = (values: Row) => ({
    tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "PURCHASE", quantity: "10", previous_quantity: "0",
    new_quantity: "10", unit_cost: "112.5", average_cost: "112.5", movement_date: DAY, created_by_id: shop.userId, ...values,
  });
  const entry = (values: Row) => ({
    tenant_id: shop.tenantId, supplier_id: shop.supplierId, entry_date: DAY, created_by_id: shop.userId, ...values,
  });
  const cancel = (s: Session) => s.update("purchases", purchase.id, {
    ...cancelled(shop), outstanding_amount: "0", payment_status: "UNPAID",
  });
  const reverseStock = async (s: Session, quantity = "-10") => {
    await s.insert("stock_movements", movement({
      movement_type: "REVERSAL", quantity, previous_quantity: "10", new_quantity: String(10 + Number(quantity)),
      reverses_movement_id: movementId,
    }));
    await s.query("UPDATE inventory SET quantity = quantity + $1 WHERE product_id = $2", [quantity, shop.productId]);
  };
  const reverseLedger = (s: Session, debit = TOTAL) =>
    s.insert("supplier_ledger_entries", entry({ entry_type: "REVERSAL", debit, reverses_entry_id: entryId }));
  const replacement = (s: Session, values: Row = {}) => draftPurchase(s, shop, {
    supplier_invoice_number: next("SI"), amends_purchase_id: purchase.id, first_entered_at: new Date(), ...values,
  });

  it("accepts a cancelled bill whose stock and debt were taken back, and its replacement", async () => {
    await run(async (s) => {
      await cancel(s);
      await reverseStock(s);
      await reverseLedger(s);
      await replacement(s);
    });
    await assertRejected(run((s) => replacement(s)), /purchases_tenant_id_amends_purchase_id_key/);
  });

  it("refuses to leave stock or debt behind", async () => {
    const reversed = /its stock or ledger entries are not reversed/;
    await assertRejected(run(cancel), reversed);
    await assertRejected(run(async (s) => { await cancel(s); await reverseStock(s); }), reversed);
    await assertRejected(run(async (s) => { await cancel(s); await reverseLedger(s); }), reversed);
    await assertRejected(run(async (s) => {
      await cancel(s);
      await reverseStock(s, "-9");
      await reverseLedger(s);
    }), reversed);
    await assertRejected(run(async (s) => {
      await cancel(s);
      await reverseStock(s);
      await reverseLedger(s, "1.00");
    }), reversed);
  });

  it("refuses a correction of a bill that is still valid, or of itself", async () => {
    await assertRejected(run((s) => replacement(s)), /corrects one that is still valid/);
    await assertRejected(run((s) => replacement(s, { first_entered_at: null })), /purchases_amendment_check/);
  });

  it("refuses to cancel a bill whose goods were returned", async () => {
    await run((s) => confirmedPurchaseReturn(s, shop, purchase));
    await assertRejected(run(cancel), /has a return and cannot be cancelled/);
  });

  it("does not let the link or the amounts of a confirmed bill change", async () => {
    for (const values of [{ first_entered_at: new Date() }, { grand_total: "1.00" }, { created_at: new Date(0) }]) {
      await assertRejected(run((s) => s.update("purchases", purchase.id, values)), /cannot be edited/);
    }
    await assertRejected(run((s) => s.query("DELETE FROM purchases WHERE id = $1", [purchase.id])), /cannot be deleted/);
  });

  it("keeps bank details apart, and only real images", async () => {
    const other = await createShop(db);
    const insert = (values: Row, tenantId = shop.tenantId) => run((s) =>
      s.insert("business_bank_details", { tenant_id: tenantId, updated_at: new Date(), ...values }));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await assertRejected(insert({}, other.tenantId), /row-level security/);
    for (const values of [
      { qr_image: png }, { qr_image: png, qr_image_type: "image/jpeg" }, { qr_image: png, qr_image_type: "image/svg+xml" },
      { qr_image: Buffer.concat([png, Buffer.alloc(524288)]), qr_image_type: "image/png" },
    ]) await assertRejected(insert(values), /business_bank_details_qr_image_check/);
    await assertRejected(insert({ ifsc: "DEMO1123456" }), /business_bank_details_ifsc_check/);
    await insert({ qr_image: png, qr_image_type: "image/png", account_number: "123456" });
    await assertRejected(insert({}), /business_bank_details_tenant_id_key/);
  });
});
