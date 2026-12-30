import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Response } from "supertest";
import type { Browser } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { insertCustomer } from "../support/fixtures.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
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
    await p.sql("UPDATE businesses SET gstin = '24ABCDE1234F1Z5', address = '1 Example Road'");
  });
  afterAll(() => p?.stop());

  /** A product that sells for 118.00 including 18% GST, with this much in stock. */
  const stocked = async (quantity = "10", values: Row = {}) => {
    const productId = await p.product({ gst_rate: "18", selling_price: "118", hsn_code: "9018", ...values });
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
  const confirm = (id: string, browser = p.staff, updatedAt?: string) =>
    browser.post(`${SALES}/${id}/confirm`, { updatedAt });
  const confirmed = async (items: Row[], values: Row = {}) => {
    const { id } = await draft(items, values);
    return data(await confirm(id), 200);
  };
  const cancel = (id: string, browser = p.admin, reason = "Wrong customer") =>
    browser.post(`${SALES}/${id}/cancel`, { reason });
  const sale = async (id: string, browser = p.admin) => data(await browser.get(`${SALES}/${id}`), 200);
  /** Opens a draft, and gives the version that the user has then seen. */
  const review = async (id: string, browser = p.admin) => (await sale(id, browser)).updatedAt as string;
  const audits = async (id: string) => (await p.audits(id)).map(({ action }) => action);

  const send = (saleId: string, saleItemId: string, quantity: string, browser: Browser = p.staff, date = TODAY) =>
    browser.post(DISPATCHES, { saleId, dispatchDate: date, items: [{ saleItemId, quantity }] });
  const cancelDispatch = (id: string) => p.admin.post(`${DISPATCHES}/${id}/cancel`, { reason: "Not sent" });
  const request = (saleId: string, items: Row[], values: Row = {}) => ({
    saleId,
    returnDate: TODAY,
    reason: "Wrong size",
    items,
    ...values,
  });
  const returnDraft = async (saleId: string, items: Row[], values: Row = {}) =>
    data(await p.admin.post(RETURNS, request(saleId, items, values)), 201);
  const confirmReturn = (id: string) => p.admin.post(`${RETURNS}/${id}/confirm`);
  const returned = async (saleId: string, items: Row[]) =>
    data(await confirmReturn((await returnDraft(saleId, items)).id), 200);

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

    it("refuses totals, tax amounts and businesses from the request, and another GST rate from staff", async () => {
      const productId = await stocked();
      for (const extra of [{ grandTotal: "1" }, { tenantId: p.otherShop.tenantId }, { pricesIncludeTax: false }]) {
        const response = await p.staff.post(SALES, body([{ productId, quantity: "1" }], extra));
        expect(response.status).toBe(400);
      }
      const taxed = await p.staff.post(SALES, body([{ productId, quantity: "1", cgstAmount: "0" }]));
      expect(taxed.status).toBe(400);
      const rated = () => p.staff.post(SALES, body([{ productId, quantity: "1", gstRate: "0" }]));
      await p.refused(rated, 403, "GST_RATE_NOT_ALLOWED", "items.0.gstRate");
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
        const version = await review(inclusive.id);
        expect(data(await confirm(inclusive.id, p.admin, version), 200)).toMatchObject({ grandTotal: "100" });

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
      const approved = data(await confirm(id, p.admin, await review(id)), 200);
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
      const response = await confirm(id, p.admin, await review(id));
      expect(data(response, 200).discountAuthorizedById).toBe(p.adminAccount.id);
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
      data(await confirm(id, p.owner, await review(id, p.owner)), 200);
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

  describe("the approval of a discount or an old date", () => {
    // 10 pieces for 1180.00, less this.
    const [SIX_PERCENT, SIXTY_PERCENT] = [{ invoiceDiscountAmount: "70.80" }, { invoiceDiscountAmount: "708" }];
    const change = async (id: string, values: Row) => data(await p.staff.patch(`${SALES}/${id}`, values), 200);
    const offered = async (values: Row) => {
      const productId = await stocked();
      const { id } = await draft([{ productId, quantity: "10" }], values);
      return { id: id as string, productId };
    };
    const outdated = (id: string, browser: Browser, version: string) =>
      p.refused(() => confirm(id, browser, version), 409, "SALE_OUTDATED");
    /** That a sale is still a draft which nobody has approved. */
    const nothingPosted = async ({ id, productId }: { id: string; productId: string }) => {
      expect(await sale(id)).toMatchObject({
        status: "DRAFT",
        invoiceNumber: null,
        discountAuthorizedById: null,
        confirmedById: null,
        outstandingAmount: "0",
      });
      expect(await p.stock(productId)).toBe("10.000");
      expect(await p.sql("SELECT id FROM customer_ledger_entries WHERE sale_id = $1", [id])).toEqual([]);
      expect((await audits(id)).filter((action) => action !== "sale.create" && action !== "sale.update")).toEqual([]);
    };

    it("does not reach a discount that was raised after the review", async () => {
      const offer = await offered(SIX_PERCENT);
      for (const browser of [p.owner, p.admin]) {
        await change(offer.id, SIX_PERCENT);
        const seen = await sale(offer.id, browser);
        expect(seen.effectiveDiscountPercent).toBe("6");
        await change(offer.id, SIXTY_PERCENT);
        await outdated(offer.id, browser, seen.updatedAt);
        await nothingPosted(offer);
      }

      // After a look at the new version, the discount is the decision of the admin.
      const seen = await sale(offer.id);
      expect(seen.effectiveDiscountPercent).toBe("60");
      expect(data(await confirm(offer.id, p.admin, seen.updatedAt), 200)).toMatchObject({
        status: "CONFIRMED",
        grandTotal: "472",
        discountAuthorizedById: p.adminAccount.id,
      });
      expect(await p.stock(offer.productId)).toBe("0.000");
      const [record] = (await p.audits(offer.id)).filter(({ action }) => action === "sale.confirm");
      expect(record!.before).toEqual({ status: "DRAFT", updatedAt: seen.updatedAt });
      await p.reconcile();
    });

    it("does not reach a date that was changed after the review", async () => {
      const old = await offered({ invoiceDate: daysAgo(8) });
      for (const invoiceDate of [daysAgo(20), TODAY]) {
        const version = await review(old.id, p.owner);
        await change(old.id, { invoiceDate });
        await outdated(old.id, p.owner, version);
        await nothingPosted(old);
      }

      // Also if there was nothing special to approve at the time of the review.
      const recent = await review(old.id, p.owner);
      await change(old.id, { invoiceDate: daysAgo(8) });
      await outdated(old.id, p.owner, recent);
      expect(data(await confirm(old.id, p.owner, await review(old.id, p.owner)), 200)).toMatchObject({
        status: "CONFIRMED",
        invoiceDate: daysAgo(8),
      });
    });

    it("holds for the version that was reviewed, by those who may give it", async () => {
      for (const browser of [p.owner, p.admin]) {
        const offer = await offered(SIX_PERCENT);
        const version = await review(offer.id, browser);
        // Saving a draft without a change does not make another version of it.
        await change(offer.id, SIX_PERCENT);
        await p.refused(() => confirm(offer.id, p.staff, version), 403, "DISCOUNT_NOT_AUTHORIZED");
        expect((await p.outsider.post(`${SALES}/${offer.id}/confirm`, { updatedAt: version })).status).toBe(404);
        data(await confirm(offer.id, browser, version), 200);
      }

      const old = await offered({ invoiceDate: daysAgo(8) });
      const version = await review(old.id, p.owner);
      for (const browser of [p.staff, p.admin]) {
        await p.refused(() => confirm(old.id, browser, version), 403, "BACKDATING_NOT_ALLOWED", "invoiceDate");
      }
      data(await confirm(old.id, p.owner, version), 200);
    });

    it("needs the version, also if the sale was an ordinary one when it was reviewed", async () => {
      const offers = [
        [await offered(SIX_PERCENT), p.admin],
        [await offered({ invoiceDate: daysAgo(8) }), p.owner],
      ] as const;
      const ordinary = await offered({});
      await change(ordinary.id, SIXTY_PERCENT);
      for (const [offer, browser] of [...offers, [ordinary, p.owner] as const]) {
        await p.refused(() => confirm(offer.id, browser), 400, "REVIEWED_VERSION_REQUIRED", "updatedAt");
        for (const wrong of ["2026-12-25", "", null]) {
          const send = () => browser.post(`${SALES}/${offer.id}/confirm`, { updatedAt: wrong });
          await p.refused(send, 400, "VALIDATION_FAILED", "updatedAt");
        }
        await nothingPosted(offer);
      }
    });

    it("is not asked for an ordinary sale, but a version that is sent must be the current one", async () => {
      const ordinary = await offered({});
      const version = await review(ordinary.id, p.staff);
      await change(ordinary.id, { invoiceDiscountAmount: "10" });
      await outdated(ordinary.id, p.staff, version);
      const { body, status } = await p.staff.http
        .post(`${SALES}/${ordinary.id}/confirm`)
        .set("Authorization", `Bearer ${p.staff.accessToken}`);
      expect([status, body.data?.status]).toEqual([200, "CONFIRMED"]);
    });

    it("cannot be passed by a change at the same moment", async () => {
      const inOrder = (id: string, ...requests: (() => PromiseLike<Response>)[]) =>
        heldUp(p.database.owner, ["SELECT 1 FROM sales WHERE id = $1 FOR UPDATE", [id]], requests);
      const raise = (id: string, values: Row) => () => p.staff.patch(`${SALES}/${id}`, values);

      // The confirmation was sent for the draft as it still was, and finds another one when it gets the lock.
      for (const [before, after] of [
        [SIX_PERCENT, SIXTY_PERCENT],
        [{ invoiceDate: daysAgo(8) }, { invoiceDate: daysAgo(20) }],
      ] as const) {
        const offer = await offered(before);
        const version = await review(offer.id, p.owner);
        const responses = await inOrder(offer.id, raise(offer.id, after), () => confirm(offer.id, p.owner, version));
        expect(responses.map(({ status, body }) => [status, body.code])).toEqual([
          [200, undefined],
          [409, "SALE_OUTDATED"],
        ]);
        await nothingPosted(offer);
      }

      // The other way round, the change comes too late.
      const offer = await offered(SIX_PERCENT);
      const version = await review(offer.id, p.owner);
      const responses = await inOrder(
        offer.id,
        () => confirm(offer.id, p.owner, version),
        raise(offer.id, SIXTY_PERCENT),
      );
      expect(responses.map(({ status, body }) => [status, body.code])).toEqual([
        [200, undefined],
        [409, "SALE_NOT_DRAFT"],
      ]);
      expect(await sale(offer.id)).toMatchObject({ status: "CONFIRMED", effectiveDiscountPercent: "6" });
    });

    it("counts once when it is repeated with its key", async () => {
      const offer = await offered(SIX_PERCENT);
      const key = randomUUID();
      const send = (version: string) => confirm(offer.id, p.admin, version).set("Idempotency-Key", key);
      const first = await review(offer.id);
      await change(offer.id, SIXTY_PERCENT);
      await p.refused(() => send(first), 409, "SALE_OUTDATED");
      // The refusal has not used the key.
      const second = await review(offer.id);
      const confirmedSale = data(await send(second), 200);
      expect(data(await send(second), 200)).toEqual(confirmedSale);
      await p.refused(() => send(first), 422, "IDEMPOTENCY_KEY_REUSED");
      expect((await audits(offer.id)).filter((action) => action === "sale.authorize-discount")).toHaveLength(1);
      expect(await p.stock(offer.productId)).toBe("0.000");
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
      const productId = await stocked("10", { gst_rate: "0", gst_treatment: "EXEMPT", selling_price: "33.20" });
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
      const receipt = {
        ...{ customerId: p.shop.customerId, paymentDate: TODAY, amount: "200", paymentMethodId: p.shop.cashId },
        financialAccountId: p.shop.cashAccountId,
        allocations: [{ type: "SALE", id: invoice.id, amount: "200" }],
      };
      data(await p.admin.post("/api/v1/customer-receipts", receipt).set("Idempotency-Key", randomUUID()), 201);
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

  describe("goods returned from an invoice that is dispatched", () => {
    /** An invoice for 10 pieces of each of these products, two days ago. */
    const invoiceOf = async (...productIds: string[]) => {
      const items = productIds.map((productId) => ({ productId, quantity: "10" }));
      const invoice = await confirmed(items, { invoiceDate: daysAgo(2) });
      return { id: invoice.id as string, lines: invoice.items.map((item: Row) => item.id) as string[] };
    };
    const back = (saleItemId: string, quantity: string, disposition = "SELLABLE") => ({
      saleItemId,
      quantity,
      disposition,
    });
    const sent = async (saleId: string, saleItemId: string, quantity: string, date = TODAY) =>
      data(await send(saleId, saleItemId, quantity, p.staff, date), 201);
    /** Of the first line: what was returned, what can be dispatched in all, and what is dispatched. */
    const quantities = async (saleId: string) => {
      const { dispatchStatus, items } = await sale(saleId);
      const { returnedQuantity, dispatchableQuantity, dispatchedQuantity } = items[0];
      return [returnedQuantity, dispatchableQuantity, dispatchedQuantity, dispatchStatus];
    };
    const exceeded = (saleId: string, saleItemId: string, quantity: string) =>
      p.refused(() => send(saleId, saleItemId, quantity), 409, "DISPATCH_QUANTITY_EXCEEDED", "items.0.quantity");
    /** What the audit log says can no longer be dispatched since a return, or since a dispatch was cancelled. */
    const noLongerDispatchable = async ({ id }: { id: string }) => {
      const records = await p.audits(id);
      const record = records.find(({ action }) => action === "sales-return.confirm" || action === "dispatch.cancel");
      return (record!.after as { noLongerDispatchable: Row[] }).noLongerDispatchable;
    };
    const notCancelled = ({ id }: { id: string }) => p.refused(() => cancelDispatch(id), 409, "DISPATCH_HAS_RETURNS");

    it("cannot be dispatched any more, if they had not been", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      await returned(id, [back(line, "2")]);
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);
      await exceeded(id, line, "9");
      expect(await sent(id, line, "5")).toMatchObject({
        items: [{ invoiceQuantity: "10", dispatchableQuantity: "8", dispatchedQuantity: "5", pendingQuantity: "3" }],
      });
      await exceeded(id, line, "4");
      await sent(id, line, "3");
      expect(await quantities(id)).toEqual(["2", "8", "8", "FULLY_DISPATCHED"]);

      // The two pieces went back to stock once, and no dispatch moved any.
      expect(await p.stock(productId)).toBe("2.000");
      expect((await p.movements(productId)).map((row) => row.movement_type)).toEqual([
        "OPENING_STOCK",
        "SALE",
        "SALES_RETURN",
      ]);
      await p.reconcile();
    });

    it("add up over several returns, whatever their condition", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      const first = await returned(id, [back(line, "1"), back(line, "2", "DAMAGED")]);
      const second = await returned(id, [back(line, "1", "EXPIRED")]);
      expect(await quantities(id)).toEqual(["4", "6", "0", "PENDING"]);
      expect(await noLongerDispatchable(first)).toEqual([{ saleItemId: line, quantity: "3" }]);
      expect(await noLongerDispatchable(second)).toEqual([{ saleItemId: line, quantity: "1" }]);
      await exceeded(id, line, "7");
      await sent(id, line, "6");
      const listed = async (status: string) =>
        data(await p.staff.get(`${SALES}?dispatchStatus=${status}&productId=${productId}`), 200);
      expect(await listed("FULLY_DISPATCHED")).toMatchObject([{ id, dispatchStatus: "FULLY_DISPATCHED" }]);
      expect(await listed("PARTIALLY_DISPATCHED")).toEqual([]);
    });

    it("leave what is pending alone, if they had been dispatched", async () => {
      const { id, lines } = await invoiceOf(await stocked(), await stocked());
      const [line, other] = lines as [string, string];
      await sent(id, line, "4");
      expect(await noLongerDispatchable(await returned(id, [back(line, "3")]))).toEqual([]);
      expect(await quantities(id)).toEqual(["3", "10", "4", "PARTIALLY_DISPATCHED"]);

      // The customer has only one more, so the other two were never dispatched.
      const credit = await returned(id, [back(line, "3")]);
      expect(await noLongerDispatchable(credit)).toEqual([{ saleItemId: line, quantity: "2" }]);
      expect(await quantities(id)).toEqual(["6", "8", "4", "PARTIALLY_DISPATCHED"]);
      await exceeded(id, line, "5");
      await sent(id, line, "4");
      await exceeded(id, line, "1");
      expect((await sale(id)).items[1]).toMatchObject({ dispatchableQuantity: "10", dispatchedQuantity: "0" });
      await sent(id, other, "10");
      expect(await quantities(id)).toEqual(["6", "8", "8", "FULLY_DISPATCHED"]);
    });

    it("rule out cancelling the dispatches before their return", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      const [first, second] = [await sent(id, line, "3"), await sent(id, line, "4")];
      await returned(id, [back(line, "2")]);
      // The return does not say which of the two its goods had left with.
      await notCancelled(first);
      await notCancelled(second);

      // A dispatch recorded afterwards cannot have contained them.
      const later = await sent(id, line, "3");
      expect(await quantities(id)).toEqual(["2", "10", "10", "FULLY_DISPATCHED"]);
      data(await cancelDispatch(later.id.toUpperCase()), 200);
      expect(await quantities(id)).toEqual(["2", "10", "7", "PARTIALLY_DISPATCHED"]);
      await notCancelled(first);
      expect(await p.stock(productId)).toBe("2.000");
      await p.reconcile();
    });

    it("leave a dispatch without them free to be cancelled", async () => {
      const { id, lines } = await invoiceOf(await stocked(), await stocked());
      const [line, other] = lines as [string, string];
      const cancelled = await sent(id, line, "5");
      data(await cancelDispatch(cancelled.id), 200);
      await returned(id, [back(line, "2")]);
      // Nothing was with the customer, as that dispatch does not count.
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);

      const dispatch = await sent(id, line, "8");
      await returned(id, [back(other, "1")]);
      const { items } = data(await cancelDispatch(dispatch.id), 200);
      expect(items).toMatchObject([{ quantity: "8", pendingQuantity: "8" }]);
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);
      await exceeded(id, line, "9");
      await sent(id, line, "8");
    });

    it("keep a dispatch of several lines, even if only one of these came back", async () => {
      const { id, lines } = await invoiceOf(await stocked(), await stocked());
      const items = lines.map((saleItemId) => ({ saleItemId, quantity: "4" }));
      const sendBoth = async () =>
        data(await p.staff.post(DISPATCHES, { saleId: id, dispatchDate: TODAY, items }), 201);
      const ofBoth = async () =>
        (await sale(id)).items.map((item: Row) => [item.dispatchableQuantity, item.dispatchedQuantity]);

      const first = await sendBoth();
      await returned(id, [back(lines[1]!, "5")]);
      const second = await sendBoth();
      const dispatched = (total: string) => [
        ["10", total],
        ["9", total],
      ];
      expect(await ofBoth()).toEqual(dispatched("8"));
      await notCancelled(first);
      data(await cancelDispatch(second.id), 200);
      expect(await ofBoth()).toEqual(dispatched("4"));
    });

    it("are placed by the dates of the documents when one of them is recorded late", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      const first = await returnDraft(id, [back(line, "2")], { returnDate: daysAgo(1) });
      const today = await sent(id, line, "5");
      // Yesterday the customer had nothing yet, so today's dispatch did not contain them.
      const credit = data(await confirmReturn(first.id), 200);
      expect(await noLongerDispatchable(credit)).toEqual([{ saleItemId: line, quantity: "2" }]);
      expect(await quantities(id)).toEqual(["2", "8", "5", "PARTIALLY_DISPATCHED"]);
      await exceeded(id, line, "4");
      data(await cancelDispatch(today.id), 200);
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);

      // Those of a dispatch before that return may be the ones that came back. They stay out all the same.
      const before = await sent(id, line, "4", daysAgo(2));
      const after = await sent(id, line, "4");
      expect(await quantities(id)).toEqual(["2", "8", "8", "FULLY_DISPATCHED"]);
      await notCancelled(before);
      const second = await returnDraft(id, [back(line, "3", "DAMAGED")], { returnDate: daysAgo(1) });
      data(await confirmReturn(second.id), 200);
      data(await cancelDispatch(after.id), 200);
      expect(await quantities(id)).toEqual(["5", "8", "4", "PARTIALLY_DISPATCHED"]);
      await notCancelled(before);
      expect(await p.stock(productId)).toBe("2.000");
      await p.reconcile();
    });

    it("had not been dispatched if their draft was entered before a dispatch of that day", async () => {
      const { id, lines } = await invoiceOf(await stocked());
      const [line] = lines as [string];
      const { id: draftId } = await returnDraft(id, [back(line, "2")]);
      const dispatch = await sent(id, line, "5");
      const credit = data(await confirmReturn(draftId), 200);
      expect(await noLongerDispatchable(credit)).toEqual([{ saleItemId: line, quantity: "2" }]);
      expect(await quantities(id)).toEqual(["2", "8", "5", "PARTIALLY_DISPATCHED"]);
      await exceeded(id, line, "4");
      // They can also have come back after it, until the return was confirmed.
      await notCancelled(dispatch);
    });

    it("are taken off as far as they can be, and wholly once a later dispatch is cancelled", async () => {
      const { id, lines } = await invoiceOf(await stocked());
      const [line] = lines as [string];
      const { id: draftId } = await returnDraft(id, [back(line, "2")], { returnDate: daysAgo(1) });
      await sent(id, line, "5", daysAgo(1));
      const today = await sent(id, line, "4");
      // Only one piece is left, so one of the two had been part of yesterday's dispatch.
      const credit = data(await confirmReturn(draftId), 200);
      expect(await noLongerDispatchable(credit)).toEqual([{ saleItemId: line, quantity: "1" }]);
      expect(await quantities(id)).toEqual(["2", "9", "9", "FULLY_DISPATCHED"]);

      // Without today's dispatch, that is no longer certain.
      data(await cancelDispatch(today.id), 200);
      expect(await noLongerDispatchable(today)).toEqual([{ saleItemId: line, quantity: "1" }]);
      expect(await quantities(id)).toEqual(["2", "8", "5", "PARTIALLY_DISPATCHED"]);
      await exceeded(id, line, "4");
    });

    it("are refused with a date that contradicts a dispatch", async () => {
      const [corrected, cancelled] = [await stocked(), await stocked()];
      const { id, lines } = await invoiceOf(corrected, cancelled);
      const [line, other] = lines as [string, string];
      const refused = async (saleItemId: string) => {
        const { id: draftId } = await returnDraft(id, [back(saleItemId, "2")], { returnDate: daysAgo(1) });
        const dispatch = await sent(id, saleItemId, "9");
        // Only 8 would have been left to send today.
        await p.refused(() => confirmReturn(draftId), 409, "RETURN_CONTRADICTS_DISPATCH", "returnDate");
        return { draftId, dispatch };
      };
      const [first, second] = [await refused(line), await refused(other)];
      expect(await quantities(id)).toEqual(["0", "10", "9", "PARTIALLY_DISPATCHED"]);
      expect([await p.stock(corrected), await p.stock(cancelled)]).toEqual(["0.000", "0.000"]);

      // They came back today: one had been dispatched, and the other one was the last that was left.
      data(await p.admin.patch(`${RETURNS}/${first.draftId}`, { returnDate: TODAY }), 200);
      data(await confirmReturn(first.draftId), 200);
      expect(await quantities(id)).toEqual(["2", "9", "9", "PARTIALLY_DISPATCHED"]);
      await exceeded(id, line, "1");

      // The date was right, but not the dispatch.
      data(await cancelDispatch(second.dispatch.id), 200);
      data(await confirmReturn(second.draftId), 200);
      expect((await sale(id)).items[1]).toMatchObject({ dispatchableQuantity: "8", dispatchedQuantity: "0" });
      await exceeded(id, other, "9");
      expect([await p.stock(corrected), await p.stock(cancelled)]).toEqual(["2.000", "2.000"]);
      await p.reconcile();
    });

    it("stay out through any mix of dispatches, returns and cancellations", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      const steps: [() => Promise<unknown>, string[]][] = [
        [() => returned(id, [back(line, "1")]), ["1", "9", "0"]],
        [() => sent(id, line, "4"), ["1", "9", "4"]],
        [() => returned(id, [back(line, "2")]), ["3", "9", "4"]],
        [() => sent(id, line, "2"), ["3", "9", "6"]],
        [() => returned(id, [back(line, "5", "DAMAGED")]), ["8", "8", "6"]],
        [() => sent(id, line, "2"), ["8", "8", "8"]],
        [() => returned(id, [back(line, "2")]), ["10", "8", "8"]],
      ];
      for (const [step, expected] of steps) {
        await step();
        expect((await quantities(id)).slice(0, 3)).toEqual(expected);
      }
      const dispatches = data(await p.staff.get(`${DISPATCHES}?saleId=${id}`), 200);
      expect(dispatches).toHaveLength(3);
      for (const dispatch of dispatches) await notCancelled(dispatch);
      await exceeded(id, line, "1");
      // 5 of the 10 were sellable, and came back to stock once.
      expect(await p.stock(productId)).toBe("5.000");
      await p.reconcile();
    });

    /** The first request gets the lock of the invoice, and the second one waits for it. */
    const inOrder = (saleId: string, ...requests: (() => PromiseLike<Response>)[]) =>
      heldUp(p.database.owner, ["SELECT 1 FROM sales WHERE id = $1 FOR UPDATE", [saleId]], requests);

    it("count once when a request is repeated with its key", async () => {
      const productId = await stocked();
      const { id, lines } = await invoiceOf(productId);
      const [line] = lines as [string];
      const drafts = [await returnDraft(id, [back(line, "2")]), await returnDraft(id, [back(line, "1")])];
      const keys = [randomUUID(), randomUUID(), randomUUID()] as const;
      const confirmOnce = () => confirmReturn(drafts[0]!.id).set("Idempotency-Key", keys[0]);
      const sendOnce = () => send(id, line, "5").set("Idempotency-Key", keys[1]);

      const confirmations = await inOrder(id, confirmOnce, confirmOnce);
      expect(confirmations.map(({ status }) => status)).toEqual([200, 200]);
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);
      expect(await p.stock(productId)).toBe("2.000");

      const [dispatch, same] = (await inOrder(id, sendOnce, sendOnce)).map((response) => data(response, 201));
      expect(same.id).toBe(dispatch.id);
      expect(await quantities(id)).toEqual(["2", "8", "5", "PARTIALLY_DISPATCHED"]);

      // A cancellation that is repeated after a later return is still the one that was made.
      const cancelOnce = () => cancelDispatch(dispatch.id).set("Idempotency-Key", keys[2]);
      data(await cancelOnce(), 200);
      await sent(id, line, "4");
      data(await confirmReturn(drafts[1]!.id), 200);
      expect(data(await cancelOnce(), 200)).toMatchObject({ id: dispatch.id, status: "CANCELLED" });
      // The draft was there before the last dispatch, so its piece had not been part of that.
      expect(await quantities(id)).toEqual(["3", "7", "4", "PARTIALLY_DISPATCHED"]);
      await p.reconcile();
    });

    it("and dispatches recorded at the same time never count the same goods", async () => {
      const { id, lines } = await invoiceOf(await stocked());
      const [line] = lines as [string];
      const [first, second] = [
        await returnDraft(id, [back(line, "4")]),
        await returnDraft(id, [back(line, "5", "DAMAGED")]),
      ];
      const afterReturn = await inOrder(
        id,
        () => confirmReturn(first.id),
        () => send(id, line, "7"),
        () => send(id, line, "6"),
      );
      expect(afterReturn.map(({ status, body }) => [status, body.code])).toEqual([
        [200, undefined],
        [409, "DISPATCH_QUANTITY_EXCEEDED"],
        [201, undefined],
      ]);
      expect(await quantities(id)).toEqual(["4", "6", "6", "FULLY_DISPATCHED"]);
      data(await cancelDispatch(afterReturn[2]!.body.data.id), 200);

      // The other way round, all 5 count, but at most one of the goods returned now had not been dispatched.
      const beforeReturn = await inOrder(
        id,
        () => send(id, line, "5"),
        () => confirmReturn(second.id),
        () => send(id, line, "2"),
      );
      expect(beforeReturn.map(({ status }) => status)).toEqual([201, 200, 409]);
      expect(await quantities(id)).toEqual(["9", "5", "5", "FULLY_DISPATCHED"]);
    });

    it("and the cancellation of their dispatch cannot pass each other", async () => {
      const { id, lines } = await invoiceOf(await stocked());
      const [line] = lines as [string];
      const [first, second] = [await sent(id, line, "5"), await sent(id, line, "5")];
      data(await cancelDispatch(second.id), 200);
      const drafts = [await returnDraft(id, [back(line, "2")]), await returnDraft(id, [back(line, "2")])];

      // Cancelled first: these goods never left, and those returned are not dispatchable.
      const cancelledFirst = await inOrder(
        id,
        () => cancelDispatch(first.id),
        () => confirmReturn(drafts[0]!.id),
      );
      expect(cancelledFirst.map(({ status }) => status)).toEqual([200, 200]);
      expect(await quantities(id)).toEqual(["2", "8", "0", "PENDING"]);

      const third = await sent(id, line, "5");
      const returnedFirst = await inOrder(
        id,
        () => confirmReturn(drafts[1]!.id),
        () => cancelDispatch(third.id),
      );
      expect(returnedFirst.map(({ status, body }) => [status, body.code])).toEqual([
        [200, undefined],
        [409, "DISPATCH_HAS_RETURNS"],
      ]);
      expect(await quantities(id)).toEqual(["4", "6", "5", "PARTIALLY_DISPATCHED"]);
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
    // Nor that goods of the dispatch were returned.
    data(await confirmReturn(salesReturn.id), 200);
    await missing(p.outsider.post(`${DISPATCHES}/${dispatch.id}/cancel`, { reason: "x" }));
    const theirDispatch = await send(invoice.id, items[0]!.saleItemId, "1", p.outsider);
    expect(refusal(theirDispatch)).toEqual({ status: 400, code: "SALE_NOT_AVAILABLE", fields: ["saleId"] });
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
