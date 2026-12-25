import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Browser } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { insertCustomer } from "../support/fixtures.ts";
import { overlapping } from "../support/overlap.ts";
import { INVENTORY, Purchasing, TODAY, YEAR, data, daysAgo, inDays, outcomes, refusal } from "../support/purchasing.ts";

const SALES = "/api/v1/sales";
const DISPATCHES = "/api/v1/dispatches";
const RETURNS = "/api/v1/sales-returns";
const SETTINGS = "/api/v1/business/settings";

describe("sales, dispatches and sales returns", () => {
  let p: Purchasing;

  beforeAll(async () => {
    p = await Purchasing.start();
    // Registered for GST, as a business that charges it is.
    await p.sql("UPDATE businesses SET gstin = '24ABCDE1234F1Z5'");
  });
  afterAll(() => p?.stop());

  /** A product that sells for 118.00 including 18% GST, with this much in stock. */
  const stocked = async (quantity = "10", values: Row = {}) => {
    const productId = await p.product({ gst_rate: "18", selling_price: "118", ...values });
    await p.confirmedAdjustment({ productId, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity });
    return productId;
  };
  const batch = async (productId: string, values: Row = {}, quantity = "10") => {
    const request = { productId, batchNumber: `B-${randomUUID().slice(0, 8)}`, ...values };
    const { id } = data(await p.admin.post(`${INVENTORY}/batches`, request), 201);
    const opening = { productId, batchId: id, adjustmentType: "OPENING_STOCK", reason: null, unitCost: "80", quantity };
    await p.confirmedAdjustment(opening);
    return id as string;
  };
  const body = (items: Row[], values: Row = {}) => ({
    customerId: p.shop.customerId,
    invoiceDate: TODAY,
    items,
    ...values,
  });
  const draft = async (items: Row[], values: Row = {}, browser = p.staff) =>
    data(await browser.post(SALES, body(items, values)), 201);
  const confirm = (id: string, browser = p.staff) => browser.post(`${SALES}/${id}/confirm`);
  const confirmed = async (items: Row[], values: Row = {}) => {
    const { id } = await draft(items, values);
    return data(await confirm(id), 200);
  };
  const cancel = (id: string, browser = p.admin, reason = "Wrong customer") =>
    browser.post(`${SALES}/${id}/cancel`, { reason });
  const sale = async (id: string, browser = p.admin) => data(await browser.get(`${SALES}/${id}`), 200);
  const audits = async (id: string) => (await p.audits(id)).map(({ action }) => action);

  describe("a draft", () => {
    it("takes the GST out of the selling price and changes no stock", async () => {
      const productId = await stocked();
      const response = await p.staff.post(SALES, body([{ productId, quantity: "2" }]));
      const created = data(response, 201);
      expect(created).toMatchObject({
        status: "DRAFT",
        invoiceNumber: null,
        pricesIncludeTax: true,
        supplyType: "INTRA_STATE",
        sellerName: "Test Business",
        customerName: "Test Customer",
        taxableAmount: "200",
        cgstAmount: "18",
        sgstAmount: "18",
        roundOff: "0",
        grandTotal: "236",
        outstandingAmount: "0",
        dispatchStatus: null,
        items: [{ productId, unitPrice: "118", listPrice: "118", quantity: "2", lineTotal: "236" }],
      });
      // Staff may not see what the goods cost.
      expect(created.items[0]).not.toHaveProperty("unitCost");
      expect(await p.stock(productId)).toBe("10.000");
      expect(await audits(created.id)).toEqual(["sale.create"]);
    });

    it("can be changed and deleted, and warns about missing stock", async () => {
      const productId = await stocked("1");
      const { id } = await draft([{ productId, quantity: "1" }]);
      const response = await p.staff.patch(`${SALES}/${id}`, { items: [{ productId, quantity: "3" }] });
      expect(data(response, 200).grandTotal).toBe("354");
      expect(response.body.meta.warnings).toEqual([{ field: "items.0.quantity", message: "Only 1 in stock" }]);
      expect((await p.staff.delete(`${SALES}/${id}`)).status).toBe(403);
      expect((await p.admin.delete(`${SALES}/${id}`)).status).toBe(200);
      expect((await p.admin.get(`${SALES}/${id}`)).status).toBe(404);
      expect(await audits(id)).toEqual(["sale.create", "sale.update", "sale.delete-draft"]);
    });

    it("refuses totals, tax rates and businesses from the request", async () => {
      const productId = await stocked();
      for (const extra of [{ grandTotal: "1" }, { tenantId: p.otherShop.tenantId }, { pricesIncludeTax: false }]) {
        const response = await p.staff.post(SALES, body([{ productId, quantity: "1" }], extra));
        expect(response.status).toBe(400);
      }
      const response = await p.staff.post(SALES, body([{ productId, quantity: "1", gstRate: "0" }]));
      expect(response.status).toBe(400);
    });

    it("keeps its price basis when the setting of the business changes", async () => {
      const productId = await stocked("10", { selling_price: "100" });
      const inclusive = await draft([{ productId, quantity: "1" }]);
      const repriced = await draft([{ productId, quantity: "1" }]);
      expect((await p.staff.patch(SETTINGS, { salesPricesIncludeTax: false })).status).toBe(403);
      data(await p.admin.patch(SETTINGS, { salesPricesIncludeTax: false }), 200);
      try {
        const exclusive = await draft([{ productId, quantity: "1" }]);
        expect(exclusive).toMatchObject({ pricesIncludeTax: false, taxableAmount: "100", grandTotal: "118" });

        // The product now sells for 100 plus GST, so 100 including GST is more than 5 percent off.
        await p.refused(() => confirm(inclusive.id, p.admin), 409, "SALE_OUTDATED");
        const saved = data(await p.staff.patch(`${SALES}/${inclusive.id}`, {}), 200);
        expect(saved).toMatchObject({
          pricesIncludeTax: true,
          grandTotal: "100",
          effectiveDiscountPercent: "15.2543",
          items: [{ unitPrice: "100", listPrice: "118" }],
        });
        await p.refused(() => confirm(inclusive.id), 403, "DISCOUNT_NOT_AUTHORIZED");
        expect(data(await confirm(inclusive.id, p.admin), 200)).toMatchObject({ grandTotal: "100" });

        // A line without a price of its own takes the selling price, on the basis of the draft.
        const items = [{ productId, quantity: "1" }];
        const patched = data(await p.staff.patch(`${SALES}/${repriced.id}`, { items }), 200);
        expect(patched).toMatchObject({ grandTotal: "118", effectiveDiscountPercent: "0" });
        data(await confirm(repriced.id), 200);
      } finally {
        data(await p.admin.patch(SETTINGS, { salesPricesIncludeTax: true }), 200);
      }
    });

    it("charges IGST to a customer of another state", async () => {
      const customerId = await p.database.owner.run(p.shop.tenantId, (s) => insertCustomer(s, p.shop.tenantId));
      await p.sql("UPDATE customers SET state_code = '27' WHERE id = $1", [customerId]);
      const productId = await stocked();
      const created = await draft([{ productId, quantity: "1" }], { customerId });
      expect(created).toMatchObject({
        supplyType: "INTER_STATE",
        placeOfSupply: "27",
        igstAmount: "18",
        cgstAmount: "0",
      });
    });
  });

  describe("confirmation", () => {
    it("numbers the invoice, takes the stock and records what is owed, once", async () => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "3" }]);
      const key = randomUUID();
      const first = data(await confirm(id).set("Idempotency-Key", key), 200);
      expect(first).toMatchObject({
        status: "CONFIRMED",
        grandTotal: "354",
        outstandingAmount: "354",
        paymentStatus: "UNPAID",
        dispatchStatus: "PENDING",
      });
      expect(first.invoiceNumber).toMatch(new RegExp(`^INV/${YEAR}/\\d{5}$`));
      expect(data(await confirm(id).set("Idempotency-Key", key), 200)).toEqual(first);
      await p.refused(() => confirm(id), 409, "SALE_NOT_DRAFT");
      await p.refused(() => p.admin.patch(`${SALES}/${id}`, { notes: "x" }), 409, "SALE_NOT_DRAFT");
      await p.refused(() => p.admin.delete(`${SALES}/${id}`), 409, "SALE_NOT_DRAFT");

      expect(await p.stock(productId)).toBe("7.000");
      expect((await p.movements(productId)).map(({ movement_type }) => movement_type)).toEqual([
        "OPENING_STOCK",
        "SALE",
      ]);
      expect(await p.sql("SELECT debit, credit FROM customer_ledger_entries WHERE sale_id = $1", [id])).toEqual([
        { debit: "354.00", credit: "0.00" },
      ]);
      expect((await sale(id)).items[0].unitCost).toBe("80");
      expect(await audits(id)).toEqual(["sale.create", "stock.post", "sale.confirm"]);
      await p.reconcile();
    });

    it("keeps what it showed when the customer and product change afterwards", async () => {
      const productId = await stocked();
      const before = await confirmed([{ productId, quantity: "1" }]);
      await p.sql("UPDATE products SET name = 'Renamed', selling_price = 500, gst_rate = 5 WHERE id = $1", [productId]);
      expect(await sale(before.id, p.staff)).toMatchObject({
        grandTotal: "118",
        items: [{ productName: "Test Product", gstRate: "18" }],
      });
    });

    it("needs an owner or admin above 5 percent discount", async () => {
      const productId = await stocked();
      const five = await draft([{ productId, quantity: "1", unitPrice: "112.10" }]);
      expect(data(await confirm(five.id), 200)).toMatchObject({
        effectiveDiscountPercent: "5",
        discountAuthorizedById: null,
      });

      const response = await p.staff.post(
        SALES,
        body([{ productId, quantity: "1" }], { invoiceDiscountAmount: "5.91" }),
      );
      const { id } = data(response, 201);
      expect(response.body.meta.warnings).toEqual([expect.objectContaining({ field: "invoiceDiscountAmount" })]);
      await p.refused(() => confirm(id), 403, "DISCOUNT_NOT_AUTHORIZED");
      const approved = data(await confirm(id, p.admin), 200);
      expect(approved.discountAuthorizedById).toBe(p.adminAccount.id);
      expect(await audits(id)).toContain("sale.authorize-discount");
    });

    it("must be saved again when a higher list price makes its discount larger", async () => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "1" }]);
      await p.sql("UPDATE products SET selling_price = 150 WHERE id = $1", [productId]);
      // Not even an admin authorizes a discount that the draft did not show.
      await p.refused(() => confirm(id, p.admin), 409, "SALE_OUTDATED");

      const saved = data(await p.staff.patch(`${SALES}/${id}`, {}), 200);
      expect(saved).toMatchObject({
        grandTotal: "118",
        effectiveDiscountPercent: "21.3334",
        items: [{ unitPrice: "118", listPrice: "150" }],
      });
      await p.refused(() => confirm(id), 403, "DISCOUNT_NOT_AUTHORIZED");
      expect(data(await confirm(id, p.admin), 200).discountAuthorizedById).toBe(p.adminAccount.id);
    });

    it("refuses a price above the MRP", async () => {
      const productId = await stocked("10", { mrp: "118" });
      const items = [{ productId, quantity: "1", unitPrice: "118.01" }];
      await p.refused(() => p.staff.post(SALES, body(items)), 400, "PRICE_ABOVE_MRP", "items.0.unitPrice");
    });

    it("sells only from the batch picked, and never an expired one", async () => {
      const productId = await p.product({ gst_rate: "18", selling_price: "118", track_batches: true });
      const first = await batch(productId, { expiryDate: inDays(30) }, "2");
      const second = await batch(productId, { expiryDate: TODAY }, "5");
      const expired = await batch(productId, { expiryDate: daysAgo(1) });
      const other = await batch(await p.product({ track_batches: true }));
      const refusedWith = (batchId: string | undefined, code: string) =>
        p.refused(
          () => p.staff.post(SALES, body([{ productId, batchId, quantity: "1" }])),
          400,
          code,
          "items.0.batchId",
        );
      await refusedWith(undefined, "BATCH_REQUIRED");
      await refusedWith(other, "BATCH_NOT_AVAILABLE");
      await refusedWith(expired, "BATCH_EXPIRED");

      // Two lines of one batch together ask for more than it has, although the product has enough.
      const tooMuch = await draft([
        { productId, batchId: first, quantity: "2" },
        { productId, batchId: first, quantity: "1" },
      ]);
      await p.refused(() => confirm(tooMuch.id), 409, "INSUFFICIENT_STOCK", "items.1.quantity");

      await confirmed([
        { productId, batchId: first, quantity: "1" },
        { productId, batchId: second, quantity: "4" },
      ]);
      expect([await p.stock(productId, first), await p.stock(productId, second)]).toEqual(["1.000", "1.000"]);
      await p.reconcile();
    });

    it("lets only the owner date an invoice more than 7 days back", async () => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "1" }], { invoiceDate: daysAgo(8) });
      await p.refused(() => confirm(id, p.admin), 403, "BACKDATING_NOT_ALLOWED", "invoiceDate");
      data(await confirm(id, p.owner), 200);
    });

    it("never sells the same stock twice", async () => {
      const productId = await stocked("5");
      const drafts = [await draft([{ productId, quantity: "4" }]), await draft([{ productId, quantity: "4" }])];
      const responses = await overlapping(
        p.database.owner,
        p.shop.tenantId,
        drafts.map(
          ({ id }) =>
            () =>
              confirm(id),
        ),
      );
      expect(outcomes(responses)).toEqual(["200", "409 INSUFFICIENT_STOCK"]);
      expect(await p.stock(productId)).toBe("1.000");
      await p.reconcile();
    });

    it("confirms one draft once, and gives invoices confirmed together different numbers", async () => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "1" }]);
      const twice = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(id), () => confirm(id)]);
      expect(outcomes(twice)).toEqual(["200", "409 SALE_NOT_DRAFT"]);
      expect(await p.stock(productId)).toBe("9.000");

      const others = [
        await draft([{ productId, quantity: "1" }]),
        await draft([{ productId: await stocked(), quantity: "1" }]),
      ];
      const together = await overlapping(
        p.database.owner,
        p.shop.tenantId,
        others.map((other) => () => confirm(other.id)),
      );
      expect(new Set(together.map((response) => data(response, 200).invoiceNumber)).size).toBe(2);
    });

    it("saves nothing if any part of it fails", async () => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "1" }]);
      const restore = await p.failing("customer_ledger_entries", "P0001");
      try {
        await p.refused(() => confirm(id), 500, "INTERNAL_SERVER_ERROR");
      } finally {
        await restore();
      }
      data(await confirm(id), 200);
    });
  });

  describe("cancellation", () => {
    it("is for an owner or admin, and takes back stock and debt without erasing them", async () => {
      const productId = await stocked();
      const invoice = await confirmed([{ productId, quantity: "4" }]);
      await p.refused(() => cancel(invoice.id, p.staff), 403, "FORBIDDEN");
      expect((await p.admin.post(`${SALES}/${invoice.id}/cancel`, {})).status).toBe(400);

      const cancelled = data(await cancel(invoice.id), 200);
      expect(cancelled).toMatchObject({
        status: "CANCELLED",
        invoiceNumber: invoice.invoiceNumber,
        cancellationReason: "Wrong customer",
        cancelledById: p.adminAccount.id,
        outstandingAmount: "0",
        dispatchStatus: null,
      });
      expect(await p.stock(productId)).toBe("10.000");
      expect((await p.movements(productId)).map(({ movement_type }) => movement_type)).toEqual([
        "OPENING_STOCK",
        "SALE",
        "REVERSAL",
      ]);
      const entries = await p.sql(
        `SELECT e.entry_type, e.debit, e.credit FROM customer_ledger_entries e
         LEFT JOIN customer_ledger_entries o ON o.id = e.reverses_entry_id
         WHERE coalesce(o.sale_id, e.sale_id) = $1 ORDER BY e.posting_seq`,
        [invoice.id],
      );
      expect(entries).toEqual([
        { entry_type: "SALE", debit: "472.00", credit: "0.00" },
        { entry_type: "REVERSAL", debit: "0.00", credit: "472.00" },
      ]);
      await p.refused(() => cancel(invoice.id), 409, "SALE_NOT_CONFIRMED");
      expect(await audits(invoice.id)).toContain("sale.cancel");
      await p.reconcile();

      const next = await confirmed([{ productId, quantity: "1" }]);
      expect(next.invoiceNumber).not.toBe(invoice.invoiceNumber);
    });

    it("waits until dispatches are cancelled and no return exists", async () => {
      const productId = await stocked();
      const invoice = await confirmed([{ productId, quantity: "2" }]);
      const lines = [{ saleItemId: invoice.items[0].id, quantity: "1" }];
      const dispatch = data(
        await p.staff.post(DISPATCHES, { saleId: invoice.id, dispatchDate: TODAY, items: lines }),
        201,
      );
      await p.refused(() => cancel(invoice.id), 409, "SALE_HAS_DISPATCHES");
      data(await p.admin.post(`${DISPATCHES}/${dispatch.id}/cancel`, { reason: "Not sent" }), 200);

      const returned = data(
        await p.admin.post(RETURNS, {
          saleId: invoice.id,
          returnDate: TODAY,
          reason: "Wrong size",
          items: [{ ...lines[0], disposition: "SELLABLE" }],
        }),
        201,
      );
      await p.refused(() => cancel(invoice.id), 409, "SALE_HAS_RETURNS");
      expect((await p.admin.delete(`${RETURNS}/${returned.id}`)).status).toBe(200);
      data(await cancel(invoice.id), 200);
    });
  });

  describe("dispatches", () => {
    const send = (saleId: string, saleItemId: string, quantity: string, browser: Browser = p.staff, date = TODAY) =>
      browser.post(DISPATCHES, { saleId, dispatchDate: date, items: [{ saleItemId, quantity }] });

    it("send an invoice in parts, without moving stock, and can be cancelled", async () => {
      const productId = await stocked();
      const invoice = await confirmed([{ productId, quantity: "5" }]);
      const itemId = invoice.items[0].id as string;
      const movements = await p.movements(productId);

      const first = data(await send(invoice.id, itemId, "2"), 201);
      expect(first).toMatchObject({
        status: "ACTIVE",
        sale: { invoiceNumber: invoice.invoiceNumber, customerName: "Test Customer" },
        items: [{ quantity: "2", invoiceQuantity: "5", dispatchedQuantity: "2", pendingQuantity: "3" }],
      });
      expect(first.dispatchNumber).toMatch(new RegExp(`^DSP/${YEAR}/\\d{5}$`));
      expect((await sale(invoice.id)).dispatchStatus).toBe("PARTIALLY_DISPATCHED");
      await p.refused(() => send(invoice.id, itemId, "4"), 409, "DISPATCH_QUANTITY_EXCEEDED", "items.0.quantity");

      data(await send(invoice.id, itemId, "3"), 201);
      expect((await sale(invoice.id)).dispatchStatus).toBe("FULLY_DISPATCHED");
      const listed = data(await p.staff.get(`${SALES}?dispatchStatus=FULLY_DISPATCHED&productId=${productId}`), 200);
      expect(listed).toMatchObject([{ id: invoice.id, dispatchStatus: "FULLY_DISPATCHED" }]);
      expect(data(await p.staff.get(`${SALES}?dispatchStatus=PENDING&productId=${productId}`), 200)).toEqual([]);

      const cancelUrl = `${DISPATCHES}/${first.id}/cancel`;
      await p.refused(() => p.staff.post(cancelUrl, { reason: "x" }), 403, "FORBIDDEN");
      expect(data(await p.admin.post(cancelUrl, { reason: "Returned by courier" }), 200)).toMatchObject({
        status: "CANCELLED",
        cancellationReason: "Returned by courier",
        items: [{ quantity: "2", pendingQuantity: "2" }],
      });
      await p.refused(() => p.admin.post(cancelUrl, { reason: "again" }), 409, "DISPATCH_NOT_ACTIVE");
      expect((await sale(invoice.id)).dispatchStatus).toBe("PARTIALLY_DISPATCHED");
      expect((await p.admin.patch(`${DISPATCHES}/${first.id}`, { remarks: "x" })).status).toBe(404);
      expect(await p.movements(productId)).toEqual(movements);
      expect(await audits(first.id)).toEqual(["dispatch.create", "dispatch.cancel"]);
      expect(data(await p.staff.get(`${DISPATCHES}?saleId=${invoice.id}&status=ACTIVE`), 200)).toHaveLength(1);
    });

    it("need a confirmed invoice, and together never exceed it", async () => {
      const productId = await stocked();
      const unconfirmed = await draft([{ productId, quantity: "1" }]);
      await p.refused(() => send(unconfirmed.id, unconfirmed.items[0].id, "1"), 400, "SALE_NOT_AVAILABLE", "saleId");

      const invoice = await confirmed([{ productId, quantity: "5" }]);
      const responses = await overlapping(p.database.owner, p.shop.tenantId, [
        () => send(invoice.id, invoice.items[0].id, "3"),
        () => send(invoice.id, invoice.items[0].id, "3"),
      ]);
      expect(outcomes(responses)).toEqual(["201", "409 DISPATCH_QUANTITY_EXCEEDED"]);
    });
  });

  describe("returns", () => {
    const request = (saleId: string, items: Row[], values: Row = {}) => ({
      saleId,
      returnDate: TODAY,
      reason: "Wrong size",
      items,
      ...values,
    });
    const returnDraft = async (saleId: string, items: Row[]) =>
      data(await p.admin.post(RETURNS, request(saleId, items)), 201);
    const confirmReturn = (id: string) => p.admin.post(`${RETURNS}/${id}/confirm`);
    const returned = async (saleId: string, items: Row[]) =>
      data(await confirmReturn((await returnDraft(saleId, items)).id), 200);

    it("restock only sellable goods, into their batch, and credit the invoice", async () => {
      const productId = await p.product({ gst_rate: "18", selling_price: "118", track_batches: true });
      const batchId = await batch(productId);
      const invoice = await confirmed([{ productId, batchId, quantity: "6" }]);
      const saleItemId = invoice.items[0].id;
      await p.refused(() => p.staff.post(RETURNS, request(invoice.id, [])), 403, "FORBIDDEN");

      const credit = await returned(invoice.id, [
        { saleItemId, quantity: "2", disposition: "SELLABLE" },
        { saleItemId, quantity: "1", disposition: "DAMAGED" },
        { saleItemId, quantity: "1", disposition: "EXPIRED" },
      ]);
      expect(credit).toMatchObject({
        status: "CONFIRMED",
        grandTotal: "472",
        taxableAmount: "400",
        appliedAmount: "472",
        creditBalance: "0",
      });
      expect(credit.returnNumber).toMatch(new RegExp(`^CRN/${YEAR}/\\d{5}$`));
      expect(await p.stock(productId, batchId)).toBe("6.000");
      expect(await sale(invoice.id)).toMatchObject({
        grandTotal: "708",
        creditedAmount: "472",
        outstandingAmount: "236",
        paymentStatus: "PARTIALLY_PAID",
        items: [{ returnedQuantity: "4" }],
      });
      expect(await p.sql("SELECT credit FROM customer_ledger_entries WHERE sales_return_id = $1", [credit.id])).toEqual(
        [{ credit: "472.00" }],
      );
      expect(await audits(credit.id)).toEqual(
        expect.arrayContaining(["sales-return.create", "sales-return.confirm", "credit-note.create"]),
      );
      await p.refused(() => confirmReturn(credit.id), 409, "SALES_RETURN_NOT_DRAFT");
      await p.refused(
        () => p.admin.post(RETURNS, request(invoice.id, [{ saleItemId, quantity: "3", disposition: "SELLABLE" }])),
        409,
        "RETURN_QUANTITY_EXCEEDED",
        "items.0.quantity",
      );
      await p.reconcile();
    });

    it("credit exactly what a rounded invoice charged, once all of it is back", async () => {
      const productId = await stocked("10", { gst_rate: "0", selling_price: "33.20" });
      const invoice = await confirmed([{ productId, quantity: "3" }]);
      expect(invoice.grandTotal).toBe("100");
      const saleItemId = invoice.items[0].id;
      const first = await returned(invoice.id, [{ saleItemId, quantity: "2", disposition: "SELLABLE" }]);
      expect(first).toMatchObject({ grandTotal: "66.4", roundOff: "0" });
      const last = await returned(invoice.id, [{ saleItemId, quantity: "1", disposition: "SELLABLE" }]);
      expect(last).toMatchObject({ grandTotal: "33.6", roundOff: "0.4" });
      expect(await sale(invoice.id)).toMatchObject({ outstandingAmount: "0", paymentStatus: "PAID" });
    });

    it("keep the excess over what is owed as credit of the customer", async () => {
      const productId = await stocked();
      const invoice = await confirmed([{ productId, quantity: "2" }]);
      // As a receipt of 200.00 will leave it, once payments exist.
      await p.sql(
        "UPDATE sales SET paid_amount = 200, outstanding_amount = 36, payment_status = 'PARTIALLY_PAID' WHERE id = $1",
        [invoice.id],
      );
      const items = [{ saleItemId: invoice.items[0].id, quantity: "1", disposition: "DAMAGED" }];
      const credit = await returned(invoice.id, items);
      expect(credit).toMatchObject({ grandTotal: "118", appliedAmount: "36", creditBalance: "82" });
      expect(await p.stock(productId)).toBe("8.000");
      await p.refused(() => cancel(invoice.id), 409, "SALE_HAS_RETURNS");
    });

    it("cannot be confirmed twice over, together or one after the other", async () => {
      const productId = await stocked();
      const invoice = await confirmed([{ productId, quantity: "2" }]);
      const items = [{ saleItemId: invoice.items[0].id, quantity: "2", disposition: "SELLABLE" }];
      const drafts = [await returnDraft(invoice.id, items), await returnDraft(invoice.id, items)];
      const responses = await overlapping(
        p.database.owner,
        p.shop.tenantId,
        drafts.map(
          ({ id }) =>
            () =>
              confirmReturn(id),
        ),
      );
      expect(outcomes(responses)).toEqual(["200", "409 RETURN_QUANTITY_EXCEEDED"]);
      expect(await p.stock(productId)).toBe("10.000");
      await p.reconcile();
    });
  });

  it("shows another business nothing of this one", async () => {
    const productId = await stocked();
    const invoice = await confirmed([{ productId, quantity: "2" }]);
    const items = [{ saleItemId: invoice.items[0].id, quantity: "1" }];
    const dispatch = data(await p.staff.post(DISPATCHES, { saleId: invoice.id, dispatchDate: TODAY, items }), 201);
    const salesReturn = data(
      await p.admin.post(RETURNS, {
        saleId: invoice.id,
        returnDate: TODAY,
        reason: "Wrong size",
        items: [{ ...items[0], disposition: "DAMAGED" }],
      }),
      201,
    );
    const missing = async (response: PromiseLike<{ status: number }>) => expect((await response).status).toBe(404);
    await missing(p.outsider.get(`${SALES}/${invoice.id}`));
    await missing(p.outsider.post(`${SALES}/${invoice.id}/confirm`));
    await missing(p.outsider.post(`${SALES}/${invoice.id}/cancel`, { reason: "x" }));
    await missing(p.outsider.get(`${DISPATCHES}/${dispatch.id}`));
    await missing(p.outsider.post(`${DISPATCHES}/${dispatch.id}/cancel`, { reason: "x" }));
    await missing(p.outsider.get(`${RETURNS}/${salesReturn.id}`));
    await missing(p.outsider.post(`${RETURNS}/${salesReturn.id}/confirm`));
    for (const url of [SALES, DISPATCHES, RETURNS]) expect(data(await p.outsider.get(url), 200)).toEqual([]);
    const theirs = await p.outsider.post(SALES, body([{ productId, quantity: "1" }]));
    expect(refusal(theirs)).toEqual({ status: 400, code: "CUSTOMER_NOT_AVAILABLE", fields: ["customerId"] });
    const mine = body([{ productId: p.otherShop.productId, quantity: "1" }]);
    expect(refusal(await p.staff.post(SALES, mine)).code).toBe("PRODUCT_NOT_AVAILABLE");
  });

  it("finds sales by number, customer, status and date, a page at a time", async () => {
    const productId = await stocked();
    const invoice = await confirmed([{ productId, quantity: "1" }]);
    const found = await p.staff.get(`${SALES}?search=${encodeURIComponent(invoice.invoiceNumber)}`);
    expect(data(found, 200)).toMatchObject([{ id: invoice.id }]);
    const page = await p.staff.get(
      `${SALES}?status=CONFIRMED&customerId=${p.shop.customerId}&dateFrom=${TODAY}&pageSize=1&sortBy=invoiceNumber`,
    );
    expect(data(page, 200)).toHaveLength(1);
    expect(page.body.meta.total).toBeGreaterThan(1);
    expect((await p.staff.get(`${SALES}?sortBy=grandTotal`)).status).toBe(400);
    expect((await p.staff.get(`${SALES}?pageSize=1000`)).status).toBe(400);
    expect((await (await p.userWith()).get(SALES)).status).toBe(403);
  });
});
