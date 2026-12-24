import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Session, TestDatabase, assertRejected } from "./support/database.ts";
import { DAY, type Shop, createShop, draftSale, insertProduct, issueStock, next, openStock } from "./support/fixtures.ts";

describe("inventory", () => {
  let db: TestDatabase;
  let shop: Shop;

  before(async () => { db = await TestDatabase.create(); });
  beforeEach(async () => { shop = await createShop(db); });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const sell = (quantity: number) => run(async (s) => {
    const sale = await draftSale(s, shop);
    await issueStock(s, shop, sale.itemId, quantity);
    return sale;
  });
  const batch = (s: Session, product_id: string) => s.insert("product_batches", {
    tenant_id: shop.tenantId, product_id, batch_number: next("B"), expiry_date: "2028-01-31", updated_at: new Date(),
  });

  it("keeps the balance equal to the sum of movements", async () => {
    await run((s) => openStock(s, shop, "10"));
    await sell(4);
    const [row] = await run((s) => s.query(
      "SELECT (SELECT quantity FROM inventory) AS balance, (SELECT sum(quantity) FROM stock_movements) AS movements"));
    assert.deepEqual(row, { balance: "6.000", movements: "6.000" });
  });

  it("rejects a balance change without a movement", async () => {
    await run((s) => openStock(s, shop, "10"));
    await assertRejected(run((s) => s.query("UPDATE inventory SET quantity = 12")), /does not match its latest movement/);
    await assertRejected(run(async (s) => s.insert("inventory", {
      tenant_id: shop.tenantId, product_id: await insertProduct(s, shop), quantity: "5", updated_at: new Date(),
    })), /does not match its latest movement/);
  });

  it("rejects a movement without a balance change, or out of sequence", async () => {
    await run((s) => openStock(s, shop, "10"));
    const move = (previous: number, update: boolean) => run(async (s) => {
      const { itemId } = await draftSale(s, shop);
      await s.insert("stock_movements", {
        tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "SALE", quantity: -1,
        previous_quantity: previous, new_quantity: previous - 1, unit_cost: "80", movement_date: DAY,
        sale_item_id: itemId, created_by_id: shop.userId,
      });
      if (update) await s.query("UPDATE inventory SET quantity = $1", [previous - 1]);
    });
    await assertRejected(move(10, false), /does not match its latest movement/);
    await assertRejected(move(8, true), /does not continue/);
  });

  it("cannot go negative", async () => {
    await run((s) => openStock(s, shop, "3"));
    await assertRejected(sell(4), /stock_movements_quantity_check/);
    await assertRejected(run((s) => s.query("UPDATE inventory SET quantity = -1")), /inventory_quantity_check/);
  });

  it("sells the last unit only once under concurrency", async () => {
    await run((s) => openStock(s, shop, "1"));
    const results = await Promise.allSettled([sell(1), sell(1), sell(1)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected", "rejected"]);
  });

  it("posts a source line once", async () => {
    await run((s) => openStock(s, shop, "10"));
    const sale = await sell(1);
    await assertRejected(run((s) => issueStock(s, shop, sale.itemId, 1)), /stock_movements_tenant_id_sale_item_id_key/);
  });

  it("requires the source and direction to match the movement type", async () => {
    const insert = (values: Record<string, unknown>) => run(async (s) => {
      const { itemId } = await draftSale(s, shop);
      await s.insert("stock_movements", {
        tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "SALE", quantity: 1, previous_quantity: 0,
        new_quantity: 1, unit_cost: "80", movement_date: DAY, sale_item_id: itemId, created_by_id: shop.userId, ...values,
      });
    });
    await assertRejected(insert({}), /stock_movements_direction_check/);
    await assertRejected(insert({ movement_type: "PURCHASE" }), /stock_movements_source_check/);
    await assertRejected(insert({ movement_type: "ADJUSTMENT", sale_item_id: null }), /stock_movements_source_check/);
  });

  it("reverses a movement once", async () => {
    const { movementId } = await run((s) => openStock(s, shop, "10"));
    const reverse = (previous: number) => run(async (s) => {
      await s.insert("stock_movements", {
        tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "REVERSAL", quantity: -10,
        previous_quantity: previous, new_quantity: previous - 10, unit_cost: "80", movement_date: DAY,
        reverses_movement_id: movementId, created_by_id: shop.userId,
      });
      await s.query("UPDATE inventory SET quantity = $1", [previous - 10]);
    });
    await reverse(10);
    await assertRejected(reverse(10), /reverses_movement_id_key/);
  });

  it("enters opening stock once per product, with or without a batch", async () => {
    await run((s) => openStock(s, shop, "10"));
    await assertRejected(run((s) => openStock(s, shop, "5")), /stock_adjustments_opening_stock_key/);
    await run(async (s) => openStock(s, shop, "5", shop.productId, await batch(s, shop.productId)));
  });

  it("keeps one balance row per product without a batch", async () => {
    await run((s) => openStock(s, shop, "10"));
    await assertRejected(run((s) => s.insert("inventory", {
      tenant_id: shop.tenantId, product_id: shop.productId, updated_at: new Date(),
    })), /inventory_tenant_id_product_id_batch_id_key/);
  });

  it("rejects a batch of another product", () =>
    assertRejected(run(async (s) => {
      const batchId = await batch(s, await insertProduct(s, shop));
      await openStock(s, shop, "5", shop.productId, batchId);
    }), /batch_id_fkey/));

  it("does not let the application edit or delete movements", async () => {
    await run((s) => openStock(s, shop, "10"));
    await assertRejected(run((s) => s.query("UPDATE stock_movements SET reason = 'x'")), /permission denied/);
    await assertRejected(run((s) => s.query("DELETE FROM stock_movements")), /permission denied/);
  });
});
