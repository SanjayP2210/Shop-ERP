import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Response } from "supertest";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { type Row, Session, assertRejected, databaseUrl } from "../support/database.ts";
import { type Shop, createShop, insertProduct, next, openStock } from "../support/fixtures.ts";
import { overlapping, waitForLocks } from "../support/overlap.ts";
import { runSeed } from "../support/seed.ts";

const PRODUCTS = "/api/v1/products";
const CATEGORIES = "/api/v1/product-categories";

/** The purchase price of every product created here. Unusual, so that a leak is found anywhere in a response. */
const COST = "71.0423";

/** An answer without what differs between any two requests. */
const answer = ({ status, body }: Response) => ({ status, ...body, requestId: "", timestamp: "", path: "" });

describe("products", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let a: Shop;
  let b: Shop;
  let adminAccount: Account;
  let admin: Browser;
  let staff: Browser;
  let outsider: Browser;
  const sql = async (text: string, values: unknown[] = []) => (await database.owner.pool.query(text, values)).rows;

  const signIn = async (shop: Shop, role: string, permissions: string[] = []) => {
    const account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, shop.tenantId, role, permissions);
    const browser = new Browser(app);
    expect((await browser.login(account.email)).status).toBe(200);
    return { account, browser };
  };
  /** A user of business A whose role has exactly these permissions. */
  const userWith = async (...permissions: string[]) => (await signIn(a, next("CUSTOM"), permissions)).browser;

  const body = (values: Row = {}): Row => ({
    productCode: next("CODE"),
    name: "Examination Gloves",
    categoryId: a.categoryId,
    unitId: a.unitId,
    gstRate: "12",
    purchasePrice: COST,
    sellingPrice: "100",
    ...values,
  });
  const create = async (values: Row = {}, browser = admin) => {
    const response = await browser.post(PRODUCTS, body(values));
    expect([response.status, response.body.code]).toEqual([201, undefined]);
    return response.body.data;
  };
  const patch = (id: string, change: Row, browser = admin) => browser.patch(`${PRODUCTS}/${id}`, change);
  const insert = async (table: string, values: Row = {}, shop = a): Promise<string> =>
    database.owner.run(shop.tenantId, (s) =>
      s.insert(table, {
        tenant_id: shop.tenantId,
        name: next("Name"),
        ...(table === "units" && { symbol: next("u") }),
        updated_at: new Date(),
        ...values,
      }),
    );
  const row = async (id: string) => (await sql("SELECT * FROM products WHERE id = $1", [id]))[0];
  const audits = (entityId: string) =>
    sql("SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY created_at, action", [entityId]);
  /** What a refused request must not change. */
  const state = async () => [
    await sql("SELECT * FROM products ORDER BY id"),
    (await sql("SELECT count(*)::int AS count FROM audit_logs"))[0].count,
  ];

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
    a = await createShop(database.owner);
    b = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
    ({ account: adminAccount, browser: admin } = await signIn(a, "BUSINESS_ADMIN"));
    ({ browser: staff } = await signIn(a, "STAFF"));
    ({ browser: outsider } = await signIn(b, "BUSINESS_OWNER"));
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  describe("creating", () => {
    it("saves every field exactly and audits it", async () => {
      const brandId = await insert("brands");
      const response = await admin.post(PRODUCTS, {
        productCode: "  GLV-100 ",
        barcode: "8901234567890",
        name: "  Examination Gloves  ",
        description: "Latex, powder free.\nBox of 100.",
        categoryId: a.categoryId,
        brandId,
        unitId: a.unitId,
        hsnCode: "40151900",
        gstRate: "12.5000",
        purchasePrice: COST,
        sellingPrice: "99999999999999.9999",
        mrp: "99999999999999.9999",
        minimumStockLevel: "2.500",
        trackBatches: true,
      });
      expect(response.status).toBe(201);
      expect(response.body.message).toBe("Product created");
      const { data } = response.body;
      expect(data).toEqual({
        id: expect.any(String),
        productCode: "GLV-100",
        barcode: "8901234567890",
        name: "Examination Gloves",
        description: "Latex, powder free.\nBox of 100.",
        category: { id: a.categoryId, name: "Consumables", status: "ACTIVE" },
        brand: { id: brandId, name: expect.any(String), status: "ACTIVE" },
        unit: { id: a.unitId, name: "Piece", symbol: "pc", decimalPlaces: 0, status: "ACTIVE" },
        hsnCode: "40151900",
        gstRate: "12.5",
        gstTreatment: "TAXABLE",
        purchasePrice: COST,
        sellingPrice: "99999999999999.9999",
        mrp: "99999999999999.9999",
        minimumStockLevel: "2.5",
        trackBatches: true,
        status: "ACTIVE",
        createdAt: expect.any(String),
        createdById: adminAccount.id,
        updatedAt: expect.any(String),
        updatedById: adminAccount.id,
      });
      expect((await admin.get(`${PRODUCTS}/${data.id}`)).body.data).toEqual(data);
      expect(await row(data.id)).toMatchObject({
        tenant_id: a.tenantId,
        purchase_price: COST,
        selling_price: "99999999999999.9999",
        gst_rate: "12.5000",
        minimum_stock_level: "2.500",
      });
      expect(await audits(data.id)).toMatchObject([
        {
          tenant_id: a.tenantId,
          user_id: adminAccount.id,
          request_id: response.headers["x-request-id"],
          action: "product.create",
          entity_type: "product",
          before: null,
          after: {
            productCode: "GLV-100",
            barcode: "8901234567890",
            name: "Examination Gloves",
            description: "Latex, powder free.\nBox of 100.",
            categoryId: a.categoryId,
            brandId,
            unitId: a.unitId,
            hsnCode: "40151900",
            gstRate: "12.5",
            gstTreatment: "TAXABLE",
            purchasePrice: COST,
            sellingPrice: "99999999999999.9999",
            mrp: "99999999999999.9999",
            minimumStockLevel: "2.5",
            trackBatches: true,
            status: "ACTIVE",
          },
        },
      ]);
    });

    it("needs only the mandatory fields, and accepts zero", async () => {
      const product = await create({ gstRate: "0", purchasePrice: "0", sellingPrice: "0.0000", mrp: "0" });
      expect(product).toMatchObject({
        barcode: null,
        description: null,
        brand: null,
        hsnCode: null,
        minimumStockLevel: null,
        trackBatches: false,
        gstRate: "0",
        purchasePrice: "0",
        sellingPrice: "0",
        mrp: "0",
      });
      expect((await create({ gstRate: "100", brandId: null, mrp: null })).gstRate).toBe("100");
    });

    it("says why there is no GST, which the rate alone does not", async () => {
      expect((await create({ gstRate: "12" })).gstTreatment).toBe("TAXABLE");
      expect((await create({ gstRate: "0" })).gstTreatment).toBeNull();
      const { id } = await create({ gstRate: "0", gstTreatment: "NIL_RATED" });
      const change = async (values: Row) => {
        const { status, body: answer } = await admin.patch(`${PRODUCTS}/${id}`, values);
        return status === 200 ? answer.data.gstTreatment : answer.code;
      };
      expect(await change({ name: "Renamed" })).toBe("NIL_RATED");
      expect(await change({ gstTreatment: "EXEMPT" })).toBe("EXEMPT");
      expect(await change({ gstTreatment: "TAXABLE" })).toBe("GST_TREATMENT_MISMATCH");
      expect(await change({ gstTreatment: "ZERO_RATED" })).toBe("VALIDATION_FAILED");
      expect(await change({ gstRate: "5", gstTreatment: "EXEMPT" })).toBe("GST_TREATMENT_MISMATCH");
      expect(await change({ gstRate: "5" })).toBe("TAXABLE");
      // The earlier reason may not hold any more.
      expect(await change({ gstRate: "0" })).toBeNull();
      const mismatch = await admin.post(PRODUCTS, body({ gstRate: "5", gstTreatment: "NON_GST" }));
      expect(mismatch.body).toMatchObject({ code: "GST_TREATMENT_MISMATCH", errors: [{ field: "gstTreatment" }] });
    });

    it.each<[string, Row, string]>([
      ["no code", { productCode: undefined }, "productCode"],
      ["a blank code", { productCode: "  " }, "productCode"],
      ["a code of 51 characters", { productCode: "x".repeat(51) }, "productCode"],
      ["a code of two lines", { productCode: "A\nB" }, "productCode"],
      ["a code with NUL", { productCode: "A\u0000" }, "productCode"],
      ["no name", { name: null }, "name"],
      ["a name of 201 characters", { name: "x".repeat(201) }, "name"],
      ["no category", { categoryId: undefined }, "categoryId"],
      ["a category name instead of its ID", { categoryId: "Consumables" }, "categoryId"],
      ["no unit", { unitId: null }, "unitId"],
      ["no GST rate", { gstRate: undefined }, "gstRate"],
      ["a GST rate above 100", { gstRate: "100.0001" }, "gstRate"],
      ["a negative GST rate", { gstRate: "-5" }, "gstRate"],
      ["a GST rate with five decimals", { gstRate: "5.12345" }, "gstRate"],
      ["no purchase price", { purchasePrice: undefined }, "purchasePrice"],
      ["a negative purchase price", { purchasePrice: "-0.0001" }, "purchasePrice"],
      ["a negative selling price", { sellingPrice: "-1" }, "sellingPrice"],
      ["a negative MRP", { mrp: "-1" }, "mrp"],
      ["a price as a number", { sellingPrice: 99.5 }, "sellingPrice"],
      ["a price with five decimals", { sellingPrice: "1.00001" }, "sellingPrice"],
      ["a price that is too large", { sellingPrice: "100000000000000" }, "sellingPrice"],
      ["a price with an exponent", { sellingPrice: "1e3" }, "sellingPrice"],
      ["a negative minimum stock level", { minimumStockLevel: "-1" }, "minimumStockLevel"],
      ["a minimum stock level with four decimals", { minimumStockLevel: "1.0001" }, "minimumStockLevel"],
      ["an HSN code of three digits", { hsnCode: "401" }, "hsnCode"],
      ["batch tracking as text", { trackBatches: "true" }, "trackBatches"],
      ["a separate SKU", { sku: "X" }, "sku"],
      ["a status", { status: "INACTIVE" }, "status"],
      ["a tenant", { tenantId: randomUUID() }, "tenantId"],
      ["a business", { businessId: randomUUID() }, "businessId"],
    ])("refuses %s", async (_what, values, field) => {
      const before = await state();
      const response = await admin.post(PRODUCTS, body(values));
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ field }] });
      expect(await state()).toEqual(before);
    });

    it("refuses an MRP below the selling price, compared exactly", async () => {
      const response = await admin.post(
        PRODUCTS,
        body({ sellingPrice: "90071992547409.9931", mrp: "90071992547409.993" }),
      );
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: "MRP_BELOW_SELLING_PRICE", errors: [{ field: "mrp" }] });
      expect((await create({ sellingPrice: "90071992547409.9930", mrp: "90071992547409.993" })).mrp).toBe(
        "90071992547409.993",
      );
    });

    it("refuses a code or barcode that another product of the business has, whatever its status", async () => {
      const product = await create({ productCode: next("Dup-Code"), barcode: next("890") });
      await admin.post(`${PRODUCTS}/${product.id}/deactivate`);
      const before = await state();
      const code = await admin.post(PRODUCTS, body({ productCode: ` ${product.productCode.toUpperCase()} ` }));
      expect(code.status).toBe(409);
      expect(code.body).toMatchObject({ code: "PRODUCT_CODE_EXISTS", errors: [{ field: "productCode" }] });
      const barcode = await admin.post(PRODUCTS, body({ barcode: product.barcode }));
      expect(barcode.status).toBe(409);
      expect(barcode.body).toMatchObject({ code: "PRODUCT_BARCODE_EXISTS", errors: [{ field: "barcode" }] });
      expect(await state()).toEqual(before);

      const { productCode } = product;
      const elsewhere = { productCode, barcode: product.barcode, categoryId: b.categoryId, unitId: b.unitId };
      expect((await outsider.post(PRODUCTS, body(elsewhere))).status).toBe(201);
    });

    it("lets one of two simultaneous requests have the code", async () => {
      const productCode = next("same");
      const responses = await Promise.all(
        [productCode, productCode.toUpperCase()].map((code) => admin.post(PRODUCTS, body({ productCode: code }))),
      );
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(await sql("SELECT 1 FROM products WHERE lower(product_code) = $1", [productCode])).toHaveLength(1);
    });
  });

  describe("categories, brands and units", () => {
    const references: [string, string, string][] = [
      ["categoryId", "product_categories", "CATEGORY_NOT_AVAILABLE"],
      ["brandId", "brands", "BRAND_NOT_AVAILABLE"],
      ["unitId", "units", "UNIT_NOT_AVAILABLE"],
    ];

    it.each(references)("must be active and of the business: %s", async (field, table, code) => {
      const product = await create();
      const before = await state();
      const ids = [randomUUID(), await insert(table, { status: "INACTIVE" }), await insert(table, {}, b)];
      for (const send of [
        (id: string) => admin.post(PRODUCTS, body({ [field]: id })),
        (id: string) => patch(product.id, { [field]: id }),
      ]) {
        const [unknown, inactive, foreign] = [answer(await send(ids[0]!)), await send(ids[1]!), await send(ids[2]!)];
        expect(unknown).toMatchObject({ status: 400, code, errors: [{ field }] });
        // The same answer, so that nobody learns what another business has.
        expect(answer(inactive)).toEqual(unknown);
        expect(answer(foreign)).toEqual(unknown);
      }
      expect(await state()).toEqual(before);

      const id = await insert(table);
      expect((await patch(product.id, { [field]: id })).body.data[field.slice(0, -2)]).toMatchObject({ id });
    });

    it.each(references)("stay on a product after they are deactivated: %s", async (field, table) => {
      const id = await insert(table);
      const product = await create({ [field]: id });
      await sql(`UPDATE ${table} SET status = 'INACTIVE' WHERE id = $1`, [id]);
      // A form sends all fields again, the unchanged ones too.
      const response = await patch(product.id, { name: "Renamed", [field]: id });
      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({
        name: "Renamed",
        [field.slice(0, -2)]: { id, status: "INACTIVE" },
      });
      expect((await admin.post(`${PRODUCTS}/${product.id}/deactivate`)).status).toBe(200);
      expect((await admin.post(`${PRODUCTS}/${product.id}/activate`)).status).toBe(200);
    });

    it.each(references)("cannot be deactivated while a product is saved with them: %s", async (field, table, code) => {
      const path = `/api/v1/${table.replace("_", "-")}`;
      const deactivate = (id: string) => () => admin.post(`${path}/${id}/deactivate`);
      const add = (id: string) => () => admin.post(PRODUCTS, body({ [field]: id }));
      const [first, second] = [await insert(table), await insert(table)];

      const late = await overlapping(database.owner, a.tenantId, [deactivate(first), add(first)]);
      expect(late.map(({ status }) => status)).toEqual([200, 400]);
      expect(late[1]!.body.code).toBe(code);

      const inTime = await overlapping(database.owner, a.tenantId, [add(second), deactivate(second)]);
      expect(inTime.map(({ status }) => status)).toEqual([201, 200]);
    });
  });

  describe("listing", () => {
    let shop: Shop;
    let viewer: Browser;
    let categoryId: string;
    let brandId: string;
    const list = async (query = "") => {
      const response = await viewer.get(`${PRODUCTS}?${query}`);
      expect([query, response.status]).toEqual([query, 200]);
      return response.body as { data: Row[]; meta: { page: number; pageSize: number; total: number } };
    };
    const codes = async (query = "") => {
      const { data, meta } = await list(query);
      expect(meta.total).toBe(data.length);
      return data.map(({ productCode }) => productCode).sort();
    };

    beforeAll(async () => {
      shop = await createShop(database.owner);
      ({ browser: viewer } = await signIn(shop, "VIEWER", ["products:view"]));
      categoryId = await insert("product_categories", {}, shop);
      brandId = await insert("brands", {}, shop);
      // One transaction, so all have the same creation time. The fixture has added P-1 before.
      await database.owner.run(shop.tenantId, async (s) => {
        const scissors = { category_id: categoryId, brand_id: brandId };
        await insertProduct(s, shop, {
          product_code: "SCS-10",
          name: "Scissors 10 cm",
          ...scissors,
          barcode: "8900010",
        });
        await insertProduct(s, shop, {
          product_code: "SCS-12",
          name: "scissors 12 cm",
          ...scissors,
          status: "INACTIVE",
        });
        await insertProduct(s, shop, { product_code: "BND-50", name: "Bandage 50% cotton", brand_id: brandId });
        await insertProduct(s, shop, { product_code: "BND_5", name: "Bandage 500 cotton" });
      });
    });

    it("returns the products of the business by name, 50 to a page", async () => {
      const { data, meta } = await list();
      expect(meta).toEqual({ page: 1, pageSize: 50, total: 5 });
      const expected = await sql("SELECT id FROM products WHERE tenant_id = $1 ORDER BY name, id", [shop.tenantId]);
      expect(data.map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
      expect(data[0]).toEqual((await viewer.get(`${PRODUCTS}/${String(data[0]!.id)}`)).body.data);
    });

    it.each([
      ["part of the name, in any case", "SCISSORS", ["SCS-10", "SCS-12"]],
      ["part of the code, in any case", "cs-1", ["SCS-10", "SCS-12"]],
      ["the barcode", "8900010", ["SCS-10"]],
      ["a percent sign as itself", "50%", ["BND-50"]],
      ["an underscore as itself", "D_5", ["BND_5"]],
      ["a backslash as itself", "\\", []],
      ["surrounding spaces", "  scissors 10 ", ["SCS-10"]],
      ["nothing but spaces", "   ", ["BND-50", "BND_5", "P-1", "SCS-10", "SCS-12"]],
      ["text that is nowhere", "zzz", []],
    ])("searches for %s", async (_what, search, expected) => {
      expect(await codes(new URLSearchParams({ search }).toString())).toEqual([...expected].sort());
    });

    it("filters by category, brand and status, together with a search", async () => {
      expect(await codes(`categoryId=${categoryId}`)).toEqual(["SCS-10", "SCS-12"]);
      expect(await codes(`brandId=${brandId}`)).toEqual(["BND-50", "SCS-10", "SCS-12"]);
      expect(await codes("status=INACTIVE")).toEqual(["SCS-12"]);
      expect(await codes(`brandId=${brandId}&status=ACTIVE&search=scissors`)).toEqual(["SCS-10"]);
      expect(await codes(`categoryId=${a.categoryId}`)).toEqual([]);
    });

    it.each(["name", "productCode", "createdAt", "updatedAt"])("sorts by %s in both directions", async (sortBy) => {
      const column = sortBy.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
      for (const order of ["asc", "desc"]) {
        const { data } = await list(`sortBy=${sortBy}&sortOrder=${order}`);
        const expected = await sql(
          `SELECT id FROM products WHERE tenant_id = $1 ORDER BY ${column} ${order}, id ${order}`,
          [shop.tenantId],
        );
        expect(data.map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
      }
    });

    it("puts each product on one page, even if they were created at the same time", async () => {
      const pages = [];
      for (const page of [1, 2, 3, 4]) pages.push(await list(`page=${page}&pageSize=2&sortBy=createdAt`));
      expect(pages.map(({ data }) => data.length)).toEqual([2, 2, 1, 0]);
      expect(pages.map(({ meta }) => meta.total)).toEqual([5, 5, 5, 5]);
      expect(new Set(pages.flatMap(({ data }) => data.map(({ id }) => id))).size).toBe(5);
    });

    it.each([
      "page=0",
      "page=x",
      "page=1.5",
      "pageSize=0",
      "pageSize=101",
      "sortBy=tenantId",
      "sortBy=purchasePrice",
      "sortBy=name;DROP TABLE products",
      "sortOrder=up",
      "status=DELETED",
      "categoryId=1",
      "brandId=none",
      "search=a&search=b",
      `search=${"x".repeat(201)}`,
      "purchasePrice=80",
      "stock=low",
      `tenantId=${randomUUID()}`,
    ])("refuses %s", async (query) => {
      const response = await viewer.get(`${PRODUCTS}?${query}`);
      expect([response.status, response.body.code]).toEqual([400, "VALIDATION_FAILED"]);
      expect(response.body.errors[0].field).toBe(query.split("=")[0]);
    });
  });

  describe("changing", () => {
    it("changes only what is sent, and audits only what differs", async () => {
      const product = await create({ barcode: next("890"), description: "Old", minimumStockLevel: "5" });
      const change = {
        name: "  Nitrile Gloves ",
        productCode: product.productCode,
        description: null,
        barcode: null,
        hsnCode: "4015",
        minimumStockLevel: "5.000",
      };
      const { account, browser } = await signIn(a, "BUSINESS_OWNER");
      const response = await patch(product.id, change, browser);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ message: "Product updated" });
      expect(response.body.data).toEqual({
        ...product,
        name: "Nitrile Gloves",
        description: null,
        barcode: null,
        hsnCode: "4015",
        updatedAt: expect.any(String),
        updatedById: account.id,
      });
      expect(Date.parse(response.body.data.updatedAt)).toBeGreaterThan(Date.parse(product.updatedAt));
      expect((await audits(product.id)).slice(1)).toMatchObject([
        {
          user_id: account.id,
          request_id: response.headers["x-request-id"],
          action: "product.update",
          before: { name: product.name, description: "Old", barcode: product.barcode, hsnCode: null },
          after: { name: "Nitrile Gloves", description: null, barcode: null, hsnCode: "4015" },
        },
      ]);
      expect((await audits(product.id))[1].after).not.toHaveProperty("minimumStockLevel");
    });

    it("writes nothing if nothing changes", async () => {
      const brandId = await insert("brands");
      const product = await create({ mrp: "150", brandId });
      const before = await state();
      for (const change of [
        {},
        { name: product.name, trackBatches: false },
        { sellingPrice: "100.00", mrp: "150.0" },
        { categoryId: a.categoryId.toUpperCase(), brandId: brandId.toUpperCase(), unitId: a.unitId.toUpperCase() },
      ]) {
        const response = await patch(product.id, change);
        expect([response.status, response.body.data]).toEqual([200, product]);
      }
      expect(await state()).toEqual(before);
    });

    it.each<[string, Row, string]>([
      ["to clear the code", { productCode: null }, "productCode"],
      ["to clear the category", { categoryId: null }, "categoryId"],
      ["to clear the selling price", { sellingPrice: null }, "sellingPrice"],
      ["a price as a number", { purchasePrice: 10 }, "purchasePrice"],
      ["a GST rate above 100", { gstRate: "101" }, "gstRate"],
      ["a status", { status: "INACTIVE" }, "status"],
      ["a business", { tenantId: randomUUID() }, "tenantId"],
      ["an ID", { id: randomUUID() }, "id"],
    ])("refuses %s", async (_what, change, field) => {
      const response = await patch(a.productId, change);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ field }] });
    });

    it("refuses the code or barcode of another product, but not another spelling of its own", async () => {
      const taken = await create({ productCode: next("Taken"), barcode: next("890") });
      const product = await create({ productCode: next("own") });
      const code = await patch(product.id, { productCode: taken.productCode.toLowerCase() });
      expect([code.status, code.body.code]).toEqual([409, "PRODUCT_CODE_EXISTS"]);
      const barcode = await patch(product.id, { barcode: taken.barcode });
      expect([barcode.status, barcode.body.code]).toEqual([409, "PRODUCT_BARCODE_EXISTS"]);

      const productCode = product.productCode.toUpperCase();
      expect((await patch(product.id, { productCode })).body.data.productCode).toBe(productCode);
    });

    it("deactivates and activates, and audits each once", async () => {
      const product = await create();
      for (const [action, status] of [
        ["deactivate", "INACTIVE"],
        ["activate", "ACTIVE"],
      ]) {
        for (let times = 0; times < 2; times++) {
          const response = await admin.post(`${PRODUCTS}/${product.id}/${action}`);
          expect(response.status).toBe(200);
          expect(response.body).toMatchObject({ message: `Product ${action}d`, data: { id: product.id, status } });
        }
      }
      expect((await audits(product.id)).slice(1)).toMatchObject([
        { action: "product.deactivate", before: { status: "ACTIVE" }, after: { status: "INACTIVE" } },
        { action: "product.activate", before: { status: "INACTIVE" }, after: { status: "ACTIVE" } },
      ]);
    });

    it("answers for an unknown product and an invalid ID", async () => {
      for (const send of [
        (id: string) => admin.get(`${PRODUCTS}/${id}`),
        (id: string) => patch(id, { name: "X" }),
        (id: string) => admin.post(`${PRODUCTS}/${id}/activate`),
        (id: string) => admin.post(`${PRODUCTS}/${id}/deactivate`),
      ]) {
        const unknown = await send(randomUUID());
        expect([unknown.status, unknown.body.code]).toEqual([404, "PRODUCT_NOT_FOUND"]);
        expect((await send("1")).status).toBe(400);
      }
    });

    it("keeps products: there is no way to delete one", async () => {
      expect((await admin.http.delete(`${PRODUCTS}/${a.productId}`)).status).toBe(404);
    });
  });

  describe("prices", () => {
    it("have an audit record of their own with old and new values", async () => {
      const product = await create({ mrp: "150" });
      const prices = { purchasePrice: "72.5", sellingPrice: "120", mrp: "160.25", gstRate: "18" };
      expect((await patch(product.id, { ...prices, name: "Renamed" })).body.data).toMatchObject({
        ...prices,
        name: "Renamed",
      });
      const [, first, second] = await audits(product.id);
      expect([first, second]).toMatchObject([
        { action: "product.update", before: { name: product.name }, after: { name: "Renamed" } },
        {
          action: "product.update-prices",
          entity_type: "product",
          user_id: adminAccount.id,
          before: { purchasePrice: COST, sellingPrice: "100", mrp: "150", gstRate: "12" },
          after: prices,
        },
      ]);
      expect([first.after, second.after].map((after) => Object.keys(after).length)).toEqual([1, 4]);

      await patch(product.id, { gstRate: "5" });
      const last = (await audits(product.id)).at(-1);
      expect([last.action, last.before, last.after]).toEqual([
        "product.update-prices",
        { gstRate: "18" },
        { gstRate: "5" },
      ]);
    });

    it("keep the MRP at or above the selling price, whichever of them changes", async () => {
      const product = await create({ mrp: "150" });
      const before = await state();
      for (const change of [{ mrp: "99.9999" }, { sellingPrice: "150.0001" }, { sellingPrice: "200", mrp: "199" }]) {
        const response = await patch(product.id, change);
        expect([response.status, response.body.code]).toEqual([400, "MRP_BELOW_SELLING_PRICE"]);
      }
      expect(await state()).toEqual(before);
      for (const change of [
        { sellingPrice: "150" },
        { sellingPrice: "200", mrp: "200" },
        { mrp: null, sellingPrice: "300" },
      ]) {
        expect((await patch(product.id, change)).status).toBe(200);
      }
    });

    it("do not get in the way of other changes if the stored MRP is too low", async () => {
      const id = await database.owner.run(a.tenantId, (s) => insertProduct(s, a, { selling_price: "100", mrp: "90" }));
      expect((await patch(id, { name: "Renamed", mrp: "90", gstRate: "12" })).status).toBe(200);
      expect((await patch(id, { sellingPrice: "95" })).body.code).toBe("MRP_BELOW_SELLING_PRICE");
    });

    it("are audited in order when two changes overlap", async () => {
      const product = await create();
      const responses = await overlapping(
        database.owner,
        a.tenantId,
        ["110", "120"].map((sellingPrice) => () => patch(product.id, { sellingPrice })),
      );
      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      expect((await audits(product.id)).slice(1)).toMatchObject([
        { before: { sellingPrice: "100" }, after: { sellingPrice: "110" } },
        { before: { sellingPrice: "110" }, after: { sellingPrice: "120" } },
      ]);
    });
  });

  describe("purchase price", () => {
    const hidden = (response: Response, status = 200) => {
      expect(response.status).toBe(status);
      expect(JSON.stringify(response.body)).not.toMatch(new RegExp(`purchasePrice|purchase_price|${COST}`));
    };

    it("is hidden from staff wherever a product is read, and shown to an admin", async () => {
      const product = await create({ barcode: next("890") });
      const reads = [
        `${PRODUCTS}/${product.id}`,
        `${PRODUCTS}?pageSize=100`,
        `${PRODUCTS}?search=${product.productCode}`,
        `${PRODUCTS}?search=${product.barcode}&categoryId=${a.categoryId}&status=ACTIVE&sortBy=updatedAt`,
      ];
      for (const path of reads) {
        const response = await staff.get(path);
        hidden(response);
        expect(JSON.stringify(response.body)).toContain(product.id);
        const [shown] = [(await admin.get(path)).body.data].flat().filter(({ id }: Row) => id === product.id);
        expect(shown.purchasePrice).toBe(COST);
      }
    });

    it("is hidden from a user who manages products but may not see costs, in every answer", async () => {
      const manager = await userWith(
        "products:view",
        "products:create",
        "products:update",
        "products:update-prices",
        "products:deactivate",
        "categories:view",
      );
      const created = await manager.post(PRODUCTS, body({ mrp: "150" }));
      hidden(created, 201);
      const { id, productCode } = created.body.data;
      const path = `${PRODUCTS}/${id}`;
      expect((await row(id)).purchase_price).toBe(COST);

      hidden(await manager.get(path));
      hidden(await manager.get(`${PRODUCTS}?search=${productCode}`));
      hidden(await manager.patch(path, { name: "Renamed" }));
      hidden(await manager.patch(path, {}));
      hidden(await manager.patch(path, { purchasePrice: COST }));
      hidden(await manager.patch(path, { sellingPrice: "120" }));
      hidden(await manager.post(`${path}/deactivate`));
      hidden(await manager.post(`${path}/activate`));
      hidden(await manager.get(`${CATEGORIES}/${a.categoryId}`));
      hidden(await manager.post(PRODUCTS, body({ productCode })), 409);
      hidden(await manager.patch(path, { mrp: "1" }), 400);
      hidden(await manager.post(PRODUCTS, body({ categoryId: randomUUID() })), 400);
      hidden(await manager.get(`${PRODUCTS}?sortBy=price`), 400);
      // Hiding it never changes it.
      expect((await row(id)).purchase_price).toBe(COST);

      hidden(await manager.patch(path, { purchasePrice: "65" }));
      expect((await row(id)).purchase_price).toBe("65.0000");
    });

    it("is shown to a role that is given the permission", async () => {
      const buyer = await userWith("products:view", "inventory:view-cost");
      const product = await create();
      expect((await buyer.get(`${PRODUCTS}/${product.id}`)).body.data).toEqual(product);
    });

    it("cannot be guessed by a user who may not change prices", async () => {
      const editor = await userWith("products:view", "products:update");
      const product = await create();
      const answers = [];
      for (const purchasePrice of [COST, "1"]) answers.push(answer(await patch(product.id, { purchasePrice }, editor)));
      expect(answers[0]).toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect(answers[1]).toEqual(answers[0]);
    });
  });

  describe("permissions", () => {
    const requests = (browser: Browser, id: string) => ({
      list: browser.get(PRODUCTS),
      get: browser.get(`${PRODUCTS}/${id}`),
      create: browser.post(PRODUCTS, body()),
      update: browser.patch(`${PRODUCTS}/${id}`, { name: "Changed" }),
      nothing: browser.patch(`${PRODUCTS}/${id}`, {}),
      purchasePrice: browser.patch(`${PRODUCTS}/${id}`, { purchasePrice: "1" }),
      sellingPrice: browser.patch(`${PRODUCTS}/${id}`, { sellingPrice: "1" }),
      mrp: browser.patch(`${PRODUCTS}/${id}`, { mrp: null }),
      gstRate: browser.patch(`${PRODUCTS}/${id}`, { gstRate: "1" }),
      both: browser.patch(`${PRODUCTS}/${id}`, { name: "Changed", gstRate: "1" }),
      activate: browser.post(`${PRODUCTS}/${id}/activate`),
      deactivate: browser.post(`${PRODUCTS}/${id}/deactivate`),
    });
    type Action = keyof ReturnType<typeof requests>;
    const attempt = async (browser: Browser, id: string) => {
      const allowed: Action[] = [];
      for (const [action, request] of Object.entries(requests(browser, id))) {
        const { status } = await request;
        if (status === 200 || status === 201) allowed.push(action as Action);
        else expect([action, status]).toEqual([action, 403]);
      }
      return allowed;
    };
    const PRICES: Action[] = ["purchasePrice", "sellingPrice", "mrp", "gstRate"];

    it("need a signed-in user", async () => {
      const { http } = new Browser(app);
      const path = `${PRODUCTS}/${a.productId}`;
      const responses = [
        await http.get(PRODUCTS),
        await http.get(path),
        await http.post(PRODUCTS).send(body()),
        await http.patch(path).send({ name: "X" }),
        await http.post(`${path}/activate`),
        await http.post(`${path}/deactivate`),
      ];
      expect(responses.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401, 401]);
    });

    it("let staff only look", async () => {
      const { id } = await create();
      const before = await state();
      expect(await attempt(staff, id)).toEqual(["list", "get"]);
      expect(await state()).toEqual(before);
    });

    it("let an owner and an admin do everything", async () => {
      const { browser: owner } = await signIn(a, "BUSINESS_OWNER");
      for (const browser of [owner, admin]) {
        const { id } = await create({ mrp: "150" });
        expect(await attempt(browser, id)).toEqual(Object.keys(requests(browser, id)));
      }
    });

    it.each<[string, Action[]]>([
      ["products:view", ["list", "get"]],
      ["products:create", ["create"]],
      ["products:update", ["update", "nothing", "activate"]],
      ["products:update-prices", PRICES],
      ["products:deactivate", ["deactivate"]],
      ["inventory:view-cost", []],
      ["categories:update", []],
    ])("open only their own actions: %s", async (permission, expected) => {
      const { id } = await create({ mrp: "150" });
      expect(await attempt(await userWith(permission), id)).toEqual(expected);
    });

    it("need both for a request with prices and other fields", async () => {
      const { id } = await create();
      const allowed = await attempt(await userWith("products:update", "products:update-prices"), id);
      expect(allowed).toEqual(["update", "nothing", ...PRICES, "both", "activate"]);
    });
  });

  describe("another business", () => {
    it("has products that look like unknown ones, and stay as they are", async () => {
      const foreign = (await outsider.post(PRODUCTS, body({ categoryId: b.categoryId, unitId: b.unitId }))).body.data;
      const before = await state();
      const answers = async (id: string) => {
        const path = `${PRODUCTS}/${id}`;
        return [
          await admin.get(path),
          await admin.get(path).set("X-Tenant-Id", b.tenantId),
          await admin.get(`${path}?tenantId=${b.tenantId}`),
          await admin.patch(path, { name: "Stolen" }),
          await admin.patch(path, { purchasePrice: "1" }),
          await admin.patch(path, { unitId: a.unitId, categoryId: a.categoryId }),
          await admin.patch(path, {}),
          await admin.post(`${path}/activate`),
          await admin.post(`${path}/deactivate`),
        ].map(answer);
      };
      const received = await answers(foreign.id);
      expect(received).toEqual(await answers(randomUUID()));
      expect(received.map(({ status }) => status)).toEqual(Array(9).fill(404));
      expect(await state()).toEqual(before);
    });

    it("cannot be named in a request", async () => {
      const foreign = b.productId;
      expect((await admin.patch(`${PRODUCTS}/${foreign}`, { name: "X", tenantId: b.tenantId })).status).toBe(400);
      expect((await admin.get(`${PRODUCTS}?tenantId=${b.tenantId}`)).status).toBe(400);
      expect((await admin.post(PRODUCTS, body({ tenantId: b.tenantId }))).status).toBe(400);
      expect((await row(foreign)).name).toBe("Test Product");
    });

    it("never appears in a list, a search or a total", async () => {
      const name = next("Only here");
      const foreign = body({ name, categoryId: b.categoryId, unitId: b.unitId });
      const { id } = (await outsider.post(PRODUCTS, foreign)).body.data;
      expect((await outsider.get(`${PRODUCTS}?search=${name}`)).body.meta.total).toBe(1);

      const [{ count }] = await sql("SELECT count(*)::int FROM products WHERE tenant_id = $1", [a.tenantId]);
      const all = (await admin.get(`${PRODUCTS}?pageSize=100`)).body;
      expect(all.meta.total).toBe(count);
      expect(all.data.map((product: Row) => product.id)).not.toContain(id);
      for (const query of [
        `search=${name}`,
        `search=${String(foreign.productCode)}`,
        `categoryId=${b.categoryId}`,
        "page=1000",
      ]) {
        const { data, meta } = (await admin.get(`${PRODUCTS}?${query}`)).body;
        expect([data, meta.total]).toEqual([[], query === "page=1000" ? count : 0]);
      }
    });

    it("has its own audit records", async () => {
      const product = await create();
      await patch(product.id, { sellingPrice: "101" });
      await admin.post(`${PRODUCTS}/${product.id}/deactivate`);
      const records = await audits(product.id);
      expect(records.map(({ tenant_id }) => tenant_id)).toEqual(Array(3).fill(a.tenantId));

      const count = "SELECT count(*)::int AS count FROM audit_logs WHERE entity_id = $1";
      const seenBy = async (shop: Shop) =>
        (await database.owner.run(shop.tenantId, (s) => s.query(count, [product.id])))[0]!.count;
      expect([await seenBy(a), await seenBy(b)]).toEqual([3, 0]);
    });

    it("applies as soon as it is selected, with the user's rights there", async () => {
      const { account, browser } = await signIn(a, "BUSINESS_ADMIN");
      await joinBusiness(database.owner, account.id, b.tenantId, "STAFF");
      const read = async (shop: Shop) => (await browser.get(`${PRODUCTS}/${shop.productId}`)).body;
      expect((await read(a)).data.purchasePrice).toBe("80");
      expect((await read(b)).code).toBe("PRODUCT_NOT_FOUND");

      expect((await browser.select(b.tenantId)).status).toBe(200);
      expect((await read(a)).code).toBe("PRODUCT_NOT_FOUND");
      const { data } = await read(b);
      expect(data.id).toBe(b.productId);
      expect(data).not.toHaveProperty("purchasePrice");
      expect((await browser.post(PRODUCTS, body())).status).toBe(403);
    });
  });

  describe("audit log", () => {
    it("and change are saved together or not at all", async () => {
      const product = await create();
      const path = `${PRODUCTS}/${product.id}`;
      const before = await state();
      await sql("REVOKE INSERT ON audit_logs FROM shop_erp_app");
      try {
        for (const response of [
          await admin.post(PRODUCTS, body()),
          await admin.patch(path, { name: "Changed" }),
          await admin.patch(path, { name: "Changed", purchasePrice: "1" }),
          await admin.post(`${path}/deactivate`),
        ]) {
          expect(answer(response)).toMatchObject({ status: 500, message: "Internal server error", errors: [] });
        }
      } finally {
        await sql("GRANT INSERT ON audit_logs TO shop_erp_app");
      }
      expect(await state()).toEqual(before);
      expect((await admin.patch(path, { name: "Changed" })).status).toBe(200);
    });

    it("cannot be changed or deleted by the application", async () => {
      const product = await create();
      for (const statement of ["UPDATE audit_logs SET after = NULL", "DELETE FROM audit_logs"]) {
        await assertRejected(
          database.owner.run(a.tenantId, (s) => s.query(`${statement} WHERE entity_id = $1`, [product.id])),
          /permission denied for table audit_logs/,
        );
      }
      expect(await audits(product.id)).toHaveLength(1);
    });

    it("has no credentials or tokens", async () => {
      const records = await sql("SELECT before, after FROM audit_logs");
      expect(records.length).toBeGreaterThan(0);
      expect(JSON.stringify(records)).not.toMatch(/password|token|secret|hash/i);
    });
  });

  describe("with stock movements", () => {
    it("keep their unit and batch tracking, while everything else can change", async () => {
      const product = await create();
      const unitId = await insert("units");
      expect((await patch(product.id, { unitId, trackBatches: true })).status).toBe(200);
      expect((await patch(product.id, { trackBatches: false })).status).toBe(200);

      await database.owner.run(a.tenantId, (s) => openStock(s, a, "5", product.id));
      const before = await state();
      for (const [change, field] of [
        [{ unitId: a.unitId }, "unitId"],
        [{ trackBatches: true }, "trackBatches"],
        [{ unitId: a.unitId, name: "Changed" }, "unitId"],
      ] as const) {
        const response = await patch(product.id, change);
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ code: "PRODUCT_HAS_STOCK_MOVEMENTS", errors: [{ field }] });
      }
      expect(await state()).toEqual(before);

      const sameUnit = { unitId, trackBatches: false, name: "Renamed", sellingPrice: "105", minimumStockLevel: "3" };
      expect((await patch(product.id, sameUnit)).status).toBe(200);
      expect((await admin.post(`${PRODUCTS}/${product.id}/deactivate`)).status).toBe(200);
    });

    it("wait for a movement that is being saved", async () => {
      const product = await create();
      const client = await database.owner.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
        await openStock(new Session(client), a, "5", product.id);
        const pending = Promise.resolve(patch(product.id, { trackBatches: true }));
        await waitForLocks(database.owner, 1);
        await client.query("COMMIT");
        expect((await pending).body.code).toBe("PRODUCT_HAS_STOCK_MOVEMENTS");
      } finally {
        // Closing the connection also ends the transaction if something failed above.
        client.release(true);
      }
    });
  });
});
