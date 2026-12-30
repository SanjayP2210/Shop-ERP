import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { Row } from "../support/database.ts";
import { INVENTORY, Purchasing, data, daysAgo, inDays, refusal } from "../support/purchasing.ts";

/**
 * One stock for all tests here, which only read it:
 *
 * - Gloves: 7 of at least 20. Bought for 71.0423 and 90.
 * - Syringe, with batches: 5 expired yesterday, 4 expire today, 3 in 30 days, 2 in 31 days, 6 never.
 *   15 are available, exactly the minimum.
 * - Mask: 50, no minimum. Tape: none, at least 5. Gown: none, and never had any.
 * - Old: none, at least 5, but inactive.
 */
describe("inventory", () => {
  let p: Purchasing;
  let ids: Record<"gloves" | "syringe" | "mask" | "tape" | "gown" | "old", string>;
  let bills: { id: string; purchaseNumber: string; items: { id: string }[] }[];

  beforeAll(async () => {
    p = await Purchasing.start();
    const product = (name: string, values: Row = {}) =>
      p.product({ name, product_code: name.toUpperCase(), ...values });
    // The one of createShop would be in every list.
    await p.sql("DELETE FROM products WHERE tenant_id = $1", [p.shop.tenantId]);
    ids = {
      gloves: await product("Gloves", { minimum_stock_level: "20", barcode: "8901234567890" }),
      syringe: await product("Syringe", { minimum_stock_level: "15", track_batches: true }),
      mask: await product("Mask"),
      tape: await product("Tape", { minimum_stock_level: "5" }),
      gown: await product("Gown", { track_batches: true }),
      old: await product("Old", { minimum_stock_level: "5", status: "INACTIVE" }),
    };
    const batch = (batchNumber: string, quantity: string, expiryDate?: string) =>
      p.line({ productId: ids.syringe, batchNumber, quantity, expiryDate, unitPrice: "10", mrp: "15" });
    const lines = [
      [
        p.line({ productId: ids.gloves, quantity: "6", unitPrice: "71.0423" }),
        p.line({ productId: ids.mask, quantity: "50", unitPrice: "3" }),
      ],
      [p.line({ productId: ids.gloves, quantity: "3", unitPrice: "90" })],
      [
        batch("EXPIRED", "5", daysAgo(1)),
        batch("TODAY", "4", inDays(0)),
        batch("IN-30", "3", inDays(30)),
        batch("IN-31", "2", inDays(31)),
        batch("NEVER", "6"),
        batch("GONE", "1", inDays(5)),
      ],
    ];
    bills = [];
    for (const items of lines) bills.push(await p.confirmedBill({ items, purchaseDate: daysAgo(2) }));
    await p.confirmedReturn(bills[0]!, "2", { returnDate: daysAgo(1) });
    const gone = await p.sql("SELECT id FROM product_batches WHERE batch_number = 'GONE'");
    await p.confirmedAdjustment({ productId: ids.syringe, batchId: gone[0]!.id, quantity: "-1", reason: "LOST" });
    // A draft counts nowhere.
    await p.draftBill({ items: [p.line({ productId: ids.tape, quantity: "100" })] });
  });
  afterAll(() => p?.stop());

  const get = async (path: string, browser = p.admin) => {
    const response = await browser.get(`${INVENTORY}/${path}`);
    return { rows: data(response, 200), meta: response.body.meta };
  };
  const names = async (path: string) => (await get(path)).rows.map((row: Row) => row.name ?? row.batchNumber);

  describe("stock status", () => {
    it("shows what can be sold, what has expired and the batches", async () => {
      const { rows, meta } = await get("stock-status?withinDays=30");
      expect(meta).toEqual({ page: 1, pageSize: 50, total: 6 });
      expect(rows.map((row: Row) => [row.name, row.quantity, row.availableQuantity, row.availability])).toEqual([
        ["Gloves", "7", "7", "LOW_STOCK"],
        ["Gown", "0", "0", "OUT_OF_STOCK"],
        ["Mask", "50", "50", "IN_STOCK"],
        ["Old", "0", "0", "OUT_OF_STOCK"],
        ["Syringe", "20", "15", "LOW_STOCK"],
        ["Tape", "0", "0", "OUT_OF_STOCK"],
      ]);
      expect(rows[0]).toEqual({
        productId: ids.gloves,
        productCode: "GLOVES",
        name: "Gloves",
        unit: "pc",
        status: "ACTIVE",
        trackBatches: false,
        quantity: "7",
        expiredQuantity: "0",
        availableQuantity: "7",
        nearExpiryQuantity: "0",
        minimumStockLevel: "20",
        availability: "LOW_STOCK",
        batches: [],
      });
      // Today is the last day on which goods can be used.
      expect(rows[4]).toMatchObject({ expiredQuantity: "5", nearExpiryQuantity: "7" });
      expect(rows[4].batches.map((batch: Row) => [batch.batchNumber, batch.quantity, batch.expiryDate])).toEqual([
        ["EXPIRED", "5", daysAgo(1)],
        ["TODAY", "4", inDays(0)],
        ["IN-30", "3", inDays(30)],
        ["IN-31", "2", inDays(31)],
        ["NEVER", "6", null],
      ]);
    });

    it("says nothing of near expiry unless the request defines it", async () => {
      const { rows } = await get("stock-status?search=syringe");
      expect(rows).toMatchObject([{ nearExpiryQuantity: null, expiredQuantity: "5" }]);
    });

    it("can be filtered, sorted and paged", async () => {
      expect(await names("stock-status?availability=OUT_OF_STOCK")).toEqual(["Gown", "Old", "Tape"]);
      expect(await names("stock-status?availability=OUT_OF_STOCK&status=ACTIVE")).toEqual(["Gown", "Tape"]);
      expect(await names("stock-status?availability=LOW_STOCK&sortOrder=desc")).toEqual(["Syringe", "Gloves"]);
      expect(await names("stock-status?search=GLO")).toEqual(["Gloves"]);
      expect(await names("stock-status?search=890123")).toEqual(["Gloves"]);
      expect(await names(`stock-status?search=${encodeURIComponent("%")}`)).toEqual([]);
      expect(await names(`stock-status?categoryId=${randomUUID()}`)).toEqual([]);
      expect(await names(`stock-status?categoryId=${p.shop.categoryId}&pageSize=2&page=2&sortBy=productCode`)).toEqual([
        ...["Mask", "Old"],
      ]);
    });

    it.each([
      "availability=SOME",
      "status=GONE",
      "withinDays=-1",
      "withinDays=1.5",
      "sortBy=quantity",
      "sortOrder=;",
      "page=0",
    ])("refuses %s", async (query) => {
      expect((await p.admin.get(`${INVENTORY}/stock-status?${query}`)).status).toBe(400);
    });
  });

  it("lists active products at or below their minimum as low, without expired stock", async () => {
    const { rows, meta } = await get("low-stock");
    expect(rows.map((row: Row) => [row.name, row.availableQuantity, row.minimumStockLevel])).toEqual([
      ["Gloves", "7", "20"],
      ["Syringe", "15", "15"],
      ["Tape", "0", "5"],
    ]);
    expect(meta.total).toBe(3);
    expect(await names("low-stock?search=tape")).toEqual(["Tape"]);
  });

  it("shows what is missing to the minimum in the reorder list", async () => {
    const { rows, meta } = await get("reorder");
    expect(rows).toEqual([
      {
        productId: ids.gloves,
        productCode: "GLOVES",
        name: "Gloves",
        unit: "pc",
        availableQuantity: "7",
        minimumStockLevel: "20",
        shortageQuantity: "13",
      },
      expect.objectContaining({ name: "Syringe", shortageQuantity: "0" }),
      expect.objectContaining({ name: "Tape", shortageQuantity: "5" }),
    ]);
    expect(meta).toEqual({ page: 1, pageSize: 50, total: 3 });
    expect(await names(`reorder?categoryId=${p.shop.categoryId}&pageSize=1&page=3`)).toEqual(["Tape"]);
  });

  it("values stock at the moving average cost", async () => {
    const { rows, meta } = await get("valuation");
    // 6 x 71.0423 is 426.25 on the bill, so one costs 71.0417. (6 x 71.0417 + 3 x 90) / 9 = 77.3611. The 2 that
    // were returned leave at this average and do not change it.
    expect(rows).toEqual([
      {
        productId: ids.gloves,
        productCode: "GLOVES",
        name: "Gloves",
        unit: "pc",
        quantity: "7",
        averageCost: "77.3611",
        stockValue: "541.53",
      },
      expect.objectContaining({ name: "Mask", averageCost: "3", stockValue: "150" }),
      // Expired stock keeps its value until it is written off.
      expect.objectContaining({ name: "Syringe", quantity: "20", averageCost: "10", stockValue: "200" }),
    ]);
    expect(meta).toEqual({ page: 1, pageSize: 50, total: 3, totalValue: "891.53" });
    // The total is that of everything found, not of the page.
    expect((await get("valuation?pageSize=1")).meta.totalValue).toBe("891.53");
    expect((await get("valuation?search=mask")).meta.totalValue).toBe("150");
    expect((await get("valuation?search=nothing")).meta).toMatchObject({ total: 0, totalValue: "0" });
  });

  describe("batches and expiry", () => {
    it("lists what has expired, and what will within the given days", async () => {
      expect(await names("expiry")).toEqual(["EXPIRED"]);
      const { rows, meta } = await get("expiry?withinDays=30");
      expect(rows.map((row: Row) => [row.batchNumber, row.status, row.daysToExpiry])).toEqual([
        ["EXPIRED", "EXPIRED", -1],
        ["TODAY", "NEAR_EXPIRY", 0],
        ["IN-30", "NEAR_EXPIRY", 30],
      ]);
      expect(meta.total).toBe(3);
      expect(rows[0]).toEqual({
        id: expect.any(String),
        batchNumber: "EXPIRED",
        expiryDate: daysAgo(1),
        mrp: "15",
        quantity: "5",
        status: "EXPIRED",
        daysToExpiry: -1,
        product: { id: ids.syringe, productCode: "SYRINGE", name: "Syringe", unit: "pc" },
      });
      expect(await names(`expiry?withinDays=30&productId=${ids.gown}`)).toEqual([]);
      expect((await p.admin.get(`${INVENTORY}/expiry?withinDays=x`)).status).toBe(400);
    });

    it("filters batches by product, number, stock and status", async () => {
      const mine = `batches?productId=${ids.syringe}`;
      expect(await names(mine)).toEqual(["EXPIRED", "TODAY", "GONE", "IN-30", "IN-31", "NEVER"]);
      expect(await names(`${mine}&inStock=true`)).not.toContain("GONE");
      expect(await names(`${mine}&inStock=false`)).toEqual(["GONE"]);
      expect(await names(`${mine}&status=DEPLETED`)).toEqual(["GONE"]);
      expect(await names(`${mine}&status=EXPIRED`)).toEqual(["EXPIRED"]);
      expect(await names(`${mine}&status=NEAR_EXPIRY&withinDays=30`)).toEqual(["TODAY", "IN-30"]);
      expect(await names(`${mine}&status=AVAILABLE&withinDays=30`)).toEqual(["IN-31", "NEVER"]);
      expect(await names(`${mine}&search=in-3`)).toEqual(["IN-30", "IN-31"]);
      expect(await names(`${mine}&pageSize=2&page=2`)).toEqual(["GONE", "IN-30"]);
      expect(refusal(await p.admin.get(`${INVENTORY}/${mine}&status=NEAR_EXPIRY`))).toEqual({
        status: 400,
        code: "WITHIN_DAYS_REQUIRED",
        fields: ["withinDays"],
      });
    });

    it("creates a batch without stock, which is then found by its ID", async () => {
      const request = { productId: ids.gown, batchNumber: " G-1 ", expiryDate: inDays(400), mrp: "99.5" };
      const response = await p.admin.post(`${INVENTORY}/batches`, request);
      expect(response.body.message).toBe("Batch created");
      const batch = data(response, 201);
      expect(batch).toMatchObject({
        batchNumber: "G-1",
        quantity: "0",
        status: "DEPLETED",
        mrp: "99.5",
        daysToExpiry: 400,
      });
      expect((await get(`batches/${batch.id}`)).rows).toEqual(batch);
      expect(await p.audits(batch.id)).toMatchObject([{ action: "batch.create", user_id: p.adminAccount.id }]);
      const cases: [Row, number, string, string][] = [
        [{ ...request, batchNumber: "g-1" }, 409, "BATCH_EXISTS", "batchNumber"],
        [{ ...request, productId: ids.gloves }, 400, "BATCH_NOT_TRACKED", "batchNumber"],
        [{ ...request, productId: p.otherShop.productId }, 400, "PRODUCT_NOT_AVAILABLE", "productId"],
        [{ ...request, batchNumber: "" }, 400, "VALIDATION_FAILED", "batchNumber"],
        [{ ...request, quantity: "5" }, 400, "VALIDATION_FAILED", "quantity"],
      ];
      const before = await p.state();
      for (const [body, status, code, field] of cases) {
        expect(refusal(await p.admin.post(`${INVENTORY}/batches`, body))).toEqual({ status, code, fields: [field] });
      }
      expect(await p.state()).toEqual(before);
    });
  });

  describe("movements", () => {
    it("are the history of a product, each with its document", async () => {
      const { rows, meta } = await get(`products/${ids.gloves}/movements`);
      expect(meta).toEqual({ page: 1, pageSize: 50, total: 3 });
      expect(rows.map((row: Row) => [row.movementType, row.quantity, row.newQuantity, row.averageCost])).toEqual([
        ["PURCHASE_RETURN", "-2", "7", "77.3611"],
        ["PURCHASE", "3", "9", "77.3611"],
        ["PURCHASE", "6", "6", "71.0417"],
      ]);
      expect(rows[2]).toEqual({
        id: expect.any(String),
        movementType: "PURCHASE",
        movementDate: daysAgo(2),
        quantity: "6",
        previousQuantity: "0",
        newQuantity: "6",
        batch: null,
        source: {
          type: "purchase",
          id: bills[0]!.id,
          number: bills[0]!.purchaseNumber,
          itemId: bills[0]!.items[0]!.id,
        },
        party: { kind: "supplier", name: "Test Supplier" },
        reason: null,
        unitCost: "71.0417",
        averageCost: "71.0417",
        createdAt: expect.any(String),
        createdById: p.adminAccount.id,
      });
      expect(rows[0].source).toMatchObject({ type: "purchase_return", number: expect.stringContaining("PRT/") });
    });

    it("can be filtered by batch, type and date", async () => {
      const path = `products/${ids.syringe}/movements`;
      const gone = (await get(`batches?search=GONE`)).rows[0].id as string;
      const { rows } = await get(`${path}?batchId=${gone}`);
      expect(rows.map((row: Row) => [row.quantity, row.reason])).toEqual([
        ["-1", "LOST"],
        ["1", null],
      ]);
      expect((await get(`${path}?movementType=ADJUSTMENT`)).meta.total).toBe(1);
      expect((await get(`${path}?dateTo=${daysAgo(1)}`)).meta.total).toBe(6);
      expect((await get(`${path}?dateFrom=${daysAgo(1)}`)).meta.total).toBe(1);
      expect((await get(`${path}?pageSize=5&page=2`)).rows).toHaveLength(2);
    });

    it("cannot be changed or added through the API", async () => {
      const path = `${INVENTORY}/products/${ids.gloves}/movements`;
      for (const response of [await p.owner.post(path), await p.owner.patch(path), await p.owner.delete(path)]) {
        expect(response.status).toBe(404);
      }
    });
  });

  describe("access", () => {
    const paths = () => [
      ...["stock-status", "low-stock", "reorder", "expiry?withinDays=30", "batches"],
      `products/${ids.gloves}/movements`,
    ];

    it("ends at the business", async () => {
      for (const path of paths().slice(1, 5)) expect((await get(path, p.outsider)).meta.total).toBe(0);
      expect((await get("stock-status", p.outsider)).rows).toMatchObject([{ productId: p.otherShop.productId }]);
      expect((await get("valuation", p.outsider)).meta).toMatchObject({ total: 0, totalValue: "0" });
      const [{ id }] = (await get("batches?search=NEVER")).rows;
      const theirs = [`products/${ids.gloves}/movements`, `batches/${id}`];
      const missing = [`products/${randomUUID()}/movements`, `batches/${randomUUID()}`];
      for (const [i, path] of theirs.entries()) {
        const response = await p.outsider.get(`${INVENTORY}/${path}`);
        expect(response.status).toBe(404);
        expect(refusal(response)).toEqual(refusal(await p.outsider.get(`${INVENTORY}/${missing[i]}`)));
      }
      const filtered = `batches?productId=${ids.syringe}`;
      expect((await get(filtered, p.outsider)).meta.total).toBe(0);
    });

    it("needs inventory:view to read, inventory:adjust to create a batch, and both for costs", async () => {
      const [viewer, others] = [
        await p.userWith("inventory:view"),
        await p.userWith("inventory:view-cost", "products:view"),
      ];
      const batch = { productId: ids.gown, batchNumber: "G-2" };
      for (const path of paths()) {
        expect((await viewer.get(`${INVENTORY}/${path}`)).status).toBe(200);
        expect((await others.get(`${INVENTORY}/${path}`)).status).toBe(403);
      }
      for (const browser of [viewer, others, p.staff]) {
        expect((await browser.get(`${INVENTORY}/valuation`)).status).toBe(403);
        expect((await browser.post(`${INVENTORY}/batches`, batch)).status).toBe(403);
      }
      const both = await p.userWith("inventory:view", "inventory:view-cost");
      expect((await both.get(`${INVENTORY}/valuation`)).status).toBe(200);
    });

    it("shows quantities, but no cost, to staff", async () => {
      for (const path of paths()) {
        const { body } = await p.staff.get(`${INVENTORY}/${path}`);
        expect(body.data.length).toBeGreaterThan(0);
        expect(JSON.stringify(body)).not.toMatch(/71\.04|77\.36|541\.53|[Cc]ost"|[Vv]alue"|[Pp]rice"/);
      }
    });
  });

  it("has balances and costs that a replay of the ledger confirms", () => p.reconcile());
});
