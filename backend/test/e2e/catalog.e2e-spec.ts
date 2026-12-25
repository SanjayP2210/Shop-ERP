import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { type Row, databaseUrl } from "../support/database.ts";
import { type Shop, createShop, insertProduct, next, openStock } from "../support/fixtures.ts";
import { overlapping } from "../support/overlap.ts";
import { runSeed } from "../support/seed.ts";

const PRODUCTS = "/api/v1/products";
const ENDPOINTS = ["list", "get", "create", "update", "activate", "deactivate"] as const;

interface Resource {
  label: string;
  path: string;
  table: string;
  entity: string;
  audit: string;
  body: () => Row & { name: string };
  change: Row;
  notFound: string;
  unique: [field: string, code: string][];
  invalid: [problem: string, field: string, value: unknown][];
  /** Names that a new shop of the fixtures already has. */
  existing: string[];
  productField: string;
  productKey: string;
  unavailable: string;
}

const badText = (field: string, max: number): Resource["invalid"] => [
  ["missing", field, undefined],
  ["null", field, null],
  ["blank", field, "   "],
  ["too long", field, "x".repeat(max + 1)],
  ["with a line break", field, "a\nb"],
  ["with NUL", field, "a\u0000b"],
  ["with half a surrogate pair", field, "a\ud800"],
  ["a number", field, 7],
];

const RESOURCES: Resource[] = [
  {
    label: "Category",
    path: "/api/v1/product-categories",
    table: "product_categories",
    entity: "product_category",
    audit: "category",
    body: () => ({ name: next("Category"), description: "Gloves and masks" }),
    change: { description: "Dressings" },
    notFound: "CATEGORY_NOT_FOUND",
    unique: [["name", "CATEGORY_NAME_EXISTS"]],
    invalid: badText("name", 100),
    existing: ["Consumables"],
    productField: "categoryId",
    productKey: "category",
    unavailable: "CATEGORY_NOT_AVAILABLE",
  },
  {
    label: "Brand",
    path: "/api/v1/brands",
    table: "brands",
    entity: "brand",
    audit: "brand",
    body: () => ({ name: next("Brand") }),
    change: { name: "Renamed Brand" },
    notFound: "BRAND_NOT_FOUND",
    unique: [["name", "BRAND_NAME_EXISTS"]],
    invalid: badText("name", 100),
    existing: [],
    productField: "brandId",
    productKey: "brand",
    unavailable: "BRAND_NOT_AVAILABLE",
  },
  {
    label: "Unit",
    path: "/api/v1/units",
    table: "units",
    entity: "unit",
    audit: "unit",
    body: () => ({ name: next("Unit"), symbol: next("u"), decimalPlaces: 1 }),
    change: { decimalPlaces: 2 },
    notFound: "UNIT_NOT_FOUND",
    unique: [
      ["name", "UNIT_NAME_EXISTS"],
      ["symbol", "UNIT_SYMBOL_EXISTS"],
    ],
    invalid: [
      ...badText("name", 50),
      ["missing", "symbol", undefined],
      ["too long", "symbol", "x".repeat(21)],
      ...[-1, 4, 1.5, "2", null].map((value): Resource["invalid"][number] => [
        JSON.stringify(value),
        "decimalPlaces",
        value,
      ]),
    ],
    existing: ["Piece"],
    productField: "unitId",
    productKey: "unit",
    unavailable: "UNIT_NOT_AVAILABLE",
  },
];

/** The same values with spaces around every text. */
const padded = (values: Row): Row =>
  Object.fromEntries(Object.entries(values).map(([key, v]) => [key, typeof v === "string" ? `  ${v}  ` : v]));

describe("catalog", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let a: Shop;
  let b: Shop;
  /** Holds only the records of the list tests, so that totals are exact. */
  let c: Shop;
  let adminAccount: Account;
  let admin: Browser;
  let staff: Browser;
  let outsider: Browser;
  let both: Browser;
  let reader: Browser;
  const single: Record<string, Browser> = {};
  const sql = async (text: string, values: unknown[] = []) => (await database.owner.pool.query(text, values)).rows;

  const signIn = async (shop: Shop, role: string, permissions: string[] = [], also?: Shop) => {
    const account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, shop.tenantId, role, permissions);
    if (also) await joinBusiness(database.owner, account.id, also.tenantId, role, permissions);
    const browser = new Browser(app);
    expect((await browser.login(account.email)).status).toBe(200);
    return { account, browser };
  };
  const audits = (entityId: string) =>
    sql("SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY created_at, id", [entityId]);
  const auditCount = async (shop: Shop) =>
    (await sql("SELECT count(*)::int AS count FROM audit_logs WHERE tenant_id = $1", [shop.tenantId]))[0].count;
  const productBody = (values: Row = {}): Row => ({
    productCode: next("CODE"),
    name: "Examination Gloves",
    categoryId: a.categoryId,
    unitId: a.unitId,
    gstRate: "12",
    purchasePrice: "80",
    sellingPrice: "100",
    ...values,
  });

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
    a = await createShop(database.owner);
    b = await createShop(database.owner);
    c = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
    ({ account: adminAccount, browser: admin } = await signIn(a, "BUSINESS_ADMIN"));
    ({ browser: staff } = await signIn(a, "STAFF"));
    ({ browser: outsider } = await signIn(b, "BUSINESS_OWNER"));
    ({ browser: both } = await signIn(a, "BUSINESS_OWNER", [], b));
    ({ browser: reader } = await signIn(c, next("CUSTOM"), ["categories:view"]));
    for (const action of ["view", "create", "update", "deactivate"]) {
      single[action] = (await signIn(a, next("CUSTOM"), [`categories:${action}`])).browser;
    }
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  describe.each(RESOURCES)("$audit records", (resource) => {
    const { label, path, table } = resource;
    const row = async (id: string) => (await sql(`SELECT * FROM ${table} WHERE id = $1`, [id]))[0];
    const create = async (values: Row = resource.body(), browser = admin) => {
      const response = await browser.post(path, values);
      expect(response.body).toMatchObject({ success: true });
      expect(response.status).toBe(201);
      return response.body.data;
    };
    const names = async (browser: Browser, query = "") => {
      const response = await browser.get(`${path}?pageSize=100${query}`);
      expect(response.status).toBe(200);
      return response.body.data.map(({ name }: { name: string }) => name);
    };
    const call = (browser: Browser, id: string, values: Row) => ({
      list: () => browser.get(path),
      get: () => browser.get(`${path}/${id}`),
      create: () => browser.post(path, values),
      update: () => browser.patch(`${path}/${id}`, values),
      activate: () => browser.post(`${path}/${id}/activate`),
      deactivate: () => browser.post(`${path}/${id}/deactivate`),
    });

    describe("creating", () => {
      it("saves trimmed values for the business of the session and audits them", async () => {
        const values = resource.body();
        const response = await admin.post(path, padded(values));
        expect(response.status).toBe(201);
        expect(response.body.message).toBe(`${label} created`);
        const { data } = response.body;
        expect(data).toEqual({
          ...values,
          id: expect.any(String),
          status: "ACTIVE",
          createdAt: expect.any(String),
          createdById: adminAccount.id,
          updatedAt: expect.any(String),
          updatedById: adminAccount.id,
        });
        expect(await row(data.id)).toMatchObject({ tenant_id: a.tenantId, name: values.name });
        const records = await audits(data.id);
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({
          tenant_id: a.tenantId,
          user_id: adminAccount.id,
          request_id: response.headers["x-request-id"],
          action: `${resource.audit}.create`,
          entity_type: resource.entity,
          before: null,
        });
        expect(records[0].after).toEqual({ ...values, status: "ACTIVE" });
      });

      it.each(resource.invalid)("refuses a %s %s", async (_problem, field, value) => {
        const response = await admin.post(path, { ...resource.body(), [field]: value });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("VALIDATION_FAILED");
        expect(response.body.errors).toContainEqual(expect.objectContaining({ field }));
      });

      it.each(["tenantId", "businessId", "status", "id"])("refuses the field %s", async (field) => {
        const value = field === "status" ? "INACTIVE" : randomUUID();
        const response = await admin.post(path, { ...resource.body(), [field]: value });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("VALIDATION_FAILED");
        expect(response.body.errors).toContainEqual(expect.objectContaining({ field }));
      });

      it("accepts a name of the greatest length", async () => {
        const max = resource.audit === "unit" ? 50 : 100;
        const name = next(label).padEnd(max, "x");
        expect((await create({ ...resource.body(), name })).name).toBe(name);
      });
    });

    describe("unique values", () => {
      it.each(resource.unique)("keeps the %s unique in a business, ignoring case and spaces", async (field, code) => {
        const taken = resource.body();
        const first = await create(taken);
        const second = await create();
        const copy = `  ${String(taken[field]).toUpperCase()}  `;
        const refused = async () => {
          for (const response of [
            await admin.post(path, { ...resource.body(), [field]: copy }),
            await admin.patch(`${path}/${second.id}`, { [field]: copy }),
          ]) {
            expect(response.status).toBe(409);
            expect(response.body).toMatchObject({ code, errors: [{ field }] });
          }
        };
        await refused();
        expect((await admin.post(`${path}/${first.id}/deactivate`)).status).toBe(200);
        await refused();
        expect((await row(second.id))[field]).toBe(second[field]);
        expect(await audits(second.id)).toHaveLength(1);
        await create(taken, outsider);
      });

      it("lets a record change the case of its own values", async () => {
        const data = await create();
        const values = Object.fromEntries(resource.unique.map(([field]) => [field, String(data[field]).toUpperCase()]));
        const response = await admin.patch(`${path}/${data.id}`, values);
        expect(response.status).toBe(200);
        expect(response.body.data).toMatchObject(values);
      });

      it("creates one of two records with the same name that arrive together", async () => {
        const name = next(label);
        const responses = await Promise.all(
          [name.toLowerCase(), name.toUpperCase()].map((value) =>
            admin.post(path, { ...resource.body(), name: value }),
          ),
        );
        expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
        expect(await sql(`SELECT id FROM ${table} WHERE lower(name) = lower($1)`, [name])).toHaveLength(1);
      });
    });

    describe("listing", () => {
      const all = [...resource.existing, "Alpha", "Delta", "Echo"].sort();

      beforeAll(async () => {
        await database.owner.run(c.tenantId, async (s) => {
          for (const [name, created, updated, status] of [
            ["Delta", 1, 3, "ACTIVE"],
            ["Alpha", 2, 1, "ACTIVE"],
            ["Echo", 3, 2, "INACTIVE"],
          ] as const) {
            await s.insert(table, {
              tenant_id: c.tenantId,
              name,
              status,
              created_at: `2020-01-0${created}`,
              updated_at: `2020-02-0${updated}`,
              ...(table === "units" && { symbol: `s-${name.slice(0, 2)}` }),
            });
          }
        });
      });

      it("returns the first fifty by name", async () => {
        const { body } = await reader.get(path);
        expect(body.meta).toEqual({ page: 1, pageSize: 50, total: all.length });
        expect(body.data.map(({ name }: { name: string }) => name)).toEqual(all);
      });

      it.each([
        ["createdAt", "asc", ["Delta", "Alpha", "Echo", ...resource.existing]],
        ["createdAt", "desc", [...resource.existing, "Echo", "Alpha", "Delta"]],
        ["updatedAt", "asc", ["Alpha", "Echo", "Delta", ...resource.existing]],
        ["name", "desc", [...all].reverse()],
      ])("sorts by %s %s", async (sortBy, sortOrder, expected) => {
        expect(await names(reader, `&sortBy=${sortBy}&sortOrder=${sortOrder}`)).toEqual(expected);
      });

      it.each([
        ["status=ACTIVE", all.filter((name) => name !== "Echo")],
        ["status=INACTIVE", ["Echo"]],
        ["search=LPH", ["Alpha"]],
        ["search=%20%20", all],
        ["search=nothing", []],
        ...(table === "units" ? [["search=S-AL", ["Alpha"]] as [string, string[]]] : []),
      ])("filters by %s", async (query, expected) => {
        const { body } = await reader.get(`${path}?${query}`);
        expect(body.data.map(({ name }: { name: string }) => name)).toEqual(expected);
        expect(body.meta.total).toBe(expected.length);
      });

      it.each(["%", "_", "\\"])("searches for %s as it is", async (character) => {
        const part = `${next("lit")}${character}`;
        await create({ ...resource.body(), name: `${part}z` });
        await create({ ...resource.body(), name: `${part.slice(0, -1)}yz` });
        expect(await names(admin, `&search=${encodeURIComponent(part)}`)).toEqual([`${part}z`]);
      });

      it("returns pages that do not overlap", async () => {
        const pages = [];
        for (const page of [1, 2, 3, 9]) pages.push((await reader.get(`${path}?page=${page}&pageSize=2`)).body);
        expect(pages.flatMap(({ data }) => data.map(({ name }: { name: string }) => name))).toEqual(all);
        expect(pages[3]).toMatchObject({ data: [], meta: { page: 9, pageSize: 2, total: all.length } });
      });

      it.each([
        "page=0",
        "page=x",
        "pageSize=0",
        "pageSize=101",
        "sortBy=tenantId",
        "sortBy=status",
        "sortOrder=up",
        "status=DELETED",
        `tenantId=${randomUUID()}`,
        "search=a&search=b",
      ])("refuses %s", async (query) => {
        const response = await reader.get(`${path}?${query}`);
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("VALIDATION_FAILED");
      });
    });

    it("answers an unknown or malformed ID", async () => {
      const unknown = await admin.get(`${path}/${randomUUID()}`);
      expect([unknown.status, unknown.body.code]).toEqual([404, resource.notFound]);
      expect((await admin.get(`${path}/not-a-uuid`)).status).toBe(400);
    });

    describe("updating", () => {
      it("audits only the values that changed", async () => {
        const values = resource.body();
        const { id } = await create(values);
        const { account, browser } = await signIn(a, "BUSINESS_OWNER");
        const response = await browser.patch(`${path}/${id}`, { ...values, ...resource.change });
        expect(response.status).toBe(200);
        expect(response.body.message).toBe(`${label} updated`);
        expect(response.body.data).toMatchObject({
          ...values,
          ...resource.change,
          createdById: adminAccount.id,
          updatedById: account.id,
        });
        const records = await audits(id);
        expect(records.map(({ action, user_id }) => [action, user_id])).toEqual([
          [`${resource.audit}.create`, adminAccount.id],
          [`${resource.audit}.update`, account.id],
        ]);
        expect(records[1].after).toEqual(resource.change);
        expect(records[1].before).toEqual(
          Object.fromEntries(Object.keys(resource.change).map((field) => [field, values[field]])),
        );
      });

      it("audits two changes that overlap one after the other", async () => {
        const { id, name } = await create();
        const [first, second] = [next("First"), next("Second")];
        const rename = (to: string) => () => admin.patch(`${path}/${id}`, { name: to });
        const responses = await overlapping(database.owner, a.tenantId, [rename(first), rename(second)]);
        expect(responses.map(({ status }) => status)).toEqual([200, 200]);
        expect((await audits(id)).slice(1)).toMatchObject([
          { before: { name }, after: { name: first } },
          { before: { name: first }, after: { name: second } },
        ]);
      });

      it("leaves a record alone if nothing differs", async () => {
        const values = resource.body();
        const { id } = await create(values);
        const before = await row(id);
        for (const request of [{}, values, padded(values)]) {
          expect((await admin.patch(`${path}/${id}`, request)).status).toBe(200);
        }
        expect(await row(id)).toEqual(before);
        expect(await audits(id)).toHaveLength(1);
      });

      it("refuses a name of null", async () => {
        const { id } = await create();
        const response = await admin.patch(`${path}/${id}`, { name: null });
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ field: "name" }] });
      });
    });

    it("deactivates and activates, once each however often it is asked", async () => {
      const { id } = await create();
      for (const [action, status] of [
        ["deactivate", "INACTIVE"],
        ["activate", "ACTIVE"],
      ]) {
        for (let n = 0; n < 2; n++) {
          const response = await admin.post(`${path}/${id}/${action}`);
          expect(response.status).toBe(200);
          expect(response.body).toMatchObject({ message: `${label} ${action}d`, data: { status } });
        }
      }
      expect((await audits(id)).slice(1)).toMatchObject([
        { action: `${resource.audit}.deactivate`, before: { status: "ACTIVE" }, after: { status: "INACTIVE" } },
        { action: `${resource.audit}.activate`, before: { status: "INACTIVE" }, after: { status: "ACTIVE" } },
      ]);
    });

    it("cannot be chosen for a product while inactive, and stays on those that have it", async () => {
      const { id } = await create();
      const product = await admin.post(PRODUCTS, productBody({ [resource.productField]: id }));
      expect(product.status).toBe(201);
      expect((await admin.post(`${path}/${id}/deactivate`)).status).toBe(200);

      const refused = await admin.post(PRODUCTS, productBody({ [resource.productField]: id }));
      expect([refused.status, refused.body.code]).toEqual([400, resource.unavailable]);
      const kept = await admin.get(`${PRODUCTS}/${product.body.data.id}`);
      expect(kept.body.data[resource.productKey]).toMatchObject({ id, status: "INACTIVE" });
    });

    describe("permissions", () => {
      it("needs a signed-in user", async () => {
        const browser = new Browser(app);
        const requests = call(browser, randomUUID(), resource.body());
        for (const endpoint of ENDPOINTS) expect((await requests[endpoint]()).status).toBe(401);
      });

      it("lets staff read only", async () => {
        const { id } = await create();
        const before = await row(id);
        const count = await auditCount(a);
        const values = resource.body();
        const requests = call(staff, id, values);
        const statuses = [];
        for (const endpoint of ENDPOINTS) statuses.push((await requests[endpoint]()).status);
        expect(statuses).toEqual([200, 200, 403, 403, 403, 403]);
        expect(await row(id)).toEqual(before);
        expect(await sql(`SELECT id FROM ${table} WHERE name = $1`, [values.name])).toEqual([]);
        expect(await auditCount(a)).toBe(count);
      });

      it.each([
        ["view", ["list", "get"]],
        ["create", ["create"]],
        ["update", ["update", "activate"]],
        ["deactivate", ["deactivate"]],
      ])("opens to categories:%s only its endpoints", async (action, expected) => {
        // An empty body and an unknown ID, so that an allowed request changes nothing.
        const requests = call(single[action]!, randomUUID(), {});
        const open = [];
        for (const endpoint of ENDPOINTS) {
          if ((await requests[endpoint]()).status !== 403) open.push(endpoint);
        }
        expect(open).toEqual(expected);
      });
    });

    describe("another business", () => {
      it("has records that look like unknown ones and cannot be touched", async () => {
        const theirs = await create(resource.body(), outsider);
        const before = await row(theirs.id);
        const counts = [await auditCount(a), await auditCount(b)];
        /** Every answer, without what differs between any two requests. */
        const answers = async (id: string) => {
          const requests = call(admin, id, resource.change);
          const received = [];
          for (const endpoint of ["get", "update", "activate", "deactivate"] as const) {
            const { status, body } = await requests[endpoint]();
            received.push({ status, ...body, requestId: "", timestamp: "", path: "" });
          }
          return received;
        };
        const received = await answers(theirs.id);
        expect(received).toEqual(await answers(randomUUID()));
        expect(received.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
        expect(await row(theirs.id)).toEqual(before);
        expect([await auditCount(a), await auditCount(b)]).toEqual(counts);

        const search = await admin.get(`${path}?search=${theirs.name}`);
        expect(search.body).toMatchObject({ data: [], meta: { total: 0 } });
        const list = await admin.get(`${path}?pageSize=100`);
        expect(list.body.data.map(({ id }: { id: string }) => id)).not.toContain(theirs.id);
        const [own] = await sql(`SELECT count(*)::int AS count FROM ${table} WHERE tenant_id = $1`, [a.tenantId]);
        expect(list.body.meta.total).toBe(own.count);
      });

      it("shows a member of both only the selected one", async () => {
        const mine = await create();
        const theirs = await create(resource.body(), outsider);
        for (const [shop, visible, hidden] of [
          [a, mine, theirs],
          [b, theirs, mine],
        ] as const) {
          expect((await both.select(shop.tenantId)).status).toBe(200);
          expect(await names(both, `&search=${visible.name}`)).toEqual([visible.name]);
          expect(await names(both, `&search=${hidden.name}`)).toEqual([]);
          expect((await both.get(`${path}/${hidden.id}`)).status).toBe(404);
        }
      });
    });
  });

  it("clears the description of a category with null", async () => {
    const path = "/api/v1/product-categories";
    const description = "Sterile items.\n\tKept apart.";
    const created = await admin.post(path, { name: next("Category"), description });
    expect(created.body.data.description).toBe(description);
    const response = await admin.patch(`${path}/${created.body.data.id}`, { description: null });
    expect(response.body.data.description).toBeNull();
    expect((await audits(created.body.data.id))[1]).toMatchObject({
      before: { description },
      after: { description: null },
    });
  });

  describe("units", () => {
    const UNITS = "/api/v1/units";
    const unitRow = async (id: string) => (await sql("SELECT * FROM units WHERE id = $1", [id]))[0];
    /** A unit of shop A with one product, whose stock has moved if asked for. */
    const usedUnit = async (moved: boolean) => {
      const response = await admin.post(UNITS, { name: next("Unit"), symbol: next("u") });
      expect(response.status).toBe(201);
      const unit = response.body.data;
      await database.owner.run(a.tenantId, async (s) => {
        const productId = await insertProduct(s, { ...a, unitId: unit.id });
        if (moved) await openStock(s, a, "5", productId);
      });
      return unit;
    };

    it("allows no decimal places unless told otherwise", async () => {
      const response = await admin.post(UNITS, { name: next("Unit"), symbol: next("u") });
      expect(response.body.data.decimalPlaces).toBe(0);
    });

    it.each([
      ["name", "Another Name"],
      ["symbol", "other"],
      ["decimalPlaces", 3],
    ])("keeps the %s once stock has moved", async (field, value) => {
      const unit = await usedUnit(true);
      const before = await unitRow(unit.id);
      const response = await admin.patch(`${UNITS}/${unit.id}`, { [field]: value });
      expect([response.status, response.body.code]).toEqual([409, "UNIT_HAS_STOCK_MOVEMENTS"]);
      expect(await unitRow(unit.id)).toEqual(before);
      expect(await audits(unit.id)).toHaveLength(1);
    });

    it("can still deactivate and activate a unit with stock movements, and accepts its own values", async () => {
      const { id, name, symbol, decimalPlaces } = await usedUnit(true);
      expect((await admin.post(`${UNITS}/${id}/deactivate`)).body.data.status).toBe("INACTIVE");
      expect((await admin.post(`${UNITS}/${id}/activate`)).body.data.status).toBe("ACTIVE");
      expect((await admin.patch(`${UNITS}/${id}`, { name, symbol, decimalPlaces })).status).toBe(200);
    });

    it("changes a unit whose products have no stock movements", async () => {
      const unit = await usedUnit(false);
      const values = { name: next("Unit"), symbol: next("u"), decimalPlaces: 3 };
      const response = await admin.patch(`${UNITS}/${unit.id}`, values);
      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject(values);
    });
  });
});
