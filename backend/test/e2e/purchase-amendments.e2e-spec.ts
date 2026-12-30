import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { Money } from "../support/money.ts";
import { overlapping } from "../support/overlap.ts";
import { BILLS, INVENTORY, type Purchasing, TODAY, data, daysAgo, inDays, outcomes } from "../support/purchasing.ts";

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
    const { supplierInvoiceNumber, revision } = bill;
    const request = browser.post(`${BILLS}/${bill.id as string}/amend`, {
      ...{ supplierInvoiceNumber, revision, reason: "Typing error" },
      ...values,
    });
    return key ? request.set("Idempotency-Key", key) : request;
  };
  const line = (productId: string, quantity: string, unitPrice: string, values: Row = {}) => ({
    ...{ productId, quantity, unitPrice, gstRate: "5" },
    ...values,
  });
  const history = async (id: unknown, browser = p.admin) =>
    data(await browser.get(`${BILLS}/${id as string}/corrections`), 200);
  /** The average cost of all stock of the product now. */
  const averageCost = async (productId: string) => (await p.movements(productId)).at(-1)!.average_cost;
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
  const sell = async (productId: string, quantity: string, batchId?: string) => {
    const sale = {
      customerId: p.shop.customerId,
      invoiceDate: TODAY,
      items: [{ productId, batchId, quantity, unitPrice: "1000" }],
    };
    const { id } = data(await p.admin.post("/api/v1/sales", sale), 201);
    return data(await p.admin.post(`/api/v1/sales/${id}/confirm`, {}), 200);
  };
  const sales = (productId: string) =>
    p.sql(
      "SELECT s.*, i.unit_cost, i.line_total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.product_id = $1 ORDER BY s.id",
      [productId],
    );

  it("keeps the bill, its number and dates, and what it said before", async () => {
    const billDate = daysAgo(5);
    const { productId, supplierId, bill } = await fresh({ purchaseDate: billDate, invoiceDate: billDate });
    expect(bill).toMatchObject({
      ...{ editBlockedBy: null, editableUntil: inDays(30), revision: 0, modifiedBillDate: null },
    });
    const [entries, movements] = [await ledger(supplierId), await p.movements(productId)];

    const corrected = data(await amend(bill, { items: [line(productId, "10", "80")], notes: "Checked" }), 200);
    expect(corrected).toMatchObject({
      ...{
        id: bill.id,
        purchaseNumber: bill.purchaseNumber,
        status: "CONFIRMED",
        supplierId,
        createdAt: bill.createdAt,
      },
      ...{ invoiceDate: billDate, purchaseDate: billDate, modifiedBillDate: TODAY, revision: 1, notes: "Checked" },
      ...{ grandTotal: "840", outstandingAmount: "840", paymentStatus: "UNPAID", cancelledAt: null },
      ...{ financialYear: bill.financialYear, confirmedAt: bill.confirmedAt, confirmedById: bill.confirmedById },
    });
    // Still the same line.
    expect(corrected.items).toEqual([
      expect.objectContaining({ id: bill.items[0].id, unitPrice: "80", lineNumber: 1 }),
    ]);
    expect(await p.sql("SELECT id FROM purchases WHERE supplier_id = $1", [supplierId])).toHaveLength(1);

    const [correction, ...others] = await history(bill.id);
    expect(others).toEqual([]);
    expect(correction).toMatchObject({
      ...{ revision: 1, purchaseNumber: bill.purchaseNumber, billDate, modifiedBillDate: TODAY },
      ...{ reason: "Typing error", createdById: p.adminAccount.id, createdAt: expect.any(String) },
      ...{ totalDifference: "-7560", costDifference: "-7200", stockAdjustment: "-7200" },
      before: { grandTotal: "8400", totalTax: "400", notes: null, invoiceDate: billDate },
      after: { grandTotal: "840", totalTax: "40", notes: "Checked", invoiceDate: billDate },
      ledgerEntryId: expect.any(String),
    });
    expect(correction.before.items).toEqual([
      expect.objectContaining({
        productId,
        quantity: "10",
        unitPrice: "800",
        taxableAmount: "8000",
        lineTotal: "8400",
      }),
    ]);
    expect(correction.after.items).toEqual([
      expect.objectContaining({ quantity: "10", unitPrice: "80", gstRate: "5" }),
    ]);
    expect(correction.lines).toEqual([
      expect.objectContaining({
        ...{ purchaseItemId: bill.items[0].id, previousQuantity: "10", newQuantity: "10", remainingQuantity: "10" },
        ...{
          previousUnitCost: "800",
          newUnitCost: "80",
          stockAdjustment: "-7200",
          stockMovementId: expect.any(String),
        },
      }),
    ]);

    // Everything that was posted stays, and the difference is posted today.
    expect((await ledger(supplierId)).slice(0, entries.length)).toEqual(entries);
    expect((await ledger(supplierId)).at(-1)).toEqual({
      ...{ entry_type: "PURCHASE_CORRECTION", date: TODAY, debit: "7560.00", credit: "0.00" },
    });
    expect(await owed(supplierId)).toBe("840.00");
    expect((await p.movements(productId)).slice(0, movements.length)).toEqual(movements);
    expect((await p.movements(productId)).at(-1)).toMatchObject({
      ...{ movement_type: "PURCHASE_CORRECTION", quantity: "0.000", new_quantity: "10.000", average_cost: "80.0000" },
    });
    expect(await p.stock(productId)).toBe("10.000");

    const audit = (await p.audits(bill.id)).find(({ action }) => action === "purchase.amend");
    expect(audit).toMatchObject({
      before: { grandTotal: "8400" },
      after: { grandTotal: "840", reason: "Typing error", revision: 1 },
      user_id: p.adminAccount.id,
    });
    await p.reconcile();
  });

  it("shows the correction in the ledger and the history of the product, with the bill it belongs to", async () => {
    const { productId, supplierId, bill } = await fresh();
    data(await amend(bill, { items: [line(productId, "10", "900")] }), 200);
    const entries = data(await p.admin.get(`/api/v1/supplier-ledgers?partyId=${supplierId}&sortOrder=asc`), 200);
    expect(entries.map(({ type, credit, balance }: Row) => [type, credit, balance])).toEqual([
      ["PURCHASE", "8400", "8400"],
      ["PURCHASE_CORRECTION", "1050", "9450"],
    ]);
    const document = { type: "PURCHASE", id: bill.id };
    expect(entries[1].document).toEqual({ ...document, number: bill.purchaseNumber });
    const statement = data(await p.admin.get(`/api/v1/supplier-ledgers/${supplierId}`), 200);
    expect(statement).toMatchObject({ closingBalance: "9450", entries: [{}, { document }] });
    const only = `/api/v1/supplier-ledgers?partyId=${supplierId}&type=PURCHASE_CORRECTION&search=${bill.purchaseNumber}`;
    expect(data(await p.admin.get(only), 200)).toHaveLength(1);

    const [movement] = data(await p.admin.get(`${INVENTORY}/products/${productId}/movements`), 200);
    expect(movement).toMatchObject({
      ...{ movementType: "PURCHASE_CORRECTION", quantity: "0", reason: "Typing error" },
      source: { type: "purchase", id: bill.id, number: bill.purchaseNumber },
      party: { kind: "supplier" },
    });
    const outstanding = data(await p.admin.get(`/api/v1/outstanding/suppliers/${supplierId}`), 200);
    expect(JSON.stringify(outstanding)).toContain("9450");
  });

  it("refuses another supplier, number or date, which identify the bill", async () => {
    const { productId, bill } = await fresh();
    const items = [line(productId, "10", "80")];
    for (const field of ["supplierId", "invoiceDate", "purchaseDate", "purchaseNumber", "modifiedBillDate"]) {
      const values = { items, [field]: field.endsWith("Date") ? daysAgo(3) : bill.supplierId };
      await p.refused(() => amend(bill, values), 400, "VALIDATION_FAILED", field);
    }
    // The number of the creditor can have been mistyped.
    const corrected = data(await amend(bill, { items, supplierInvoiceNumber: "RIGHT-1" }), 200);
    expect(corrected.supplierInvoiceNumber).toBe("RIGHT-1");
    expect((await history(bill.id))[0].before.supplierInvoiceNumber).toBe(bill.supplierInvoiceNumber);
  });

  describe("the cost of goods that are still in stock", () => {
    /** 100 pieces at 100 without GST, of which some are sold. */
    const hundred = async (sold: string | null) => {
      const [productId, supplierId] = [await p.product(), await p.supplier()];
      const bill = await p.confirmedBill({ supplierId, items: [line(productId, "100", "100", { gstRate: "0" })] });
      if (sold) await sell(productId, sold);
      return { productId, supplierId, bill };
    };
    const at = (productId: string, unitPrice: string, quantity = "100") => ({
      items: [line(productId, quantity, unitPrice, { gstRate: "0" })],
    });

    it("takes only their share of a higher price, as the business owner decided", async () => {
      const { productId, supplierId, bill } = await hundred("60");
      const before = await sales(productId);
      expect(before).toEqual([expect.objectContaining({ unit_cost: "100.0000" })]);
      data(await amend(bill, at(productId, "110")), 200);

      const [correction] = await history(bill.id);
      expect(correction).toMatchObject({ totalDifference: "1000", costDifference: "1000", stockAdjustment: "400" });
      expect(correction.lines[0]).toMatchObject({ remainingQuantity: "40", stockAdjustment: "400" });
      // 40 at 110 are worth 4,400: 400 more than before.
      expect([await p.stock(productId), await averageCost(productId)]).toEqual(["40.000", "110.0000"]);
      // The supplier is owed all of it, and the sales are what they were.
      expect(await owed(supplierId)).toBe("11000.00");
      expect(await sales(productId)).toEqual(before);
      await p.reconcile();
      // What is sold from now on has the corrected cost.
      await sell(productId, "40");
      expect((await sales(productId)).at(-1)).toMatchObject({ unit_cost: "110.0000" });
    });

    it("changes nothing if all of them were sold, and the history says so", async () => {
      const { productId, supplierId, bill } = await hundred("100");
      const before = [await sales(productId), await p.movements(productId)];
      data(await amend(bill, at(productId, "110")), 200);
      const [correction] = await history(bill.id);
      expect(correction).toMatchObject({ costDifference: "1000", stockAdjustment: "0" });
      expect(correction.lines).toEqual([
        expect.objectContaining({ ...{ remainingQuantity: "0", costDifference: "1000" }, stockMovementId: null }),
      ]);
      expect([await sales(productId), await p.movements(productId)]).toEqual(before);
      expect([await p.stock(productId), await owed(supplierId)]).toEqual(["0.000", "11000.00"]);
      await p.reconcile();
    });

    it("goes down with a lower price, and never below nothing", async () => {
      const { productId, bill } = await hundred("60");
      data(await amend(bill, at(productId, "90")), 200);
      expect((await history(bill.id))[0]).toMatchObject({ costDifference: "-1000", stockAdjustment: "-400" });
      expect(await averageCost(productId)).toBe("90.0000");

      // 90 cheap pieces were mixed with 10 expensive ones, and all but 10 were sold at the average of both.
      const [mixed, supplierId] = [await p.product(), await p.supplier()];
      await p.confirmedBill({ supplierId, items: [line(mixed, "90", "1")] });
      const wrong = await p.confirmedBill({ supplierId, items: [line(mixed, "10", "800")] });
      await sell(mixed, "90");
      const lower = { items: [line(mixed, "10", "80")] };
      await p.refused(() => amend(wrong, lower), 409, "COST_NOT_CORRECTABLE");
      await p.reconcile();
    });

    it("counts each correction from the one before, and keeps every version", async () => {
      const { productId, supplierId, bill } = await hundred("60");
      const second = data(await amend(bill, { ...at(productId, "110"), reason: "First" }), 200);
      await sell(productId, "20");
      const third = data(await amend(second, { ...at(productId, "120"), reason: "Second" }), 200);
      expect(third).toMatchObject({ revision: 2, purchaseNumber: bill.purchaseNumber, grandTotal: "12000" });
      // Back to the first price, with 20 pieces left.
      const last = data(await amend(third, { ...at(productId, "100"), reason: "Third" }), 200);
      const versions = await history(bill.id);
      expect(
        versions.map((each: Row) => [each.revision, each.reason, each.costDifference, each.stockAdjustment]),
      ).toEqual([
        [3, "Third", "-2000", "-400"],
        [2, "Second", "1000", "200"],
        [1, "First", "1000", "400"],
      ]);
      expect(versions.map((each: Row) => (each.before as Row).grandTotal)).toEqual(["12000", "11000", "10000"]);
      expect(versions[1].before).toEqual(versions[2].after);
      expect(await averageCost(productId)).toBe("100.0000");
      expect([await owed(supplierId), last.outstandingAmount]).toEqual(["10000.00", "10000"]);
      expect((await sales(productId)).map((sale) => sale.unit_cost)).toEqual(["100.0000", "110.0000"]);
      await p.reconcile();
    });

    it("does not go to goods of another purchase", async () => {
      const [productId, supplierId] = [await p.product(), await p.supplier()];
      const buy = (unitPrice: string) =>
        p.confirmedBill({ supplierId, items: [line(productId, "10", unitPrice, { gstRate: "0" })] });
      const [first, middle, last] = [await buy("100"), await buy("100"), await buy("100")];
      await sell(productId, "14");
      // The earliest leave first: nothing of the first purchase is left, 6 of the second and all of the third.
      const remaining = async (bill: Row, unitPrice: string) => {
        data(await amend(bill, { items: [line(productId, "10", unitPrice, { gstRate: "0" })] }), 200);
        const [correction] = await history(bill.id);
        return [correction.lines[0].remainingQuantity, correction.stockAdjustment];
      };
      expect(await remaining(first, "110")).toEqual(["0", "0"]);
      expect(await remaining(middle, "110")).toEqual(["6", "60"]);
      expect(await remaining(last, "116")).toEqual(["10", "160"]);
      // 220 more for the 16 that are left.
      expect(await averageCost(productId)).toBe("113.7500");
      await p.reconcile();
    });

    it.each([
      ["-50", "50"],
      ["50", "-50"],
    ])("counts an adjustment of %s that %s undid as nothing", async (first, second) => {
      const { productId, bill } = await hundred(null);
      await p.confirmedAdjustment({ productId, quantity: first, reason: "COUNT_DIFFERENCE" });
      await p.confirmedAdjustment({ productId, quantity: second, reason: "COUNT_DIFFERENCE" });
      data(await amend(bill, at(productId, "110")), 200);
      expect((await history(bill.id))[0]).toMatchObject({ stockAdjustment: "1000" });
      expect(await averageCost(productId)).toBe("110.0000");
      await p.reconcile();
    });

    const giveBack = {
      "a cancelled sale": async (sale: Row) =>
        data(await p.admin.post(`/api/v1/sales/${sale.id as string}/cancel`, { reason: "Not wanted" }), 200),
      "a sales return": async (sale: Row) => {
        const items = [{ saleItemId: (sale.items as Row[])[0]!.id, quantity: "60", disposition: "SELLABLE" }];
        const request = { saleId: sale.id, returnDate: TODAY, reason: "Not wanted", items };
        const { id } = data(await p.admin.post("/api/v1/sales-returns", request), 201);
        return data(await p.admin.post(`/api/v1/sales-returns/${id}/confirm`, {}), 200);
      },
    };

    it.each(Object.keys(giveBack) as (keyof typeof giveBack)[])(
      "values all goods as the bill says after %s gave back what left before a correction",
      async (way) => {
        const { productId, bill } = await hundred(null);
        const sale = await sell(productId, "60");
        const second = data(await amend(bill, at(productId, "110")), 200);
        await giveBack[way](sale);
        // 40 at 110 and 60 at 100 are in stock. Back to the price of 100, only the 40 lose anything.
        const third = data(await amend(second, at(productId, "100")), 200);
        expect((await history(bill.id))[0]).toMatchObject({ costDifference: "-1000", stockAdjustment: "-400" });
        expect(await averageCost(productId)).toBe("100.0000");
        // What came back has been made up for, and is not counted again.
        data(await amend(third, at(productId, "120")), 200);
        expect((await history(bill.id))[0]).toMatchObject({ stockAdjustment: "2000" });
        expect(await averageCost(productId)).toBe("120.0000");
        await p.reconcile();
      },
    );

    it("does not change with the order of two lines of one product", async () => {
      const [productId, supplierId] = [await p.product(), await p.supplier()];
      const items = [
        line(productId, "50", "100", { gstRate: "0" }),
        line(productId, "50", "120", { gstRate: "0" }),
      ];
      const bill = await p.confirmedBill({ supplierId, items });
      await sell(productId, "20");
      data(await amend(bill, { items: [items[1], items[0]] , notes: "Reordered" }), 200);
      expect((await history(bill.id))[0]).toMatchObject({ costDifference: "0", stockAdjustment: "0" });
      expect(await averageCost(productId)).toBe("110.0000");
      await p.reconcile();
    });

    it("is worked out for each line and batch", async () => {
      const batches = await p.product({ track_batches: true });
      const [plain, supplierId] = [await p.product(), await p.supplier()];
      const lot = (batchNumber: string, unitPrice: string) =>
        line(batches, "10", unitPrice, { batchNumber, expiryDate: inDays(200), gstRate: "0" });
      const bill = await p.confirmedBill({
        supplierId,
        items: [lot("A", "100"), lot("B", "100"), line(plain, "10", "50", { gstRate: "0" })],
      });
      const [a, b] = bill.items as Row[];
      await sell(batches, "7", a!.batchId as string);
      await sell(batches, "10", b!.batchId as string);
      data(
        await amend(bill, { items: [lot("A", "110"), lot("B", "120"), line(plain, "10", "60", { gstRate: "0" })] }),
        200,
      );
      const [correction] = await history(bill.id);
      expect(
        correction.lines.map((each: Row) => [
          each.batchNumber,
          each.remainingQuantity,
          each.costDifference,
          each.stockAdjustment,
        ]),
      ).toEqual([
        ["A", "3", "100", "30"],
        ["B", "0", "200", "0"],
        [null, "10", "100", "100"],
      ]);
      expect(correction).toMatchObject({ costDifference: "400", stockAdjustment: "130" });
      expect([await averageCost(batches), await averageCost(plain)]).toEqual(["110.0000", "60.0000"]);
      await p.reconcile();
    });

    it("follows a corrected quantity, as long as what was sold is covered", async () => {
      const { productId, supplierId, bill } = await hundred("60");
      await p.refused(() => amend(bill, at(productId, "100", "59")), 409, "PURCHASE_GOODS_USED", "items.0.quantity");
      const less = data(await amend(bill, at(productId, "100", "70")), 200);
      expect([await p.stock(productId), await owed(supplierId)]).toEqual(["10.000", "7000.00"]);
      data(await amend(less, at(productId, "110", "80")), 200);
      // 10 that were left and 10 more, all at 110.
      expect([await p.stock(productId), await averageCost(productId)]).toEqual(["20.000", "110.0000"]);
      expect((await history(bill.id))[0]).toMatchObject({ costDifference: "1800", stockAdjustment: "1200" });
      await p.reconcile();
    });
  });

  it("adds, removes and exchanges lines, whose goods it keeps apart", async () => {
    const { productId, supplierId, bill } = await fresh();
    const [other, third] = [await p.product(), await p.product()];
    const exchanged = data(await amend(bill, { items: [line(other, "4", "50"), line(third, "1", "10")] }), 200);
    expect(exchanged.items.map((item: Row) => [item.lineNumber, item.productId])).toEqual([
      [1, other],
      [2, third],
    ]);
    expect([await p.stock(productId), await p.stock(other), await p.stock(third)]).toEqual(["0.000", "4.000", "1.000"]);
    expect(await owed(supplierId)).toBe("220.50");
    // The first product comes back as another line, and the order changes.
    const back = data(
      await amend(exchanged, { items: [line(third, "1", "10"), line(productId, "2", "800"), line(other, "4", "50")] }),
      200,
    );
    expect(back.items.map((item: Row) => item.productId)).toEqual([third, productId, other]);
    expect(await p.stock(productId)).toBe("2.000");
    expect((await history(bill.id))[1].lines).toHaveLength(3);
    // Lists and returns know only the lines that the bill has.
    const found = data(await p.admin.get(`${BILLS}?productId=${productId}`), 200);
    expect(found.map(({ id }: Row) => id)).toEqual([bill.id]);
    const taken = data(await amend(back, { items: [line(other, "4", "50")] }), 200);
    expect(data(await p.admin.get(`${BILLS}?productId=${productId}`), 200)).toEqual([]);
    const returned = { purchaseId: bill.id, returnDate: TODAY, reason: "Wrong", items: [] as Row[] };
    returned.items = [{ purchaseItemId: taken.items[0].id, quantity: "4" }];
    const credit = data(await p.admin.post("/api/v1/purchase-returns", returned), 201);
    data(await p.admin.post(`/api/v1/purchase-returns/${credit.id}/confirm`, {}), 200);
    expect([await p.stock(other), await owed(supplierId)]).toEqual(["0.000", "0.00"]);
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
      expect(data(await amend(old, { items }), 200)).toMatchObject({ purchaseDate, modifiedBillDate: TODAY });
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
      const priced = (unitPrice: string) => ({ items: [line(productId, "10", unitPrice)] });
      await age(bill.id, 30);
      const second = data(await amend(bill, priced("90")), 200);
      expect(second.editableUntil).toBe(TODAY);
      await age(bill.id, 1);
      await p.refused(() => amend(second, priced("95")), 409, "PURCHASE_EDIT_WINDOW_CLOSED");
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
    const corrected = data(await amend(bill, { items }), 200);
    // What was released can pay for it again.
    const targets = [{ type: "PURCHASE", id: corrected.id, amount: "100" }];
    const again = { partyKind: "supplier", source: { type: "PAYMENT", id: payment.id }, targets };
    data(await m.send("payment-allocations", again), 201);
    expect((await get(corrected.id)).outstandingAmount).toBe("7460");
    const unconfirmed = await p.draftBill();
    await p.refused(() => amend(unconfirmed, { items }), 409, "PURCHASE_BILL_NOT_CONFIRMED");
  });

  it("corrects the expiry date of a batch only while all of its goods came with the bill", async () => {
    const productId = await p.product({ track_batches: true });
    const lot = (values: Row = {}) => ({
      productId,
      quantity: "10",
      unitPrice: "80",
      batchNumber: "LOT-1",
      expiryDate: inDays(100),
      ...values,
    });
    const bill = await p.confirmedBill({ items: [lot()] });
    const corrected = data(await amend(bill, { items: [lot({ expiryDate: inDays(200), mrp: "120" })] }), 200);
    const batchId = corrected.items[0].batchId as string;
    expect(batchId).toBe(bill.items[0].batchId);
    const batch = async () => data(await p.admin.get(`${INVENTORY}/batches/${batchId}`), 200);
    expect(await batch()).toMatchObject({ expiryDate: inDays(200), mrp: "120", quantity: "10" });
    // The history still says what was entered.
    expect((await history(bill.id))[0].before.items[0].expiryDate).toBe(inDays(100));

    const twice = { items: [lot({ expiryDate: inDays(200) }), lot({ expiryDate: inDays(250) })] };
    await p.refused(() => amend(corrected, twice), 409, "BATCH_MISMATCH", "items.0.expiryDate");
    await p.confirmedBill({ items: [lot({ expiryDate: inDays(200) })] });
    const wrong = { items: [lot({ expiryDate: inDays(300), mrp: "120" })] };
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
    const registered = data(await amend(bill, { items }), 200);
    expect(registered).toMatchObject({ supplierGstin: "24CCCCC0000C1Z5", grandTotal: bill.grandTotal });
    expect((await history(bill.id))[0].before.supplierGstin).toBeNull();

    data(await p.admin.patch(`/api/v1/products/${productId}`, { hsnCode: "4015" }), 200);
    const classified = data(await amend(registered, { items }), 200);
    expect(classified.items[0].hsnCode).toBe("4015");
    await p.refused(() => amend(classified, { items }), 400, "NOTHING_CHANGED");
    expect([await p.stock(productId), await owed(supplierId)]).toEqual(["10.000", "8400.00"]);
    await p.reconcile();
  });

  it("keeps a line discount that was entered earlier", async () => {
    const { productId, bill } = await fresh();
    const items = [line(productId, "10", "800", { gstRate: "0", discountAmount: "50" })];
    const discounted = data(await amend(bill, { items }), 200);
    expect(discounted).toMatchObject({ discountAmount: "50", grandTotal: "7950" });
    const noted = data(await amend(discounted, { items, notes: "Checked" }), 200);
    expect(noted).toMatchObject({ discountAmount: "50", grandTotal: "7950", notes: "Checked" });
  });

  it("is saved completely or not at all", async () => {
    const { productId, bill } = await fresh();
    const items = [{ productId, quantity: "9", unitPrice: "800", gstRate: "5" }];
    for (const table of ["stock_movements", "supplier_ledger_entries", "purchase_corrections"]) {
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
    const first = data(await amend(bill, { items }, p.admin, key), 200);
    expect(data(await amend(bill, { items }, p.admin, key), 200)).toEqual(first);
    expect(await history(bill.id)).toHaveLength(1);
    // Somebody who still sees the version before does not overwrite the correction.
    await p.refused(() => amend(bill, { items, notes: "Old" }), 409, "PURCHASE_BILL_OUTDATED");

    const responses = await overlapping(p.database.owner, p.shop.tenantId, [
      () => amend(first, { items, notes: "One" }),
      () => amend(first, { items, notes: "Two" }),
    ]);
    expect(outcomes(responses)).toEqual(["200", "409 PURCHASE_BILL_OUTDATED"]);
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
    const answer = data(await amend(bill, { items }, browser), 200);
    expect(answer).not.toHaveProperty("grandTotal");
    expect(answer.items[0]).not.toHaveProperty("unitPrice");

    // The history is for those who may see the bill, with amounts only for those who may see costs.
    const path = `${BILLS}/${bill.id}/corrections`;
    expect((await p.outsider.get(path)).status).toBe(404);
    expect((await (await p.userWith("sales:view")).get(path)).status).toBe(403);
    const [seen] = await history(bill.id, await p.userWith("purchases:view"));
    expect(seen).toMatchObject({ reason: "Typing error", revision: 1, lines: [{ newQuantity: "9" }] });
    expect(JSON.stringify(seen)).not.toMatch(/800|8400|7560|Cost|Price|Difference/);
  });
});
