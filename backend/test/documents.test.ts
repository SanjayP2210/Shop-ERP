import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { TestDatabase, assertRejected } from "./support/database.ts";
import {
  type Shop, TOTAL, cancelled, confirmPurchase, confirmSale, confirmSalesReturn, confirmedSale, createShop,
  draftPurchase, draftSale, draftSalesReturn, insertAllocation, insertCustomer, insertPayment, next,
} from "./support/fixtures.ts";

describe("purchases, sales and returns", () => {
  let db: TestDatabase;
  let shop: Shop;

  before(async () => {
    db = await TestDatabase.create();
    shop = await createShop(db);
  });
  after(() => db.drop());

  const run = <T>(work: Parameters<typeof db.run<T>>[1]) => db.run(shop.tenantId, work);

  it("confirms a draft whose lines match its totals", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    const [row] = await run((s) => s.query("SELECT status, payment_status, outstanding_amount FROM sales WHERE id = $1", [sale.id]));
    assert.deepEqual(row, { status: "CONFIRMED", payment_status: "UNPAID", outstanding_amount: TOTAL });
  });

  it("refuses to confirm when lines are missing or do not match", async () => {
    await assertRejected(run(async (s) => {
      const sale = await draftSale(s, shop);
      await s.query("DELETE FROM sale_items WHERE id = $1", [sale.itemId]);
      await confirmSale(s, shop, sale.id);
    }), /no lines or its totals/);
    await assertRejected(run(async (s) => {
      const sale = await draftSale(s, shop, { taxable_amount: "1124.00", discount_amount: "126.00", grand_total: "1180.00" });
      await confirmSale(s, shop, sale.id, { outstanding_amount: "1180.00" });
    }), /no lines or its totals/);
  });

  it("refuses a document created directly as confirmed", () =>
    assertRejected(run((s) => draftSale(s, shop, { status: "CONFIRMED" })), /must be created as a draft/));

  it("rejects totals that do not add up", async () => {
    await assertRejected(run((s) => draftSale(s, shop, { grand_total: "1181.01" })), /sales_totals_check/);
    await assertRejected(run((s) => draftSale(s, shop, { discount_amount: "124.99" })), /sales_discount_check/);
    await assertRejected(run((s) => draftSale(s, shop, {}, { line_total: "1181.27" })), /sale_items_amounts_check/);
    await assertRejected(run((s) => draftSale(s, shop, {}, { gross_amount: "1250.01" })), /sale_items_pricing_check/);
  });

  it("rejects CGST and SGST on an inter-state sale", () =>
    assertRejected(run((s) => draftSale(s, shop, { supply_type: "INTER_STATE" })), /sales_supply_type_check/));

  it("accepts tax-inclusive prices", () =>
    run(async (s) => {
      const amounts = { taxable_amount: "100.00", cgst_amount: "2.50", sgst_amount: "2.50" };
      const sale = await draftSale(s, shop, {
        ...amounts, prices_include_tax: true, subtotal: "105.00", discount_amount: "0", total_tax: "5.00",
        round_off: "0", grand_total: "105.00",
      }, {
        ...amounts, quantity: "1", unit_price: "105", gross_amount: "105.00", line_discount_amount: "0", line_total: "105.00",
      });
      await confirmSale(s, shop, sale.id, { outstanding_amount: "105.00" });
    }));

  it("does not allow a confirmed document or its lines to be edited or deleted", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    const attempts = [
      "UPDATE sales SET invoice_date = '2026-07-01' WHERE id = $1",
      "UPDATE sales SET status = 'DRAFT' WHERE id = $1",
      "DELETE FROM sales WHERE id = $1",
      "UPDATE sale_items SET product_name = 'x' WHERE sale_id = $1",
      "DELETE FROM sale_items WHERE sale_id = $1",
    ];
    for (const sql of attempts) {
      await assertRejected(run((s) => s.query(sql, [sale.id])), /cannot be edited|cannot return|cannot be deleted|cannot change/);
    }
    await assertRejected(run((s) => s.insert("sale_items", {
      tenant_id: shop.tenantId, sale_id: sale.id, line_number: 2, product_id: shop.productId, product_name: "x",
      product_code: "x", unit_symbol: "pc", quantity: "1", unit_price: "0", gross_amount: "0", gst_rate: "0",
      taxable_amount: "0", line_total: "0", updated_at: new Date(),
    })), /cannot change/);
    await run((s) => s.update("sales", sale.id, { notes: "Delivered to ward 3" }));
  });

  it("deletes a draft together with its lines", async () => {
    const sale = await run((s) => draftSale(s, shop));
    await run((s) => s.query("DELETE FROM sales WHERE id = $1", [sale.id]));
    assert.deepEqual(await run((s) => s.query("SELECT id FROM sale_items WHERE id = $1", [sale.itemId])), []);
  });

  it("keeps a cancelled document, with a reason, and never reopens it", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    await assertRejected(
      run((s) => s.update("sales", sale.id, { ...cancelled(shop), outstanding_amount: "0", cancellation_reason: null })),
      /sales_lifecycle_check/);
    await run((s) => s.update("sales", sale.id, { ...cancelled(shop), outstanding_amount: "0" }));
    await assertRejected(run((s) => s.update("sales", sale.id, { status: "CONFIRMED" })), /cannot be edited/);
  });

  it("keeps document values when the product changes later", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    await run((s) => s.update("products", shop.productId, { name: "Renamed", selling_price: "999", gst_rate: "18" }));
    const [row] = await run((s) => s.query("SELECT product_name, unit_price, gst_rate FROM sale_items WHERE id = $1", [sale.itemId]));
    assert.deepEqual(row, { product_name: "Test Product", unit_price: "125.0000", gst_rate: "5.0000" });
  });

  it("never reuses an invoice number", async () => {
    const invoice_number = next("DUP");
    const confirm = () => run(async (s) => {
      const sale = await draftSale(s, shop);
      await confirmSale(s, shop, sale.id, { invoice_number });
      return sale;
    });
    const first = await confirm();
    await run((s) => s.update("sales", first.id, { ...cancelled(shop), outstanding_amount: "0" }));
    await assertRejected(confirm(), /sales_tenant_id_invoice_number_key/);
  });

  it("confirms a supplier invoice number once, and never cancels a purchase", async () => {
    const confirm = (supplier_invoice_number: string) => run(async (s) => {
      const purchase = await draftPurchase(s, shop, { supplier_invoice_number });
      await confirmPurchase(s, shop, purchase.id);
      return purchase;
    });
    const first = await confirm("AB/12");
    await assertRejected(confirm(" ab/12 "), /purchases_supplier_invoice_confirmed_key/);
    const cancel = () => run((s) => s.update("purchases", first.id, { ...cancelled(shop), outstanding_amount: "0" }));
    await assertRejected(cancel(), /is corrected, not cancelled/);
  });

  it("keeps payment status and outstanding consistent", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    const settle = (values: Record<string, string>) => run((s) => s.update("sales", sale.id, values));
    await assertRejected(settle({ payment_status: "PAID" }), /sales_settlement_check/);
    await assertRejected(settle({ paid_amount: "1181.01", outstanding_amount: "-0.01", payment_status: "PAID" }), /sales_settlement_check/);
    const partly = { paid_amount: "181.00", outstanding_amount: "1000.00", payment_status: "PARTIALLY_PAID" };
    await assertRejected(settle(partly), /does not match its allocations/);
    const pay = (amount: string) => run(async (s) => insertAllocation(s, shop, {
      source_payment_id: await insertPayment(s, shop, { amount }), target_sale_id: sale.id, amount,
    }));
    const settled = () => run((s) => s.query(
      "SELECT paid_amount, credited_amount, outstanding_amount, payment_status FROM sales WHERE id = $1", [sale.id]));
    await pay("181.00");
    assert.deepEqual(await settled(), [{ ...partly, credited_amount: "0.00" }]);
    await pay("1000.00");
    assert.deepEqual(await settled(), [
      { paid_amount: "1181.00", credited_amount: "0.00", outstanding_amount: "0.00", payment_status: "PAID" },
    ]);
  });

  it("cannot return more than was sold", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    await run((s) => s.update("sale_items", sale.itemId, { returned_quantity: "10", dispatchable_quantity: "0" }));
    await assertRejected(
      run((s) => s.query("UPDATE sale_items SET returned_quantity = returned_quantity + 0.001 WHERE id = $1", [sale.itemId])),
      /sale_items_returned_quantity_check/);
  });

  it("serializes concurrent returns of the same line", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    const returnSix = () => run(async (s) => {
      await s.query("SELECT id FROM sales WHERE id = $1 FOR UPDATE", [sale.id]);
      await s.query(`UPDATE sale_items SET returned_quantity = returned_quantity + 6,
        dispatchable_quantity = GREATEST(dispatchable_quantity - 6, 0) WHERE id = $1`, [sale.itemId]);
    });
    const results = await Promise.allSettled([returnSix(), returnSix()]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  });

  it("ties a return to its original document, line and customer", async () => {
    const [sale, other, stranger] = await run(async (s) => [
      await confirmedSale(s, shop), await confirmedSale(s, shop), await insertCustomer(s, shop.tenantId),
    ] as const);
    await assertRejected(
      run((s) => draftSalesReturn(s, shop, { id: sale.id, itemId: other.itemId })), /sales_return_items_.*sale_item_id_fkey/);
    await assertRejected(
      run((s) => draftSalesReturn(s, shop, sale, { customer_id: stranger })), /sales_returns_.*sale_id_fkey/);
  });

  it("confirms a return and limits how much of its credit is used", async () => {
    const sale = await run((s) => confirmedSale(s, shop));
    const credit = await run((s) => draftSalesReturn(s, shop, sale));
    const payment = await run((s) => insertPayment(s, shop));
    await run((s) => insertAllocation(s, shop, { source_payment_id: payment, target_sale_id: sale.id, amount: "181.00" }));
    await run(async (s) => {
      await confirmSalesReturn(s, shop, credit.id, { applied_amount: "1000.00" });
      await s.update("sales", sale.id, { credited_amount: "1000.00", outstanding_amount: "0", payment_status: "PAID" });
    });
    await run(async (s) => insertAllocation(s, shop, {
      source_sales_return_id: credit.id, target_sale_id: (await confirmedSale(s, shop)).id, amount: "181.00",
    }));
    await assertRejected(
      run((s) => s.update("sales_returns", credit.id, { allocated_amount: "181.01" })), /sales_returns_credit_check/);
  });
});
