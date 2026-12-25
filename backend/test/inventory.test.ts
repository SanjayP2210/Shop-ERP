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

  const draftAdjustment = (s: Session, values: Record<string, unknown> = {}) => s.insert("stock_adjustments", {
    tenant_id: shop.tenantId, product_id: shop.productId, adjustment_type: "ADJUSTMENT", adjustment_date: DAY,
    quantity: "5", unit_cost: "80", reason: "COUNT_DIFFERENCE", created_by_id: shop.userId, updated_at: new Date(), ...values,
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
        previous_quantity: previous, new_quantity: previous - 1, unit_cost: "80", average_cost: "80",
        movement_date: DAY, sale_item_id: itemId, created_by_id: shop.userId,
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
        new_quantity: 1, unit_cost: "80", average_cost: "80", movement_date: DAY, sale_item_id: itemId,
        created_by_id: shop.userId, ...values,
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
        previous_quantity: previous, new_quantity: previous - 10, unit_cost: "80", average_cost: "80",
        movement_date: DAY, reverses_movement_id: movementId, created_by_id: shop.userId,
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

  it("allows several drafts of the same opening stock, but confirms one", async () => {
    await run((s) => draftAdjustment(s, { adjustment_type: "OPENING_STOCK" }));
    await run((s) => openStock(s, shop, "5"));
    await run((s) => draftAdjustment(s, { adjustment_type: "OPENING_STOCK" }));
  });

  it("keeps an average cost that is not negative on every movement", async () => {
    const insert = (values: Record<string, unknown>) => run(async (s) => {
      const { itemId } = await draftSale(s, shop);
      await s.insert("stock_movements", {
        tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "SALE", quantity: -1, previous_quantity: 1,
        new_quantity: 0, unit_cost: "80", movement_date: DAY, sale_item_id: itemId, created_by_id: shop.userId, ...values,
      });
    });
    await assertRejected(insert({}), /null value in column "average_cost"/);
    await assertRejected(insert({ average_cost: "-0.0001" }), /stock_movements_average_cost_check/);
  });

  it("treats batch numbers that differ in case or surrounding spaces as the same", async () => {
    const add = (batch_number: string, product_id = shop.productId) => run((s) => s.insert("product_batches", {
      tenant_id: shop.tenantId, product_id, batch_number, updated_at: new Date(),
    }));
    await add("Lot-1a");
    await assertRejected(add(" LOT-1A "), /product_batches_tenant_id_product_id_batch_number_key/);
    await add("LOT-1A", await run((s) => insertProduct(s, shop)));
  });

  describe("adjustments", () => {
    const confirm = (s: Session, id: string, values: Record<string, unknown> = {}) => s.update("stock_adjustments", id, {
      status: "CONFIRMED", adjustment_number: next("ADJ"), financial_year_id: shop.yearId, unit_cost: "80",
      confirmed_at: new Date(), confirmed_by_id: shop.userId, ...values,
    });
    /** The first movement of the product, for an adjustment. */
    const post = async (s: Session, id: string, quantity: string, values: Record<string, unknown> = {}) => {
      await s.insert("stock_movements", {
        tenant_id: shop.tenantId, product_id: shop.productId, movement_type: "ADJUSTMENT", quantity,
        previous_quantity: "0", new_quantity: quantity, unit_cost: "80", average_cost: "80", movement_date: DAY,
        stock_adjustment_id: id, created_by_id: shop.userId, ...values,
      });
      await s.insert("inventory", {
        tenant_id: shop.tenantId, product_id: shop.productId, quantity, updated_at: new Date(),
      });
    };

    it("start as a draft, which can be changed and deleted", async () => {
      await assertRejected(run((s) => draftAdjustment(s, {
        status: "CONFIRMED", adjustment_number: "ADJ-X", financial_year_id: shop.yearId, unit_cost: "80",
        confirmed_at: new Date(), confirmed_by_id: shop.userId,
      })), /must be created as a draft/);
      const id = await run((s) => draftAdjustment(s));
      await run((s) => s.update("stock_adjustments", id, { quantity: "4", notes: "Counted twice" }));
      await run((s) => s.query("DELETE FROM stock_adjustments WHERE id = $1", [id]));
      assert.deepEqual(await run((s) => s.query("SELECT 1 FROM stock_adjustments")), []);
    });

    it("cannot be changed or deleted once confirmed, not even by the owner of the tables", async () => {
      const { adjustmentId } = await run((s) => openStock(s, shop, "10"));
      for (const change of [
        "UPDATE stock_adjustments SET notes = 'x'", "UPDATE stock_adjustments SET status = 'DRAFT'",
        "UPDATE stock_adjustments SET status = 'CANCELLED'", "DELETE FROM stock_adjustments",
      ]) {
        await assertRejected(run((s) => s.query(change)), /is CONFIRMED and cannot be changed/);
        await assertRejected(
          db.pool.query(`${change} WHERE id = $1`, [adjustmentId]), /is CONFIRMED and cannot be changed/);
      }
    });

    it("are confirmed only with a number, a year, a cost and who did it", async () => {
      const id = await run((s) => draftAdjustment(s));
      for (const column of ["adjustment_number", "financial_year_id", "unit_cost", "confirmed_at", "confirmed_by_id"]) {
        await assertRejected(run((s) => confirm(s, id, { [column]: null })), /stock_adjustments_lifecycle_check/);
      }
      await assertRejected(
        run((s) => s.update("stock_adjustments", id, { adjustment_number: "ADJ-1" })), /stock_adjustments_lifecycle_check/);
    });

    it("are confirmed together with exactly their movement, or not at all", async () => {
      const id = await run((s) => draftAdjustment(s, { quantity: "5" }));
      const unmatched = /and its movement do not match/;
      await assertRejected(run((s) => confirm(s, id)), unmatched);
      await assertRejected(run((s) => post(s, id, "5")), unmatched);
      const both = (quantity: string, values: Record<string, unknown> = {}) => run(async (s) => {
        await confirm(s, id);
        await post(s, id, quantity, values);
      });
      await assertRejected(both("6"), unmatched);
      await assertRejected(both("5", { unit_cost: "81" }), unmatched);
      await assertRejected(both("5", { movement_date: "2026-06-16" }), unmatched);
      await assertRejected(both("5", { movement_type: "OPENING_STOCK" }), unmatched);
      await both("5");
    });

    it("cannot come from a stock that would have been negative", async () => {
      const count = (counted_quantity: string, quantity: string) =>
        run((s) => draftAdjustment(s, { counted_quantity, quantity }));
      await count("3", "3");
      await count("0", "-3");
      await assertRejected(count("3", "4"), /stock_adjustments_counted_quantity_check/);
      await assertRejected(count("-1", "-4"), /stock_adjustments_counted_quantity_check/);
    });

    it("of another business can be neither read nor confirmed", async () => {
      const other = await createShop(db);
      const id = await run((s) => draftAdjustment(s));
      assert.deepEqual(await db.run(other.tenantId, (s) => s.query("SELECT 1 FROM stock_adjustments")), []);
      const { length } = await db.run(other.tenantId, (s) => s.query("UPDATE stock_adjustments SET notes = 'x' RETURNING id"));
      assert.equal(length, 0);
      await assertRejected(
        run((s) => confirm(s, id, { confirmed_by_id: other.userId })), /stock_adjustments_tenant_id_confirmed_by_id_fkey/);
    });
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
