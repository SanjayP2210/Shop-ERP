import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { createShop, next } from "../support/fixtures.ts";
import { heldUp, overlapping } from "../support/overlap.ts";
import { BILLS, Purchasing, outcomes, TODAY, YEAR, data, daysAgo, inDays, refusal } from "../support/purchasing.ts";

/** An unusual price, so that a leak is found anywhere in a response. */
const COST = "71.0423";
const KEY = "Idempotency-Key";

describe("purchase bills", () => {
  let p: Purchasing;
  let productId: string;
  let supplierId: string;

  beforeAll(async () => {
    p = await Purchasing.start();
    ({ productId, supplierId } = p.shop);
  });
  afterAll(() => p?.stop());

  const create = (values: Row = {}, browser = p.admin) => browser.post(BILLS, p.bill(values));
  const patch = (id: string, change: Row, browser = p.admin) => browser.patch(`${BILLS}/${id}`, change);
  const confirm = (id: string, browser = p.admin) => browser.post(`${BILLS}/${id}/confirm`);

  describe("a new draft", () => {
    it("is saved with every amount calculated by the server, and audited", async () => {
      const gloves = await p.product({ gst_rate: "18", hsn_code: "40151900", name: "Gloves", product_code: "GLV-1" });
      const response = await p.admin.post(BILLS, {
        supplierId,
        supplierInvoiceNumber: "  AB/26-27/7 ",
        invoiceDate: daysAgo(2),
        purchaseDate: daysAgo(1),
        invoiceDiscountAmount: "15",
        roundOff: "-0.28",
        notes: "Delivered in two boxes",
        items: [
          { productId: gloves, quantity: "1", unitPrice: "100", discountAmount: "10" },
          { productId, quantity: "2", unitPrice: "30.0000", gstRate: "5" },
        ],
      });
      expect(response.body.message).toBe("Purchase bill created");
      expect(response.body.meta).toEqual({ warnings: [] });
      const bill = data(response, 201);
      expect(bill).toMatchObject({
        purchaseNumber: null,
        status: "DRAFT",
        financialYear: null,
        supplierInvoiceNumber: "AB/26-27/7",
        invoiceDate: daysAgo(2),
        purchaseDate: daysAgo(1),
        supplierName: "Test Supplier",
        supplierGstin: "24ABCDE1234F1Z5",
        supplyType: "INTRA_STATE",
        subtotal: "160",
        invoiceDiscountAmount: "15",
        discountAmount: "25",
        taxableAmount: "135",
        cgstAmount: "8.64",
        sgstAmount: "8.64",
        igstAmount: "0",
        totalTax: "17.28",
        roundOff: "-0.28",
        grandTotal: "152",
        createdById: p.adminAccount.id,
        confirmedAt: null,
      });
      expect(bill.items).toMatchObject([
        {
          lineNumber: 1,
          productId: gloves,
          productCode: "GLV-1",
          productName: "Gloves",
          hsnCode: "40151900",
          unitSymbol: "pc",
          quantity: "1",
          unitPrice: "100",
          grossAmount: "100",
          lineDiscountAmount: "10",
          invoiceDiscountShare: "9",
          taxableAmount: "81",
          gstRate: "18",
          cgstAmount: "7.29",
          lineTotal: "95.58",
          batchNumber: null,
          returnedQuantity: "0",
        },
        { lineNumber: 2, productId, invoiceDiscountShare: "6", taxableAmount: "54", gstRate: "5", lineTotal: "56.7" },
      ]);
      expect(data(await p.admin.get(`${BILLS}/${bill.id}`), 200)).toEqual(bill);
      expect(await p.audits(bill.id)).toMatchObject([
        {
          tenant_id: p.shop.tenantId,
          user_id: p.adminAccount.id,
          request_id: response.headers["x-request-id"],
          action: "purchase.create",
          entity_type: "purchase",
          before: null,
          after: {
            supplierInvoiceNumber: "AB/26-27/7",
            grandTotal: "152",
            items: [{ quantity: "1" }, { quantity: "2" }],
          },
        },
      ]);
    });

    it("changes no stock, batch, ledger or number", async () => {
      const tracked = await p.product({ track_batches: true });
      await p.draftBill({ items: [p.line({ productId: tracked, batchNumber: "B-1", expiryDate: inDays(300) })] });
      expect(await p.stock(tracked)).toBeNull();
      expect(await p.movements(tracked)).toEqual([]);
      expect(await p.sql("SELECT 1 FROM product_batches WHERE product_id = $1", [tracked])).toEqual([]);
      const status = data(await p.admin.get(`/api/v1/inventory/stock-status?search=${tracked}`), 200);
      expect(status).toEqual([]);
      expect((await p.sql("SELECT count(*)::int AS n FROM supplier_ledger_entries"))[0]).toEqual({ n: 0 });
      expect((await p.sql("SELECT count(*)::int AS n FROM document_sequences"))[0]).toEqual({ n: 0 });
    });

    it("has IGST when the supplier is in another state", async () => {
      const elsewhere = await p.supplier({ state_code: "27", gstin: "27ABCDE1234F1Z5" });
      expect(await p.draftBill({ supplierId: elsewhere })).toMatchObject({
        supplyType: "INTER_STATE",
        cgstAmount: "0",
        sgstAmount: "0",
        igstAmount: "40",
        grandTotal: "840",
      });
    });

    it("needs the GST rate of a supplier without a GSTIN, and warns if there is tax", async () => {
      const unregistered = await p.supplier();
      await p.refused(() => create({ supplierId: unregistered }), 400, "GST_RATE_REQUIRED", "items.0.gstRate");
      const free = await create({ supplierId: unregistered, items: [p.line({ gstRate: "0" })] });
      expect(data(free, 201)).toMatchObject({ totalTax: "0", grandTotal: "800" });
      expect(free.body.meta.warnings).toEqual([]);
      const taxed = await create({ supplierId: unregistered, items: [p.line({ gstRate: "5" })] });
      expect(taxed.body.meta.warnings).toEqual([
        { field: "supplierId", message: "The bill has GST, but the supplier has no GSTIN" },
      ]);
    });

    it("warns of a batch without an expiry date, and of an invoice number used before", async () => {
      const tracked = await p.product({ track_batches: true });
      const items = [p.line(), p.line({ productId: tracked, batchNumber: "B-1" })];
      const { supplierInvoiceNumber } = await p.draftBill();
      const response = await create({ items, supplierInvoiceNumber: ` ${supplierInvoiceNumber.toLowerCase()} ` });
      data(response, 201);
      expect(response.body.meta.warnings.map(({ field }: { field: string }) => field)).toEqual([
        ...["supplierInvoiceNumber", "items.1.expiryDate"],
      ]);
    });

    it.each<[string, Row, string]>([
      ["no supplier", { supplierId: undefined }, "supplierId"],
      ["a supplier that is no ID", { supplierId: "S-1" }, "supplierId"],
      ["a blank invoice number", { supplierInvoiceNumber: "  " }, "supplierInvoiceNumber"],
      ["an invoice number of 51 characters", { supplierInvoiceNumber: "x".repeat(51) }, "supplierInvoiceNumber"],
      ["no invoice date", { invoiceDate: null }, "invoiceDate"],
      ["a date that does not exist", { purchaseDate: "2026-02-30" }, "purchaseDate"],
      ["a date with a time", { purchaseDate: "2026-02-20T00:00:00Z" }, "purchaseDate"],
      ["no lines", { items: [] }, "items"],
      ["lines that are no list", { items: {} }, "items"],
      ["a line that is no object", { items: ["x"] }, "items"],
      ["201 lines", { items: Array.from({ length: 201 }, () => ({})) }, "items"],
      ["a negative discount", { invoiceDiscountAmount: "-1" }, "invoiceDiscountAmount"],
      ["a round-off with three decimals", { roundOff: "0.001" }, "roundOff"],
      ["a total of its own", { grandTotal: "1" }, "grandTotal"],
      ["a status", { status: "CONFIRMED" }, "status"],
      ["a business", { tenantId: randomUUID() }, "tenantId"],
    ])("is refused with %s", async (_what, values, field) => {
      const response = await create(values);
      expect(response.status).toBe(400);
      expect(refusal(response).fields.every((name: string) => name.startsWith(field))).toBe(true);
    });

    it.each<[string, Row, string]>([
      ["no product", { productId: undefined }, "productId"],
      ["no quantity", { quantity: undefined }, "quantity"],
      ["a quantity of 0", { quantity: "0.000" }, "quantity"],
      ["a negative quantity", { quantity: "-1" }, "quantity"],
      ["a quantity as a number", { quantity: 1 }, "quantity"],
      ["no price", { unitPrice: undefined }, "unitPrice"],
      ["a negative price", { unitPrice: "-0.01" }, "unitPrice"],
      ["a price with five decimals", { unitPrice: "1.00001" }, "unitPrice"],
      ["a GST rate above 100", { gstRate: "100.01" }, "gstRate"],
      ["a negative GST rate", { gstRate: "-5" }, "gstRate"],
      ["an impossible expiry date", { expiryDate: "2027-02-29" }, "expiryDate"],
      ["tax of its own", { cgstAmount: "1" }, "cgstAmount"],
    ])("is refused with a line with %s", async (_what, values, field) => {
      await p.refused(
        () => create({ items: [p.line(), p.line(values)] }),
        400,
        "VALIDATION_FAILED",
        `items.1.${field}`,
      );
    });

    it("is refused with what does not fit the supplier, product or amounts", async () => {
      const [tracked, inactive] = [await p.product({ track_batches: true }), await p.product({ status: "INACTIVE" })];
      const inactiveSupplier = await p.supplier({ status: "INACTIVE" });
      const lineWith = (values: Row) => ({ items: [p.line(values)] });
      const cases: [Row, string, string][] = [
        [{ supplierId: randomUUID() }, "SUPPLIER_NOT_AVAILABLE", "supplierId"],
        [{ supplierId: inactiveSupplier }, "SUPPLIER_NOT_AVAILABLE", "supplierId"],
        [lineWith({ productId: randomUUID() }), "PRODUCT_NOT_AVAILABLE", "items.0.productId"],
        [lineWith({ productId: inactive }), "PRODUCT_NOT_AVAILABLE", "items.0.productId"],
        [lineWith({ quantity: "1.5" }), "QUANTITY_TOO_PRECISE", "items.0.quantity"],
        [lineWith({ batchNumber: "B-1" }), "BATCH_NOT_TRACKED", "items.0.batchNumber"],
        [lineWith({ expiryDate: inDays(9) }), "BATCH_NOT_TRACKED", "items.0.expiryDate"],
        [lineWith({ productId: tracked }), "BATCH_REQUIRED", "items.0.batchNumber"],
        [
          lineWith({ productId: tracked, batchNumber: "B-1", expiryDate: daysAgo(1) }),
          "BATCH_EXPIRED",
          "items.0.expiryDate",
        ],
        [lineWith({ discountAmount: "800.01" }), "DISCOUNT_TOO_HIGH", "items.0.discountAmount"],
        [{ invoiceDiscountAmount: "800.01" }, "DISCOUNT_TOO_HIGH", "invoiceDiscountAmount"],
        [{ roundOff: "1.01" }, "ROUND_OFF_TOO_HIGH", "roundOff"],
        [{ invoiceDate: inDays(1) }, "DATE_IN_FUTURE", "invoiceDate"],
        [{ purchaseDate: inDays(1) }, "DATE_IN_FUTURE", "purchaseDate"],
      ];
      const before = await p.state();
      for (const [values, code, field] of cases) {
        expect(refusal(await create(values))).toEqual({ status: 400, code, fields: [field] });
      }
      expect(await p.state()).toEqual(before);
    });

    it("answers for records of another business as for ones that do not exist", async () => {
      const { supplierId: theirSupplier, productId: theirProduct } = p.otherShop;
      await p.refused(() => create({ supplierId: theirSupplier }), 400, "SUPPLIER_NOT_AVAILABLE", "supplierId");
      await p.refused(
        () => create({ items: [p.line({ productId: theirProduct })] }),
        400,
        "PRODUCT_NOT_AVAILABLE",
        "items.0.productId",
      );
    });

    it("needs the state of the business, which decides the tax", async () => {
      await p.sql("UPDATE businesses SET state_code = NULL WHERE id = $1", [p.shop.tenantId]);
      await p.refused(() => create(), 409, "BUSINESS_STATE_REQUIRED");
      await p.sql("UPDATE businesses SET state_code = '24' WHERE id = $1", [p.shop.tenantId]);
    });
  });

  describe("changing a draft", () => {
    it("changes only the given fields, calculates again and audits the difference", async () => {
      const bill = await p.draftBill({ notes: "Old", items: [p.line(), p.line({ quantity: "2" })] });
      const response = await patch(bill.id, { invoiceDiscountAmount: "96", notes: null });
      const changed = data(response, 200);
      expect(changed).toMatchObject({ taxableAmount: "864", grandTotal: "907.2", notes: null, status: "DRAFT" });
      expect(changed.supplierInvoiceNumber).toBe(bill.supplierInvoiceNumber);
      // The lines are the same ones, so something may refer to them.
      expect(changed.items.map(({ id }: Row) => id)).toEqual(bill.items.map(({ id }: Row) => id));
      const [, audit] = await p.audits(bill.id);
      expect(audit).toMatchObject({ action: "purchase.update", request_id: response.headers["x-request-id"] });
      expect(audit?.before).toEqual({ invoiceDiscountAmount: "0", notes: "Old", grandTotal: "1008" });
      expect(audit?.after).toEqual({ invoiceDiscountAmount: "96", notes: null, grandTotal: "907.2" });
    });

    it("replaces the lines", async () => {
      const other = await p.product();
      const bill = await p.draftBill({ items: [p.line(), p.line()] });
      const changed = data(await patch(bill.id, { items: [p.line({ productId: other, unitPrice: "1" })] }), 200);
      expect(changed.items).toMatchObject([{ id: bill.items[0].id, lineNumber: 1, productId: other }]);
      expect(changed.grandTotal).toBe("10.5");
    });

    it("saves nothing if nothing is different", async () => {
      const bill = await p.draftBill();
      const before = await p.state();
      expect(data(await patch(bill.id, { invoiceDiscountAmount: "0.00", items: [p.line()] }), 200)).toEqual(bill);
      expect(await p.state()).toEqual(before);
    });

    it("is refused with what a new draft is refused with", async () => {
      const { id } = await p.draftBill();
      const { status, fields } = refusal(await patch(id, { items: null }));
      expect([status, new Set(fields)]).toEqual([400, new Set(["items"])]);
      await p.refused(
        () => patch(id, { supplierId: p.otherShop.supplierId }),
        400,
        "SUPPLIER_NOT_AVAILABLE",
        "supplierId",
      );
      await p.refused(() => patch(id, { purchaseDate: inDays(1) }), 400, "DATE_IN_FUTURE", "purchaseDate");
    });

    it("may delete it, which the audit log keeps", async () => {
      const { id, supplierInvoiceNumber } = await p.draftBill();
      const response = await p.admin.delete(`${BILLS}/${id}`);
      expect(data(response, 200)).toBeNull();
      expect((await p.admin.get(`${BILLS}/${id}`)).status).toBe(404);
      expect((await p.audits(id)).at(-1)).toMatchObject({
        action: "purchase.delete-draft",
        before: { supplierInvoiceNumber },
        after: null,
      });
    });
  });

  describe("confirming", () => {
    it("saves the number, stock, average cost, ledger entry and audit records together", async () => {
      const product = await p.product();
      const items = [p.line({ productId: product, quantity: "4", unitPrice: "100", discountAmount: "40" })];
      const { id } = await p.draftBill({ items, purchaseDate: daysAgo(3), roundOff: "0.5" });
      const response = await confirm(id);
      expect(response.body.message).toBe("Purchase bill confirmed");
      const bill = data(response, 200);
      expect(bill).toMatchObject({
        purchaseNumber: expect.stringMatching(new RegExp(`^PUR/${YEAR}/\\d{5}$`)),
        status: "CONFIRMED",
        paymentStatus: "UNPAID",
        grandTotal: "378.5",
        outstandingAmount: "378.5",
        confirmedAt: expect.any(String),
        confirmedById: p.adminAccount.id,
      });
      expect(await p.stock(product)).toBe("4.000");
      expect(await p.movements(product)).toMatchObject([
        {
          movement_type: "PURCHASE",
          quantity: "4.000",
          previous_quantity: "0.000",
          new_quantity: "4.000",
          // After the discount, without GST and round-off.
          unit_cost: "90.0000",
          average_cost: "90.0000",
          purchase_item_id: bill.items[0].id,
          created_by_id: p.adminAccount.id,
        },
      ]);
      expect(await p.sql("SELECT * FROM supplier_ledger_entries WHERE purchase_id = $1", [id])).toMatchObject([
        { entry_type: "PURCHASE", supplier_id: supplierId, credit: "378.50", debit: "0.00" },
      ]);
      expect(await p.audits(id)).toMatchObject([
        { action: "purchase.create" },
        { action: "stock.post", after: { date: daysAgo(3), movements: [{ productId: product, quantity: "4" }] } },
        {
          action: "purchase.confirm",
          before: { status: "DRAFT" },
          after: { status: "CONFIRMED", purchaseNumber: bill.purchaseNumber, grandTotal: "378.5" },
        },
      ]);
    });

    it("numbers bills one after another, without gaps after a failure", async () => {
      const numbers: number[] = [];
      for (let i = 0; i < 2; i++) {
        const failing = await p.draftBill();
        const restore = await p.failing("supplier_ledger_entries", "P0001");
        expect((await confirm(failing.id)).status).toBe(500);
        await restore();
        numbers.push(Number((await p.confirmedBill()).purchaseNumber.slice(-5)));
      }
      expect(numbers[1]).toBe(numbers[0]! + 1);
    });

    it.each(["product_batches", "stock_movements", "supplier_ledger_entries", "document_sequences"])(
      "leaves nothing behind if saving to %s fails",
      async (table) => {
        const tracked = await p.product({ track_batches: true });
        const items = [p.line({ productId: tracked, batchNumber: "B-1" })];
        const { id } = await p.draftBill({ items });
        const before = await p.state();
        const restore = await p.failing(table, "P0001");
        const response = await confirm(id).set(KEY, `fail-${table}`);
        expect(refusal(response)).toEqual({ status: 500, code: "INTERNAL_SERVER_ERROR", fields: [] });
        expect(JSON.stringify(response.body)).not.toMatch(/test failure|prisma|sql|stack/i);
        expect(await p.state()).toEqual(before);
        await restore();
        // The same request can be repeated.
        expect(data(await confirm(id).set(KEY, `fail-${table}`), 200).status).toBe("CONFIRMED");
        expect(await p.movements(tracked)).toHaveLength(1);
      },
    );

    it("tries again after a deadlock, and gives up after three", async () => {
      const product = await p.product();
      const { id } = await p.draftBill({ items: [p.line({ productId: product })] });
      const before = await p.state();
      let restore = await p.failing("stock_movements", "40P01", 3);
      expect(refusal(await confirm(id))).toEqual({ status: 409, code: "CONCURRENT_CHANGE", fields: [] });
      await restore();
      expect(await p.state()).toEqual(before);
      restore = await p.failing("stock_movements", "40P01", 2);
      expect(data(await confirm(id), 200).status).toBe("CONFIRMED");
      await restore();
      expect(await p.stock(product)).toBe("10.000");
    });

    it("does not try again after waiting too long for a lock", async () => {
      const { id } = await p.draftBill();
      const restore = await p.failing("stock_movements", "55P03", 1);
      expect(refusal(await confirm(id))).toEqual({ status: 409, code: "CONCURRENT_CHANGE", fields: [] });
      await restore();
    });

    it("happens once, however often it is asked for", async () => {
      const product = await p.product();
      const { id } = await p.draftBill({ items: [p.line({ productId: product })] });
      const twice = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(id), () => confirm(id)]);
      expect(outcomes(twice)).toEqual(["200", "409 PURCHASE_BILL_NOT_DRAFT"]);
      await p.refused(() => confirm(id), 409, "PURCHASE_BILL_NOT_DRAFT");
      expect(await p.stock(product)).toBe("10.000");
      expect(await p.movements(product)).toHaveLength(1);
      expect(await p.sql("SELECT 1 FROM supplier_ledger_entries WHERE purchase_id = $1", [id])).toHaveLength(1);
    });

    it("answers a repeated request like the first with an Idempotency-Key, also at the same time", async () => {
      const product = await p.product();
      const { id } = await p.draftBill({ items: [p.line({ productId: product })] });
      const send = () => confirm(id).set(KEY, "confirm-1");
      const [first, second] = await overlapping(p.database.owner, p.shop.tenantId, [send, send]);
      const bill = data(first!, 200);
      expect(data(second!, 200)).toEqual(bill);
      expect(data(await send(), 200)).toEqual(bill);
      expect(await p.movements(product)).toHaveLength(1);
    });

    it("creates one draft for one Idempotency-Key, and refuses the key for anything else", async () => {
      const body = p.bill();
      const send = (values: Row = {}, browser = p.admin) =>
        browser.post(BILLS, { ...body, ...values }).set(KEY, "create-1");
      const { id } = data(await send(), 201);
      expect(data(await send(), 201).id).toBe(id);
      expect(
        await p.sql("SELECT 1 FROM purchases WHERE supplier_invoice_number = $1", [body.supplierInvoiceNumber]),
      ).toHaveLength(1);
      const reused = [422, "IDEMPOTENCY_KEY_REUSED"] as const;
      await p.refused(() => send({ notes: "Other" }), ...reused);
      await p.refused(() => send({}, p.owner), ...reused);
      await p.refused(() => confirm(id).set(KEY, "create-1"), ...reused);
      // A key belongs to a business: the same one of another business is another key.
      const theirs = await p.outsider
        .post(BILLS, {
          ...body,
          supplierId: p.otherShop.supplierId,
          items: [p.line({ productId: p.otherShop.productId })],
        })
        .set(KEY, "create-1");
      expect(data(theirs, 201).id).not.toBe(id);
    });

    it.each(["", " ", "ü", "x".repeat(201), "a b"])("refuses the Idempotency-Key %j", async (key) => {
      // Node sends header text as Latin-1.
      const response = await p.admin.post(BILLS, p.bill()).set(KEY, key);
      expect(refusal(response)).toMatchObject({ status: 400, code: "INVALID_IDEMPOTENCY_KEY" });
    });

    it("refuses an invoice of the same supplier twice, ignoring case and spaces", async () => {
      const supplierInvoiceNumber = next("Inv");
      await p.confirmedBill({ supplierInvoiceNumber });
      const again = await p.draftBill({ supplierInvoiceNumber: `  ${supplierInvoiceNumber.toUpperCase()} ` });
      await p.refused(() => confirm(again.id), 409, "SUPPLIER_INVOICE_EXISTS", "supplierInvoiceNumber");
      const other = await p.supplier({ gstin: "24ABCDE1234F2Z4" });
      await p.confirmedBill({ supplierInvoiceNumber, supplierId: other });
    });

    it("accepts one of two bills with the same invoice confirmed at once", async () => {
      const product = await p.product();
      const values = { supplierInvoiceNumber: next("INV"), items: [p.line({ productId: product })] };
      const [a, b] = [await p.draftBill(values), await p.draftBill(values)];
      const results = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(a.id), () => confirm(b.id)]);
      expect(outcomes(results)).toEqual(["200", "409 SUPPLIER_INVOICE_EXISTS"]);
      expect(await p.stock(product)).toBe("10.000");
    });

    it("lets many bills with the same products in any order through", async () => {
      const products = [await p.product(), await p.product(), await p.product()];
      const orders = [products, products.toReversed(), [products[1]!, products[2]!, products[0]!]];
      const bills = [];
      for (const ids of [...orders, ...orders]) {
        const items = ids.map((id, i) => p.line({ productId: id, quantity: "3", unitPrice: `${50 + i}.33` }));
        bills.push(await p.draftBill({ items }));
      }
      const results = await Promise.all(bills.map(({ id }) => confirm(id)));
      expect(results.map((r) => r.status)).toEqual(bills.map(() => 200));
      for (const id of products) expect(await p.stock(id)).toBe("18.000");
      await p.reconcile();
    });

    it("calculates again, and refuses if the tax has changed since the draft was saved", async () => {
      const moving = await p.supplier({ gstin: "24ABCDE1234F3Z3" });
      const { id } = await p.draftBill({ supplierId: moving });
      await p.sql("UPDATE suppliers SET state_code = '27', gstin = '27ABCDE1234F3Z3' WHERE id = $1", [moving]);
      await p.refused(() => confirm(id), 409, "PURCHASE_BILL_OUTDATED");
      expect(data(await patch(id, {}), 200)).toMatchObject({ supplyType: "INTER_STATE", igstAmount: "40" });
      expect(data(await confirm(id), 200).status).toBe("CONFIRMED");
    });

    it("checks the supplier and the products again", async () => {
      const [supplier, product] = [await p.supplier({ gstin: "24ABCDE1234F4Z2" }), await p.product()];
      const { id } = await p.draftBill({ supplierId: supplier, items: [p.line({ productId: product })] });
      await p.sql("UPDATE suppliers SET status = 'INACTIVE' WHERE id = $1", [supplier]);
      await p.refused(() => confirm(id), 400, "SUPPLIER_NOT_AVAILABLE", "supplierId");
      await p.sql("UPDATE suppliers SET status = 'ACTIVE' WHERE id = $1", [supplier]);
      await p.sql("UPDATE products SET track_batches = true WHERE id = $1", [product]);
      await p.refused(() => confirm(id), 400, "BATCH_REQUIRED", "items.0.batchNumber");
      await p.sql("UPDATE products SET status = 'INACTIVE' WHERE id = $1", [product]);
      await p.refused(() => confirm(id), 400, "PRODUCT_NOT_AVAILABLE", "items.0.productId");
    });

    it("cannot be undone by changing or deleting the bill", async () => {
      const { id } = await p.confirmedBill();
      const expected = [409, "PURCHASE_BILL_NOT_DRAFT"] as const;
      await p.refused(() => patch(id, { notes: "Changed" }), ...expected);
      await p.refused(() => p.admin.delete(`${BILLS}/${id}`), ...expected);
    });

    it("works for a free bill, which has no ledger entry", async () => {
      const product = await p.product();
      const bill = await p.confirmedBill({ items: [p.line({ productId: product, unitPrice: "0" })] });
      expect(bill).toMatchObject({ grandTotal: "0", outstandingAmount: "0", paymentStatus: "PAID" });
      expect(await p.sql("SELECT 1 FROM supplier_ledger_entries WHERE purchase_id = $1", [bill.id])).toEqual([]);
      expect(await p.movements(product)).toMatchObject([{ unit_cost: "0.0000", average_cost: "0.0000" }]);
    });

    it("handles 200 lines", async () => {
      const ids = await p.sql(
        `INSERT INTO products (id, tenant_id, product_code, name, category_id, unit_id, gst_rate, purchase_price,
           selling_price, updated_at)
         SELECT gen_random_uuid(), $1, 'MANY-' || n, 'Many', $2, $3, 5, 1, 2, now() FROM generate_series(1, 200) n
         RETURNING id`,
        [p.shop.tenantId, p.shop.categoryId, p.shop.unitId],
      );
      const bill = await p.confirmedBill({ items: ids.map(({ id }) => p.line({ productId: id })) });
      expect(bill.items).toHaveLength(200);
      expect(bill.items.map(({ lineNumber }: Row) => lineNumber)).toEqual(ids.map((_, i) => i + 1));
      const [row] = await p.sql("SELECT sum(quantity) AS total FROM inventory WHERE product_id = ANY($1)", [
        ids.map(({ id }) => id),
      ]);
      expect(row).toEqual({ total: "2000.000" });
    });
  });

  describe("batches", () => {
    const batches = (id: string) =>
      p.sql(
        'SELECT id, batch_number, expiry_date::text, mrp FROM product_batches WHERE product_id = $1 ORDER BY batch_number COLLATE "C"',
        [id],
      );

    it("are created when goods arrive, and found again whatever the case", async () => {
      const tracked = await p.product({ track_batches: true });
      const line = (values: Row) => p.line({ productId: tracked, ...values });
      const first = await p.confirmedBill({
        items: [
          line({ batchNumber: "Lot-1", expiryDate: inDays(100), mrp: "120" }),
          line({ batchNumber: "LOT-2", quantity: "5" }),
        ],
      });
      const [one, two] = await batches(tracked);
      expect(one).toMatchObject({ batch_number: "LOT-2", expiry_date: null, mrp: null });
      expect(two).toMatchObject({ batch_number: "Lot-1", expiry_date: inDays(100), mrp: "120.0000" });
      expect(first.items.map(({ batchId }: Row) => batchId)).toEqual([two!.id, one!.id]);

      await p.confirmedBill({
        items: [
          line({ batchNumber: " lot-1 ", quantity: "1" }),
          line({ batchNumber: "lot-2", expiryDate: inDays(50) }),
        ],
      });
      expect(await batches(tracked)).toMatchObject([
        // What was missing is added.
        { id: one!.id, batch_number: "LOT-2", expiry_date: inDays(50) },
        { id: two!.id, expiry_date: inDays(100), mrp: "120.0000" },
      ]);
      expect(await p.stock(tracked, two!.id as string)).toBe("11.000");
      expect(await p.stock(tracked, one!.id as string)).toBe("15.000");
      expect((await p.audits(one!.id as string)).map(({ action, after }) => [action, after])).toEqual([
        ["batch.create", { productId: tracked, batchNumber: "LOT-2", expiryDate: null, mrp: null }],
        ["batch.update", { expiryDate: inDays(50) }],
      ]);
    });

    it("are refused with another expiry date or MRP than recorded, even within one bill", async () => {
      const tracked = await p.product({ track_batches: true });
      const line = (values: Row) => p.line({ productId: tracked, batchNumber: "B-1", ...values });
      await p.confirmedBill({ items: [line({ expiryDate: inDays(100), mrp: "120" })] });
      const { id } = await p.draftBill({ items: [p.line(), line({ expiryDate: inDays(101), mrp: "121" })] });
      await p.refused(() => confirm(id), 409, "BATCH_MISMATCH", "items.1.expiryDate", "items.1.mrp");
      const within = await p.draftBill({
        items: [
          line({ batchNumber: "B-2", expiryDate: inDays(100) }),
          line({ batchNumber: "b-2", expiryDate: inDays(99) }),
        ],
      });
      await p.refused(() => confirm(within.id), 409, "BATCH_MISMATCH", "items.1.expiryDate");
    });

    it("are created once by two bills confirmed at the same time", async () => {
      const tracked = await p.product({ track_batches: true });
      const items = [p.line({ productId: tracked, batchNumber: "NEW" })];
      const [a, b] = [await p.draftBill({ items }), await p.draftBill({ items })];
      const results = await overlapping(p.database.owner, p.shop.tenantId, [() => confirm(a.id), () => confirm(b.id)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const [batch, ...others] = await batches(tracked);
      expect(others).toEqual([]);
      expect(await p.stock(tracked, batch!.id as string)).toBe("20.000");
    });
  });

  describe("dates", () => {
    const items = () => [p.line()];

    it("of more than seven days ago are confirmed only by the owner", async () => {
      await p.confirmedBill({ purchaseDate: daysAgo(7), items: items() });
      const { id } = await p.draftBill({ purchaseDate: daysAgo(8), items: items() });
      await p.refused(() => confirm(id), 403, "BACKDATING_NOT_ALLOWED", "purchaseDate");
      expect(data(await confirm(id, p.owner), 200).purchaseDate).toBe(daysAgo(8));
    });

    it("decide the financial year, and a closed one accepts nothing", async () => {
      const lastYear = daysAgo(365);
      const { id } = await p.draftBill({ purchaseDate: lastYear, items: items() });
      await p.sql("UPDATE financial_years SET status = 'CLOSED' WHERE tenant_id = $1 AND end_date < $2", [
        ...[p.shop.tenantId, TODAY],
      ]);
      await p.refused(() => confirm(id, p.owner), 409, "FINANCIAL_YEAR_CLOSED", "purchaseDate");
      await p.sql("UPDATE financial_years SET status = 'OPEN' WHERE tenant_id = $1", [p.shop.tenantId]);
      const bill = data(await confirm(id, p.owner), 200);
      expect(bill.purchaseNumber).toMatch(/^PUR\/\d\d-\d\d\/00001$/);
      expect(bill.purchaseNumber).not.toContain(YEAR);
    });

    it("create the current financial year of a business without one, but no older one", async () => {
      const shop = await createShop(p.database.owner);
      await p.sql("DELETE FROM financial_years WHERE tenant_id = $1", [shop.tenantId]);
      const permissions = ["purchases:create", "purchases:confirm", "ownership:backdate"];
      const { browser } = await p.signIn(shop, "BUSINESS_OWNER", permissions);
      const draft = async (values: Row = {}) => {
        const line = { productId: shop.productId, quantity: "1", unitPrice: "1", gstRate: "0" };
        const body = p.bill({ supplierId: shop.supplierId, items: [line], ...values });
        return data(await browser.post(BILLS, body), 201).id as string;
      };
      const old = await draft({ purchaseDate: daysAgo(366) });
      await p.refused(() => confirm(old, browser), 409, "FINANCIAL_YEAR_NOT_FOUND", "purchaseDate");
      const ids = [await draft(), await draft()];
      const results = await overlapping(
        p.database.owner,
        shop.tenantId,
        ids.map((id) => () => confirm(id, browser)),
      );
      expect(results.map((r) => data(r, 200).purchaseNumber).sort()).toEqual([
        `PUR/${YEAR}/00001`,
        `PUR/${YEAR}/00002`,
      ]);
      const years = await p.sql("SELECT start_date::text, status FROM financial_years WHERE tenant_id = $1", [
        shop.tenantId,
      ]);
      expect(years).toEqual([{ start_date: expect.stringMatching(/-04-01$/), status: "OPEN" }]);
    });
  });

  describe("against changes of the catalog", () => {
    it("locks the unit and batch tracking of a product from the moment its stock moves", async () => {
      const product = await p.product();
      const { id } = await p.draftBill({ items: [p.line({ productId: product })] });
      // Stops the confirmation after it has posted the stock, but before it is saved.
      const [confirmed, changed] = await heldUp(
        p.database.owner,
        ["LOCK TABLE document_sequences IN EXCLUSIVE MODE"],
        [() => confirm(id), () => p.admin.patch(`/api/v1/products/${product}`, { trackBatches: true })],
      );
      expect(confirmed!.status).toBe(200);
      expect(changed!.status).toBe(409);
      expect((await p.sql("SELECT track_batches FROM products WHERE id = $1", [product]))[0]).toEqual({
        track_batches: false,
      });
    });

    it("sees a change that was made just before", async () => {
      const product = await p.product();
      const { id } = await p.draftBill({ items: [p.line({ productId: product })] });
      const [changed, confirmed] = await heldUp(
        p.database.owner,
        ["LOCK TABLE audit_logs IN EXCLUSIVE MODE"],
        [() => p.admin.patch(`/api/v1/products/${product}`, { trackBatches: true }), () => confirm(id)],
      );
      expect(changed!.status).toBe(200);
      expect(refusal(confirmed!)).toMatchObject({ status: 400, code: "BATCH_REQUIRED" });
      expect(await p.stock(product)).toBeNull();
    });
  });

  describe("reading", () => {
    it("lists the bills of the business, with filters and pages", async () => {
      const [supplier, product] = [
        await p.supplier({ name: "Zenith 100% Care", gstin: "24ABCDE1234F5Z1" }),
        await p.product(),
      ];
      const base = { supplierId: supplier, items: [p.line({ productId: product })] };
      const draft = await p.draftBill({ ...base, purchaseDate: daysAgo(5), supplierInvoiceNumber: "ZN_1" });
      const confirmed = await p.confirmedBill({ ...base, purchaseDate: daysAgo(1), supplierInvoiceNumber: "ZNA1" });
      const list = async (query: string) => {
        const response = await p.admin.get(`${BILLS}?${query}`);
        const rows = data(response, 200) as { id: string }[];
        return { ids: rows.map(({ id }) => id), rows, meta: response.body.meta };
      };
      const mine = `supplierId=${supplier}`;
      const both = await list(mine);
      expect(both.ids).toEqual([confirmed.id, draft.id]);
      expect(both.meta).toEqual({ page: 1, pageSize: 50, total: 2 });
      expect(both.rows[0]).not.toHaveProperty("items");
      expect(both.rows[0]).toMatchObject({ grandTotal: "840", purchaseNumber: confirmed.purchaseNumber });

      expect((await list(`${mine}&sortBy=purchaseDate&sortOrder=asc`)).ids).toEqual([draft.id, confirmed.id]);
      const second = await list(`${mine}&page=2&pageSize=1`);
      expect(second).toMatchObject({ ids: [draft.id], meta: { page: 2, pageSize: 1, total: 2 } });
      expect((await list(`${mine}&status=DRAFT`)).ids).toEqual([draft.id]);
      expect((await list(`${mine}&status=CONFIRMED&paymentStatus=UNPAID`)).ids).toEqual([confirmed.id]);
      expect((await list(`${mine}&status=CONFIRMED&paymentStatus=PAID`)).ids).toEqual([]);
      expect((await list(`${mine}&dateFrom=${daysAgo(5)}&dateTo=${daysAgo(2)}`)).ids).toEqual([draft.id]);
      expect((await list(`productId=${product}`)).meta.total).toBe(2);
      expect((await list("search=zn_1")).ids).toEqual([draft.id]);
      expect((await list(`search=${encodeURIComponent("100% care")}`)).meta.total).toBe(2);
      expect((await list(`search=${encodeURIComponent(confirmed.purchaseNumber)}`)).ids).toEqual([confirmed.id]);
    });

    it.each(["status=OPEN", "supplierId=1", "dateFrom=2026-02-30", "sortBy=grandTotal", "pageSize=0", "tenantId=1"])(
      "refuses the filter %s",
      async (query) => {
        expect((await p.admin.get(`${BILLS}?${query}`)).status).toBe(400);
      },
    );

    it("answers 404 for an unknown bill and 400 for something that is no ID", async () => {
      const missing = [404, "PURCHASE_BILL_NOT_FOUND"] as const;
      const id = randomUUID();
      await p.refused(() => p.admin.get(`${BILLS}/${id}`), ...missing);
      await p.refused(() => patch(id, { notes: "x" }), ...missing);
      await p.refused(() => confirm(id), ...missing);
      await p.refused(() => p.admin.delete(`${BILLS}/${id}`), ...missing);
      expect((await p.admin.get(`${BILLS}/1`)).status).toBe(400);
    });
  });

  describe("access", () => {
    it("ends at the business", async () => {
      const { id } = await p.draftBill();
      const missing = [404, "PURCHASE_BILL_NOT_FOUND"] as const;
      await p.refused(() => p.outsider.get(`${BILLS}/${id}`), ...missing);
      await p.refused(() => patch(id, { notes: "Mine now" }, p.outsider), ...missing);
      await p.refused(() => confirm(id, p.outsider), ...missing);
      await p.refused(() => p.outsider.delete(`${BILLS}/${id}`), ...missing);
      const seen = data(await p.outsider.get(`${BILLS}?pageSize=100`), 200) as { id: string }[];
      expect(seen.map((bill) => bill.id)).not.toContain(id);
      const searched = await p.outsider.get(`${BILLS}?supplierId=${supplierId}`);
      expect(searched.body.meta.total).toBe(0);
    });

    it("needs one permission for each action, and no other one will do", async () => {
      const { id } = await p.draftBill();
      const actions: [string, (browser: typeof p.admin) => PromiseLike<{ status: number }>, number][] = [
        ["purchases:view", (browser) => browser.get(BILLS), 200],
        ["purchases:view", (browser) => browser.get(`${BILLS}/${id}`), 200],
        ["purchases:create", (browser) => create({}, browser), 201],
        ["purchases:update", (browser) => patch(id, { notes: "x" }, browser), 200],
        ["purchases:confirm", (browser) => confirm(id, browser), 200],
        ["purchases:delete-draft", (browser) => browser.delete(`${BILLS}/${id}`), 409],
      ];
      const all = [...new Set(actions.map(([permission]) => permission))];
      for (const [permission, send, expected] of actions) {
        const others = await p.userWith(...all.filter((code) => code !== permission), "inventory:adjust");
        expect([permission, (await send(others)).status]).toEqual([permission, 403]);
        expect([permission, (await send(await p.userWith(permission))).status]).toEqual([permission, expected]);
      }
      expect((await p.staff.get(BILLS)).status).toBe(200);
      for (const response of [await create({}, p.staff), await confirm(id, p.staff), await patch(id, {}, p.staff)]) {
        expect(refusal(response)).toMatchObject({ status: 403 });
      }
      p.staff.accessToken = `${p.staff.accessToken}x`;
      expect((await p.staff.get(BILLS)).status).toBe(401);
      await p.staff.refresh();
    });

    it("shows no cost to users without the permission, in any answer", async () => {
      const keeper = await p.userWith(
        ...["purchases:view", "purchases:create", "purchases:update", "purchases:confirm", "purchases:delete-draft"],
      );
      const body = { items: [p.line({ unitPrice: COST, quantity: "3" })] };
      const responses = [await create(body, keeper)];
      const { id, supplierInvoiceNumber } = data(responses[0]!, 201);
      responses.push(await patch(id, { notes: "Checked" }, keeper));
      responses.push(await confirm(id, keeper), await keeper.get(`${BILLS}/${id}`));
      responses.push(await keeper.get(`${BILLS}?search=${supplierInvoiceNumber}`));
      // Refusals with the same amounts.
      responses.push(await create({ items: [p.line({ unitPrice: COST, discountAmount: "9999" })] }, keeper));
      responses.push(await patch(id, { notes: "Late" }, keeper));
      for (const response of responses) {
        expect(JSON.stringify(response.body)).not.toMatch(
          /71\.04|213\.13|223\.7|[Aa]mount":|"(unitPrice|subtotal|totalTax|grandTotal|lineTotal|roundOff)"/,
        );
      }
      const bill = data(responses[3]!, 200);
      expect(bill).toMatchObject({ status: "CONFIRMED", items: [{ quantity: "3", gstRate: "5" }] });
      expect(data(await p.admin.get(`${BILLS}/${id}`), 200)).toMatchObject({ items: [{ unitPrice: COST }] });
      // What was saved is not what could be seen.
      expect(data(responses[4]!, 200)).toHaveLength(1);
      expect(p.logs.lines.join("\n")).not.toContain(COST);
    });
  });

  it("leaves balances and costs that a replay of the ledger confirms", () => p.reconcile());
});
