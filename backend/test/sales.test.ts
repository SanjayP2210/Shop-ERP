import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { type Row, type Session, TestDatabase, assertRejected } from "./support/database.ts";
import {
  DAY, type Document, type Shop, cancelled, confirmSalesReturn, confirmedSale, createShop, draftSale,
  draftSalesReturn, next,
} from "./support/fixtures.ts";

// What the database itself guarantees for dispatches, discounts and returned goods, whoever writes them.
describe("sales and dispatches in the database", () => {
  let db: TestDatabase;
  let shop: Shop;
  let sale: Document;

  before(async () => { db = await TestDatabase.create(); });
  beforeEach(async () => {
    shop = await createShop(db);
    sale = await run((s) => confirmedSale(s, shop)); // 10 pieces.
  });
  after(() => db.drop());

  const run = <T>(work: (s: Session) => Promise<T>) => db.run(shop.tenantId, work);
  const addDispatch = (s: Session, of: Document = sale, values: Row = {}) =>
    s.insert("dispatches", {
      tenant_id: shop.tenantId, dispatch_number: next("DSP"), financial_year_id: shop.yearId, sale_id: of.id,
      dispatch_date: DAY, created_by_id: shop.userId, updated_at: new Date(), ...values,
    });
  const addLine = (s: Session, dispatchId: string, quantity: string, of: Document = sale) =>
    s.insert("dispatch_items", {
      tenant_id: shop.tenantId, sale_id: of.id, dispatch_id: dispatchId, sale_item_id: of.itemId, quantity,
    });
  const setDispatched = (s: Session, quantity: string) =>
    s.update("sale_items", sale.itemId, { dispatched_quantity: quantity });
  /** As the service writes one. */
  const dispatch = (quantity: string, total = quantity) => run(async (s) => {
    const id = await addDispatch(s);
    await addLine(s, id, quantity);
    await setDispatched(s, total);
    return id;
  });
  const cancelDispatch = (s: Session, id: string) => s.update("dispatches", id, {
    status: "CANCELLED", cancelled_at: new Date(), cancelled_by_id: shop.userId, cancellation_reason: "Not sent",
  });

  it("never lets more be dispatched than was sold", async () => {
    await dispatch("6");
    await assertRejected(dispatch("5", "11"), /sale_items_dispatched_quantity_check/);
    await dispatch("4", "10");
  });

  it("requires the dispatched quantity of a line to be that of its active dispatches", async () => {
    await assertRejected(run((s) => setDispatched(s, "1")), /does not match its dispatches/);
    await assertRejected(dispatch("2", "3"), /does not match its dispatches/);
    const id = await dispatch("2");
    await assertRejected(run((s) => cancelDispatch(s, id)), /does not match its dispatches/);
    await run(async (s) => {
      await cancelDispatch(s, id);
      await setDispatched(s, "0");
    });
  });

  it("keeps dispatches as they were written", async () => {
    const id = await dispatch("2");
    await assertRejected(run((s) => s.update("dispatches", id, { remarks: "changed" })), /cannot be edited/);
    await assertRejected(run((s) => s.query("DELETE FROM dispatches")), /permission denied/);
    await assertRejected(run((s) => s.query("UPDATE dispatch_items SET quantity = 3")), /permission denied/);
  });

  it("adds no lines to a cancelled dispatch", async () => {
    const id = await run((s) => addDispatch(s));
    await run((s) => cancelDispatch(s, id));
    await assertRejected(run((s) => addLine(s, id, "1")), /only to an active dispatch/);
  });

  it("rounds a total to whole rupees, by no more than half of one", async () => {
    const sold = (grandTotal: string, roundOff: string) =>
      run((s) => draftSale(s, shop, { grand_total: grandTotal, round_off: roundOff }));
    await assertRejected(sold("1181.26", "0"), /sales_whole_rupee_check/);
    await assertRejected(sold("1182.00", "0.74"), /sales_whole_rupee_check/);
  });

  it("dispatches only a confirmed sale", async () => {
    const draft = await run((s) => draftSale(s, shop));
    await assertRejected(run((s) => addDispatch(s, draft)), /for a confirmed sale/);
  });

  it("does not cancel a sale with an active dispatch or a confirmed return", async () => {
    await dispatch("2");
    await assertRejected(run((s) => s.update("sales", sale.id, { ...cancelled(shop), outstanding_amount: "0" })),
      /has a dispatch or a return/);
    const other = await run((s) => confirmedSale(s, shop));
    await run(async (s) => {
      const salesReturn = await draftSalesReturn(s, shop, other);
      await confirmSalesReturn(s, shop, salesReturn.id);
    });
    await assertRejected(run((s) => s.update("sales", other.id, { ...cancelled(shop), outstanding_amount: "0" })),
      /has a dispatch or a return/);
  });

  it("confirms an exceptional discount only with who allowed it", async () => {
    const values = { effective_discount_percent: "5.0001" };
    await assertRejected(run((s) => confirmedSale(s, shop, values)), /sales_discount_authorization_check/);
    await run((s) => confirmedSale(s, shop, { ...values, discount_authorized_by_id: shop.userId }));
    await run((s) => confirmedSale(s, shop, { effective_discount_percent: "5" }));
  });

  it("restocks exactly the goods recorded as sellable", async () => {
    await assertRejected(run(async (s) => {
      const salesReturn = await draftSalesReturn(s, shop, sale);
      await s.update("sales_return_items", salesReturn.itemId, { disposition: "DAMAGED" });
    }), /sales_return_items_disposition_check/);
  });

  it("hides dispatches from other businesses and refuses their records", async () => {
    await dispatch("2");
    const other = await createShop(db);
    const count = (tenantId: string | null) => db.run(tenantId, (s) =>
      s.query("SELECT (SELECT count(*) FROM dispatches) + (SELECT count(*) FROM dispatch_items) AS rows"));
    assert.deepEqual(await count(other.tenantId), [{ rows: "0" }]);
    assert.deepEqual(await count(null), [{ rows: "0" }]);
    await assertRejected(db.run(other.tenantId, (s) => addDispatch(s)), /for a confirmed sale/);
    await assertRejected(db.run(other.tenantId, (s) => s.insert("dispatches", {
      tenant_id: shop.tenantId, dispatch_number: next("DSP"), financial_year_id: shop.yearId, sale_id: sale.id,
      dispatch_date: DAY, created_by_id: shop.userId, updated_at: new Date(),
    })), /row-level security|for a confirmed sale/);
  });
});
