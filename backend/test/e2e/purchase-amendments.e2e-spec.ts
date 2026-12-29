import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { Money } from "../support/money.ts";
import { overlapping } from "../support/overlap.ts";
import {
  BILLS,
  INVENTORY,
  type Purchasing,
  TODAY,
  YEAR,
  data,
  daysAgo,
  inDays,
  outcomes,
} from "../support/purchasing.ts";

// Corrections of confirmed purchase bills: the 30 days, and that nothing confirmed changes or disappears.
describe("corrected purchase bills", () => {
  let p: Purchasing;
  let m: Money;

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
  });
  afterAll(() => p?.stop());

  const amend = (bill: Row, values: Row, browser = p.admin, key?: string) => {
    const { supplierId, supplierInvoiceNumber, invoiceDate, purchaseDate } = bill;
    const request = browser.post(`${BILLS}/${bill.id as string}/amend`, {
      ...{ supplierId, supplierInvoiceNumber, invoiceDate, purchaseDate, reason: "Typing error" },
      ...values,
    });
    return key ? request.set("Idempotency-Key", key) : request;
  };
  const get = async (id: unknown, browser = p.admin) => data(await browser.get(`${BILLS}/${id as string}`), 200);
  const ledger = (supplierId: unknown) =>
    p.sql(
      "SELECT entry_type, entry_date::text AS date, debit, credit FROM supplier_ledger_entries WHERE supplier_id = $1 ORDER BY posting_seq",
      [supplierId],
    );
  const owed = async (supplierId: unknown) => {
    const [row] = await p.sql(
      "SELECT coalesce(sum(credit - debit), 0)::text AS owed FROM supplier_ledger_entries WHERE supplier_id = $1",
      [supplierId],
    );
    return row!.owed;
  };
  /** As if the bill had been entered this many days ago. No request can do that. */
  const age = (id: unknown, days: number, column = "created_at", table = "purchases") =>
    p.sql(`BEGIN; SET LOCAL session_replication_role = replica;
      UPDATE ${table} SET ${column} = ${column} - interval '${days} days' WHERE id = '${id as string}'; COMMIT`);
  const fresh = async (values: Row = {}) => {
    const [productId, supplierId] = [await p.product(), await p.supplier({ gstin: null })];
    const bill = await p.confirmedBill({
      supplierId,
      items: [{ productId, quantity: "10", unitPrice: "800", gstRate: "5" }],
      ...values,
    });
    return { productId, supplierId, bill };
  };
  const sell = async (productId: string, quantity: string) => {
    const sale = {
      customerId: p.shop.customerId,
      invoiceDate: TODAY,
      items: [{ productId, quantity, unitPrice: "1000" }],
    };
    const { id } = data(await p.admin.post("/api/v1/sales", sale), 201);
    data(await p.admin.post(`/api/v1/sales/${id}/confirm`, {}), 200);
  };

  it("replaces the bill and takes its stock and debt back with new entries", async () => {
    const { productId, supplierId, bill } = await fresh();
    expect(bill).toMatchObject({ editBlockedBy: null, editableUntil: inDays(30), amends: null, amendedBy: null });
    const before = await p.movements(productId);

    const corrected = data(
      await amend(bill, { items: [{ productId, quantity: "10", unitPrice: "80", gstRate: "5" }] }),
      201,
    );
    expect(corrected).toMatchObject({
      status: "CONFIRMED",
      grandTotal: "840",
      outstandingAmount: "840",
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      amends: { id: bill.id, purchaseNumber: bill.purchaseNumber },
      editBlockedBy: null,
    });
    expect(corrected.purchaseNumber).toMatch(new RegExp(`^PUR/${YEAR}/`));
    expect(corrected.purchaseNumber).not.toBe(bill.purchaseNumber);

    // The old bill keeps every amount and line.
    const old = await get(bill.id);
    expect(old).toMatchObject({
      status: "CANCELLED",
      purchaseNumber: bill.purchaseNumber,
      grandTotal: "8400",
      outstandingAmount: "0",
      cancellationReason: "Typing error",
      cancelledById: p.adminAccount.id,
      amendedBy: { id: corrected.id, purchaseNumber: corrected.purchaseNumber },
      editBlockedBy: "CANCELLED",
    });
    expect(old.items).toEqual(bill.items);

    // The old movements are untouched, and the average cost is that of the corrected price alone.
    const movements = await p.movements(productId);
    expect(movements.slice(0, before.length)).toEqual(before);
    expect(movements.map((row) => [row.movement_type, row.quantity, row.average_cost])).toEqual([
      ["PURCHASE", "10.000", "800.0000"],
      ["PURCHASE", "10.000", "440.0000"],
      ["REVERSAL", "-10.000", "80.0000"],
    ]);
    expect(movements[2]!.reverses_movement_id).toBe(movements[0]!.id);
    expect(await p.stock(productId)).toBe("10.000");
    expect((await ledger(supplierId)).map(({ entry_type, debit, credit }) => [entry_type, debit, credit])).toEqual([
      ["PURCHASE", "0.00", "8400.00"],
      ["REVERSAL", "8400.00", "0.00"],
      ["PURCHASE", "0.00", "840.00"],
    ]);
    expect(await owed(supplierId)).toBe("840.00");

    const actions = async (id: unknown) => (await p.audits(id as string)).map(({ action }) => action);
    expect(await actions(bill.id)).toEqual(expect.arrayContaining(["purchase.confirm", "purchase.amend"]));
    expect(await actions(corrected.id)).toEqual(expect.arrayContaining(["purchase.create", "purchase.confirm"]));
    const audit = (await p.audits(bill.id)).find(({ action }) => action === "purchase.amend");
    expect(audit).toMatchObject({ after: { status: "CANCELLED", reason: "Typing error", amendedById: corrected.id } });
    await p.reconcile();
  });

  it("dates the reversal like the bill, so that the balance of every day is right", async () => {
    const purchaseDate = daysAgo(5);
    const { productId, supplierId, bill } = await fresh({ purchaseDate, invoiceDate: purchaseDate });
    data(await amend(bill, { items: [{ productId, quantity: "1", unitPrice: "100", gstRate: "0" }] }), 201);
    expect((await ledger(supplierId)).map(({ date }) => date)).toEqual([purchaseDate, purchaseDate, purchaseDate]);
    const dates = "SELECT DISTINCT movement_date::text AS date FROM stock_movements WHERE product_id = $1";
    expect(await p.sql(dates, [productId])).toEqual([{ date: purchaseDate }]);
    const path = `/api/v1/supplier-ledgers/${supplierId}?dateTo=${daysAgo(1)}`;
    expect(data(await p.admin.get(path), 200).closingBalance).toBe("100");
  });

  it("corrects the supplier, the product and the date", async () => {
    const { productId, supplierId, bill } = await fresh();
    const [other, right] = [await p.supplier(), await p.product()];
    const items = [{ productId: right, quantity: "4", unitPrice: "50", gstRate: "0" }];
    const values = { supplierId: other, purchaseDate: daysAgo(1), invoiceDate: daysAgo(2), items };
    data(await amend(bill, values), 201);
    expect([await owed(supplierId), await owed(other)]).toEqual(["0.00", "200.00"]);
    expect([await p.stock(productId), await p.stock(right)]).toEqual(["0.000", "4.000"]);
    await p.reconcile();
  });

  describe("the 30 days", () => {
    it("allow a correction on the last day, and by users who may not backdate", async () => {
      const purchaseDate = daysAgo(30);
      const { productId, bill } = await fresh();
      await p.sql(`BEGIN; SET LOCAL session_replication_role = replica;
        UPDATE purchases SET purchase_date = '${purchaseDate}', invoice_date = '${purchaseDate}' WHERE id = '${bill.id}';
        UPDATE supplier_ledger_entries SET entry_date = '${purchaseDate}' WHERE purchase_id = '${bill.id}'; COMMIT`);
      await age(bill.id, 30);
      const old = await get(bill.id);
      expect(old).toMatchObject({ editBlockedBy: null, editableUntil: TODAY });
      const items = [{ productId, quantity: "10", unitPrice: "81", gstRate: "5" }];
      // Another old date is backdating like any other.
      const moved = { items, purchaseDate: daysAgo(29) };
      await p.refused(() => amend(old, moved), 403, "BACKDATING_NOT_ALLOWED", "purchaseDate");
      data(await amend(old, { items }), 201);
    });

    it("are over on day 31, also for the owner and for requests to the API", async () => {
      const { productId, bill } = await fresh();
      await age(bill.id, 31);
      expect(await get(bill.id)).toMatchObject({ editBlockedBy: "WINDOW_CLOSED", editableUntil: daysAgo(1) });
      const items = [{ productId, quantity: "10", unitPrice: "80", gstRate: "5" }];
      for (const browser of [p.admin, p.owner]) {
        await p.refused(() => amend(bill, { items }, browser), 409, "PURCHASE_EDIT_WINDOW_CLOSED");
      }
    });

    it("are not extended by a correction", async () => {
      const { productId, bill } = await fresh();
      const line = (unitPrice: string) => ({ items: [{ productId, quantity: "10", unitPrice, gstRate: "5" }] });
      await age(bill.id, 30);
      const second = data(await amend(bill, line("90")), 201);
      expect(second.editableUntil).toBe(TODAY);
      await age(second.id, 1, "first_entered_at");
      await p.refused(() => amend(second, line("95")), 409, "PURCHASE_EDIT_WINDOW_CLOSED");
    });

    it("allow changing a draft on the last day", async () => {
      const draft = await p.draftBill();
      await age(draft.id, 30);
      expect(await get(draft.id)).toMatchObject({ status: "DRAFT", editBlockedBy: null, editableUntil: TODAY });
      data(await p.admin.patch(`${BILLS}/${draft.id}`, { notes: "Just in time" }), 200);
      expect(await get(draft.id)).toMatchObject({ notes: "Just in time", editBlockedBy: null, editableUntil: TODAY });
    });

    it("are over on day 31 for drafts too, which can still be confirmed or deleted", async () => {
      const [draft, unwanted] = [await p.draftBill(), await p.draftBill()];
      for (const { id } of [draft, unwanted]) await age(id, 31);
      const old = await get(draft.id);
      expect(old).toMatchObject({ status: "DRAFT", editBlockedBy: "WINDOW_CLOSED", editableUntil: daysAgo(1) });
      for (const browser of [p.admin, p.owner]) {
        const change = () => browser.patch(`${BILLS}/${draft.id}`, { notes: "Late" });
        await p.refused(change, 409, "PURCHASE_EDIT_WINDOW_CLOSED");
      }
      expect(await get(draft.id)).toEqual(old);
      expect((await p.audits(draft.id)).map(({ action }) => action)).toEqual(["purchase.create"]);

      const confirmed = data(await p.admin.post(`${BILLS}/${draft.id}/confirm`, {}), 200);
      // Confirming does not start another 30 days.
      expect(confirmed).toMatchObject({ status: "CONFIRMED", editBlockedBy: "WINDOW_CLOSED" });
      expect((await p.admin.delete(`${BILLS}/${unwanted.id}`)).status).toBe(200);
    });

    it("do not apply to sales bills", async () => {
      const items = [{ productId: await p.product(), quantity: "1", unitPrice: "100" }];
      const request = { customerId: p.shop.customerId, invoiceDate: TODAY, items };
      const { id } = data(await p.admin.post("/api/v1/sales", request), 201);
      await age(id, 31, "created_at", "sales");
      data(await p.admin.patch(`/api/v1/sales/${id}`, { notes: "Later" }), 200);
    });
  });

  describe("goods that have moved", () => {
    it("allow less, as long as what was sold is covered", async () => {
      const { productId, bill } = await fresh();
      await sell(productId, "4");
      const line = (quantity: string) => ({ items: [{ productId, quantity, unitPrice: "800", gstRate: "5" }] });
      await p.refused(() => amend(bill, line("3")), 409, "PURCHASE_GOODS_USED");
      data(await amend(bill, line("5")), 201);
      expect(await p.stock(productId)).toBe("1.000");
      await p.reconcile();
    });

    it("refuse a cost that the stock cannot carry any more", async () => {
      const { productId, bill } = await fresh();
      await sell(productId, "9");
      const items = [{ productId, quantity: "10", unitPrice: "80", gstRate: "5" }];
      await p.refused(() => amend(bill, { items }), 409, "COST_NOT_CORRECTABLE");
    });
  });

  it("refuses a bill with a return, a payment or no change, and one that is not confirmed", async () => {
    const { productId, supplierId, bill } = await fresh();
    const items = [{ productId, quantity: "9", unitPrice: "800", gstRate: "5" }];
    const draft = await p.draftReturn(bill, "1");
    await p.refused(() => amend(bill, { items }), 409, "PURCHASE_HAS_RETURNS");
    expect((await get(bill.id)).editBlockedBy).toBe("RETURNS");
    await p.admin.delete(`/api/v1/purchase-returns/${draft.id}`);

    const allocations = [{ type: "PURCHASE", id: bill.id, amount: "100" }];
    const payment = data(await m.send("supplier-payments", m.supplierPayment(supplierId, "100", { allocations })), 201);
    await p.refused(() => amend(bill, { items }), 409, "PURCHASE_HAS_PAYMENTS");
    expect((await get(bill.id)).editBlockedBy).toBe("PAYMENTS");
    const [allocation] = payment.allocations;
    const release = `/api/v1/payment-allocations/${allocation.id}/release`;
    data(await p.admin.post(release, { reason: "To correct the bill" }), 200);

    const same = [{ productId, quantity: "10.000", unitPrice: "800.00", gstRate: "5" }];
    await p.refused(() => amend(bill, { items: same }), 400, "NOTHING_CHANGED");
    const corrected = data(await amend(bill, { items }), 201);
    await p.refused(() => amend(bill, { items }), 409, "PURCHASE_BILL_NOT_CONFIRMED");
    // What was released can pay for the corrected bill.
    const targets = [{ type: "PURCHASE", id: corrected.id, amount: "100" }];
    const again = { partyKind: "supplier", source: { type: "PAYMENT", id: payment.id }, targets };
    data(await m.send("payment-allocations", again), 201);
    expect((await get(corrected.id)).outstandingAmount).toBe("7460");
    const unconfirmed = await p.draftBill();
    await p.refused(() => amend(unconfirmed, { items }), 409, "PURCHASE_BILL_NOT_CONFIRMED");
  });

  it("corrects the expiry date of a batch only while all of its goods came with the bill", async () => {
    const productId = await p.product({ track_batches: true });
    const line = (values: Row = {}) => ({
      productId,
      quantity: "10",
      unitPrice: "80",
      batchNumber: "LOT-1",
      expiryDate: inDays(100),
      ...values,
    });
    const bill = await p.confirmedBill({ items: [line()] });
    const corrected = data(await amend(bill, { items: [line({ expiryDate: inDays(200), mrp: "120" })] }), 201);
    const batchId = corrected.items[0].batchId as string;
    expect(batchId).toBe(bill.items[0].batchId);
    const batch = async () => data(await p.admin.get(`${INVENTORY}/batches/${batchId}`), 200);
    expect(await batch()).toMatchObject({ expiryDate: inDays(200), mrp: "120", quantity: "10" });
    // The cancelled bill still says what was entered.
    expect((await get(bill.id)).items[0].expiryDate).toBe(inDays(100));

    await p.confirmedBill({ items: [line({ expiryDate: inDays(200) })] });
    const wrong = { items: [line({ expiryDate: inDays(300), mrp: "120" })] };
    await p.refused(() => amend(corrected, wrong), 409, "BATCH_MISMATCH", "items.0.expiryDate");
    expect((await batch()).expiryDate).toBe(inDays(200));
    await p.reconcile();
  });

  it("takes over details of the creditor and the product that were corrected since", async () => {
    const { productId, supplierId, bill } = await fresh();
    const items = [{ productId, quantity: "10", unitPrice: "800", gstRate: "5" }];
    expect(bill.supplierGstin).toBeNull();
    await p.refused(() => amend(bill, { items }), 400, "NOTHING_CHANGED");

    data(await p.admin.patch(`/api/v1/suppliers/${supplierId}`, { gstin: "24CCCCC0000C1Z5" }), 200);
    const registered = data(await amend(bill, { items }), 201);
    expect(registered).toMatchObject({ supplierGstin: "24CCCCC0000C1Z5", grandTotal: bill.grandTotal });
    expect((await get(bill.id)).supplierGstin).toBeNull();

    data(await p.admin.patch(`/api/v1/products/${productId}`, { hsnCode: "4015" }), 200);
    const classified = data(await amend(registered, { items }), 201);
    expect(classified.items[0].hsnCode).toBe("4015");
    await p.refused(() => amend(classified, { items }), 400, "NOTHING_CHANGED");
    expect([await p.stock(productId), await owed(supplierId)]).toEqual(["10.000", "8400.00"]);
    await p.reconcile();
  });

  it("keeps a line discount that was entered earlier", async () => {
    const { productId, bill } = await fresh();
    const line = { productId, quantity: "10", unitPrice: "800", gstRate: "0", discountAmount: "50" };
    const discounted = data(await amend(bill, { items: [line] }), 201);
    expect(discounted).toMatchObject({ discountAmount: "50", grandTotal: "7950" });
    const noted = data(await amend(discounted, { items: [line], notes: "Checked" }), 201);
    expect(noted).toMatchObject({ discountAmount: "50", grandTotal: "7950", notes: "Checked" });
  });

  it("is saved completely or not at all", async () => {
    const { productId, bill } = await fresh();
    const items = [{ productId, quantity: "9", unitPrice: "800", gstRate: "5" }];
    for (const table of ["stock_movements", "supplier_ledger_entries"]) {
      const restore = await p.failing(table, "P0001");
      const before = await p.state();
      expect((await amend(bill, { items })).status).toBe(500);
      expect(await p.state()).toEqual(before);
      await restore();
    }
    // Another confirmed bill has the invoice number.
    const { supplierInvoiceNumber } = await p.confirmedBill({ supplierId: bill.supplierId, items });
    const values = { items, supplierInvoiceNumber };
    await p.refused(() => amend(bill, values), 409, "SUPPLIER_INVOICE_EXISTS", "supplierInvoiceNumber");
  });

  it("happens once, however often and by whomever it is sent", async () => {
    const { productId, bill } = await fresh();
    const items = [{ productId, quantity: "9", unitPrice: "800", gstRate: "5" }];
    const key = randomUUID();
    const first = data(await amend(bill, { items }, p.admin, key), 201);
    expect(data(await amend(bill, { items }, p.admin, key), 201).id).toBe(first.id);

    const responses = await overlapping(p.database.owner, p.shop.tenantId, [
      () => amend(first, { items, notes: "One" }),
      () => amend(first, { items, notes: "Two" }),
    ]);
    expect(outcomes(responses)).toEqual(["201", "409 PURCHASE_BILL_NOT_CONFIRMED"]);
    expect(await p.stock(productId)).toBe("9.000");
    await p.reconcile();
  });

  it("needs all three permissions, and ends at the business", async () => {
    const { productId, bill } = await fresh();
    const items = [{ productId, quantity: "9", unitPrice: "800", gstRate: "5" }];
    const [update, cancel, confirm] = ["purchases:update", "purchases:cancel", "purchases:confirm"] as const;
    for (const codes of [
      [update, cancel],
      [update, confirm],
      [cancel, confirm],
    ]) {
      const browser = await p.userWith(...codes);
      await p.refused(() => amend(bill, { items }, browser), 403, "FORBIDDEN");
    }
    await p.refused(() => amend(bill, { items }, p.staff), 403, "FORBIDDEN");
    await p.refused(() => amend(bill, { items }, p.outsider), 404, "PURCHASE_BILL_NOT_FOUND");
    const { status, body } = await amend(bill, { items, reason: " " });
    expect([status, body.errors[0].field]).toEqual([400, "reason"]);

    // Without the permission to see costs, the answer has no amounts.
    const browser = await p.userWith(update, cancel, confirm);
    const answer = data(await amend(bill, { items }, browser), 201);
    expect(answer).not.toHaveProperty("grandTotal");
    expect(answer.items[0]).not.toHaveProperty("unitPrice");
  });
});
