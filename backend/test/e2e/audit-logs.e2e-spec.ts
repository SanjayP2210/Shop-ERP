import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { PERMISSIONS } from "../../src/modules/access/permission-catalogue.ts";
import { Browser, createAccount } from "../support/accounts.ts";
import type { Row } from "../support/database.ts";
import { type Shop, createShop, next } from "../support/fixtures.ts";
import { Money } from "../support/money.ts";
import { type Purchasing, data, refusal } from "../support/purchasing.ts";

const AUDIT_LOGS = "/api/v1/audit-logs";
const FORBIDDEN = { status: 403, code: "FORBIDDEN" };

describe("audit logs", () => {
  let m: Money;
  let p: Purchasing;
  /** A customized role that may read the log, but not see costs. */
  let auditor: Browser;
  let auditorWithCosts: Browser;

  beforeAll(async () => {
    m = await Money.start();
    p = m.p;
    auditor = await p.userWith("audit-logs:view");
    auditorWithCosts = await p.userWith("audit-logs:view", "inventory:view-cost");
  });
  afterAll(() => p?.stop());

  const record = (values: Row = {}, shop: Shop = p.shop): Promise<string> =>
    p.database.owner.run(shop.tenantId, (s) =>
      s.insert("audit_logs", {
        ...{ tenant_id: shop.tenantId, user_id: shop.userId, action: "sale.cancel", entity_type: "sale" },
        ...{ entity_id: randomUUID(), ...values },
      }),
    );
  const list = async (query = "", browser = p.owner) => {
    const response = await browser.get(`${AUDIT_LOGS}?${query}`);
    data(response, 200);
    return response.body as { data: Row[]; meta: Row };
  };
  const get = async (id: string, browser: Browser) => data(await browser.get(`${AUDIT_LOGS}/${id}`), 200);
  /** The record of an action that really happened. */
  const written = async (entityId: string, action: string) => {
    const audit = (await p.audits(entityId)).find((row) => row.action === action);
    expect(audit).toBeDefined();
    return audit as { id: string; before: Row | null; after: Row | null };
  };

  describe("access", () => {
    it("is for the owner, the admin and roles with the permission, and not for staff", async () => {
      const id = await record();
      for (const browser of [p.owner, p.admin, auditor, auditorWithCosts]) {
        expect((await list("", browser)).data.length).toBeGreaterThan(0);
        expect((await get(id, browser)).id).toBe(id);
      }
      const others = await p.userWith(...Object.keys(PERMISSIONS).filter((code) => code !== "audit-logs:view"));
      for (const browser of [p.staff, others]) {
        for (const path of [AUDIT_LOGS, `${AUDIT_LOGS}/${id}`]) {
          expect(refusal(await browser.get(path))).toMatchObject(FORBIDDEN);
        }
      }
    });

    it("needs a valid sign-in and a selected business", async () => {
      const id = await record();
      const nobody = new Browser(p.app);
      const forged = new Browser(p.app);
      forged.accessToken = `${p.owner.accessToken.slice(0, -8)}AAAAAAAA`;
      const homeless = new Browser(p.app);
      await homeless.login((await createAccount(p.database.owner)).email);
      for (const path of [AUDIT_LOGS, `${AUDIT_LOGS}/${id}`]) {
        expect(refusal(await nobody.http.get(path))).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
        expect((await forged.get(path)).status).toBe(401);
        expect(refusal(await homeless.get(path))).toMatchObject({ status: 403, code: "BUSINESS_NOT_SELECTED" });
      }
    });

    it("ends with the permission, without a new sign-in", async () => {
      const { account, browser } = await p.signIn(p.shop, next("CUSTOM"), ["audit-logs:view"]);
      await list("", browser);
      await p.sql(
        `DELETE FROM role_permissions WHERE role_id = (SELECT role_id FROM business_memberships WHERE user_id = $1)`,
        [account.id],
      );
      expect(refusal(await browser.get(AUDIT_LOGS))).toMatchObject(FORBIDDEN);
    });
  });

  describe("isolation", () => {
    it("never shows, counts or confirms a record of another business", async () => {
      const entityId = randomUUID();
      const theirs = await record({ entity_id: entityId }, p.otherShop);
      const same = `entityType=sale&entityId=${entityId}`;
      expect((await list(same, p.outsider)).data.map(({ id }) => id)).toEqual([theirs]);
      for (const query of [same, `userId=${p.otherShop.userId}`]) {
        expect(await list(query)).toMatchObject({ data: [], meta: { total: 0, totalPages: 0 } });
      }
      const [mine] = await p.sql("SELECT count(*)::int AS count FROM audit_logs WHERE tenant_id = $1", [
        p.shop.tenantId,
      ]);
      expect((await list()).meta.total).toBe(mine!.count);

      const foreign = await p.owner.get(`${AUDIT_LOGS}/${theirs}`);
      const missing = await p.owner.get(`${AUDIT_LOGS}/${randomUUID()}`);
      expect(refusal(foreign)).toEqual({ status: 404, code: "AUDIT_LOG_NOT_FOUND", fields: [] });
      expect(refusal(missing)).toEqual(refusal(foreign));
      expect(missing.body.message).toBe(foreign.body.message);
    });

    it("lets nobody choose the business", async () => {
      for (const field of ["tenantId", "businessId"]) {
        const response = await p.owner.get(`${AUDIT_LOGS}?${field}=${p.otherShop.tenantId}`);
        expect(refusal(response)).toEqual({ status: 400, code: "VALIDATION_FAILED", fields: [field] });
      }
      const id = await record({}, p.otherShop);
      const forced = p.owner.get(`${AUDIT_LOGS}/${id}`).set("X-Tenant-Id", p.otherShop.tenantId);
      expect((await forced).status).toBe(404);
    });

    // In every other test, Row-Level Security would hide a query that forgets the business.
    it("does not rely on Row-Level Security alone", async () => {
      const entity_id = randomUUID();
      const theirs = await record({ entity_id }, p.otherShop);
      await p.sql("ALTER TABLE audit_logs DISABLE ROW LEVEL SECURITY");
      try {
        const found = await list(`entityType=sale&entityId=${entity_id}`);
        expect(found).toMatchObject({ data: [], meta: { total: 0 } });
        expect((await p.owner.get(`${AUDIT_LOGS}/${theirs}`)).status).toBe(404);
      } finally {
        await p.sql("ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY");
      }
    });
  });

  describe("list", () => {
    let shop: Shop;
    let viewer: Browser;
    const ids = (body: { data: Row[] }) => body.data.map(({ id }) => id);
    const setTimezone = (timezone: string) =>
      p.sql("UPDATE businesses SET timezone = $1 WHERE id = $2", [timezone, shop.tenantId]);
    const inNewYork = async (work: () => Promise<void>) => {
      await setTimezone("America/New_York");
      try {
        await work();
      } finally {
        await setTimezone("Asia/Kolkata");
      }
    };

    beforeAll(async () => {
      shop = await createShop(p.database.owner);
      viewer = (await p.signIn(shop, "VIEWER", ["audit-logs:view"])).browser;
    });

    it("has the newest first, in a fixed order, on pages", async () => {
      const day = "2025-03-10T06:00:00.000Z";
      const entity_id = randomUUID();
      // Four of them at the same moment, as those of one request.
      const same = [];
      for (let i = 0; i < 4; i++) same.push(await record({ entity_id, created_at: day }, shop));
      const newest = await record({ entity_id, created_at: "2025-03-10T06:00:00.001Z" }, shop);
      const expected = [newest, ...same.sort().reverse()];
      const filter = `entityType=sale&entityId=${entity_id}`;

      const all = await list(filter, viewer);
      expect(ids(all)).toEqual(expected);
      expect(all.meta).toEqual({ page: 1, pageSize: 50, total: 5, totalPages: 1 });
      const pages = [];
      for (const page of [1, 2, 3, 4]) pages.push(await list(`${filter}&pageSize=2&page=${page}`, viewer));
      expect(pages.map(ids)).toEqual([expected.slice(0, 2), expected.slice(2, 4), expected.slice(4), []]);
      expect(pages[3]!.meta).toEqual({ page: 4, pageSize: 2, total: 5, totalPages: 3 });
      expect((await list(`${filter}&page=100000&pageSize=100`, viewer)).data).toEqual([]);
    });

    it("says what happened, without the values", async () => {
      const values = { after: JSON.stringify({ reason: "Entered twice" }), request_id: "request-1" };
      const id = await record({ ...values, created_at: "2025-04-01T06:00:00.000Z" }, shop);
      const { data: rows } = await list("from=2025-04-01&to=2025-04-01", viewer);
      expect(rows).toEqual([
        {
          ...{ id, createdAt: "2025-04-01T06:00:00.000Z", userId: shop.userId, action: "sale.cancel" },
          ...{ entityType: "sale", entityId: expect.any(String) },
        },
      ]);
    });

    it("combines all filters", async () => {
      const entity_id = randomUUID();
      const { account } = await p.signIn(shop, "VIEWER");
      const wanted = { user_id: account.id, action: "stock.post", entity_type: "purchase_return", entity_id };
      const created_at = "2025-05-10T06:00:00.000Z";
      const id = await record({ ...wanted, created_at }, shop);
      // Each differs from it in one respect.
      await record({ ...wanted, created_at, user_id: shop.userId }, shop);
      await record({ ...wanted, created_at, user_id: null }, shop);
      await record({ ...wanted, created_at, action: "purchase-return.confirm" }, shop);
      await record({ ...wanted, created_at, entity_type: "sales_return" }, shop);
      await record({ ...wanted, created_at, entity_id: randomUUID() }, shop);
      await record({ ...wanted, created_at: "2025-05-12T06:00:00.000Z" }, shop);
      const filters = {
        ...{ from: "2025-05-09", to: "2025-05-11", userId: account.id, action: "stock.post" },
        ...{ entityType: "purchase_return", entityId: entity_id },
      };
      const found = await list(new URLSearchParams(filters).toString(), viewer);
      expect(ids(found)).toEqual([id]);
      expect(found.meta.total).toBe(1);
      for (const [left, total] of [
        ["userId", 3],
        ["action", 2],
        ["entityId", 2],
      ] as const) {
        const rest = new URLSearchParams(filters);
        rest.delete(left);
        expect({ left, total: (await list(rest.toString(), viewer)).meta.total }).toEqual({ left, total });
      }
      expect((await list("action=sale.never", viewer)).meta.total).toBe(0);
    });

    it("counts days in the time zone of the business", async () => {
      const at = (created_at: string) => record({ action: "sale.confirm", created_at }, shop);
      const days = async (from: string, to: string) =>
        ids(await list(new URLSearchParams({ action: "sale.confirm", from, to }).toString(), viewer));
      // In India, 15 June 2025 is from 18:30 UTC on the 14th until 18:30 UTC on the 15th.
      const before = await at("2025-06-14T18:29:59.999Z");
      const first = await at("2025-06-14T18:30:00.000Z");
      const last = await at("2025-06-15T18:29:59.999Z");
      const after = await at("2025-06-15T18:30:00.000Z");
      expect(await days("2025-06-15", "2025-06-15")).toEqual([last, first]);
      expect(await days("2025-06-14", "2025-06-16")).toEqual([after, last, first, before]);
      expect(await days("2025-06-16", "2025-06-15")).toEqual([]);
      expect(ids(await list("action=sale.confirm&from=2025-06-16", viewer))).toEqual([after]);
      expect(ids(await list("action=sale.confirm&to=2025-06-14", viewer))).toEqual([before]);

      await inNewYork(async () => {
        expect(await days("2025-06-15", "2025-06-15")).toEqual([after, last]);
      });
    });

    it("covers a whole day also when the clocks change", async () => {
      const at = (created_at: string) => record({ action: "sale.update", created_at }, shop);
      const day = async (date: string) => ids(await list(`action=sale.update&from=${date}&to=${date}`, viewer));
      // In New York, 9 March 2025 had 23 hours, and 2 November 25.
      const short = await at("2025-03-10T03:59:59.999Z");
      await at("2025-03-10T04:00:00.000Z");
      const long = await at("2025-11-03T04:59:59.999Z");
      await at("2025-11-03T05:00:00.000Z");
      await inNewYork(async () => {
        expect(await day("2025-03-09")).toEqual([short]);
        expect(await day("2025-11-02")).toEqual([long]);
      });
    });

    it.each([
      ["page=0", "page"],
      ["pageSize=101", "pageSize"],
      ["from=2025-02-30", "from"],
      ["to=yesterday", "to"],
      ["userId=1", "userId"],
      ["action=DROP%20TABLE", "action"],
      ["entityType=sale;", "entityType"],
      ["entityType=sale&entityId=x", "entityId"],
      ["search=gloves", "search"],
      ["sortBy=action", "sortBy"],
    ])("refuses %s", async (query, field) => {
      const { status, code, fields } = refusal(await viewer.get(`${AUDIT_LOGS}?${query}`));
      expect({ status, code, fields: [...new Set(fields)] }).toEqual({
        ...{ status: 400, code: "VALIDATION_FAILED", fields: [field] },
      });
    });

    it("refuses an ID without its entity type, and an ID that is none", async () => {
      const response = await viewer.get(`${AUDIT_LOGS}?entityId=${randomUUID()}`);
      expect(refusal(response)).toEqual({ status: 400, code: "ENTITY_TYPE_REQUIRED", fields: ["entityType"] });
      expect((await viewer.get(`${AUDIT_LOGS}/1`)).status).toBe(400);
    });
  });

  describe("one record", () => {
    it("has the values as they were stored", async () => {
      const values = {
        before: { phone: "+919800000001", places: 0 },
        after: { phone: null, places: 2, list: [{ a: "1.50" }] },
      };
      const stored = { before: JSON.stringify(values.before), after: JSON.stringify(values.after) };
      const entity_id = randomUUID();
      const id = await record({
        ...{ ...stored, entity_id, action: "customer.update", entity_type: "customer", request_id: "request-2" },
        created_at: "2025-07-01T06:00:00.000Z",
      });
      const expected = {
        ...{ id, createdAt: "2025-07-01T06:00:00.000Z", userId: p.shop.userId, action: "customer.update" },
        ...{ entityType: "customer", entityId: entity_id, requestId: "request-2", valuesWithheld: false, ...values },
      };
      // Contact details are shown as stored (AL-07).
      for (const browser of [p.owner, p.admin, auditor]) expect(await get(id, browser)).toEqual(expected);
    });

    it("can come from an operator, without a user, a request or old values", async () => {
      const after = { status: "ACTIVE", reason: "Asked by phone" };
      const operator = { user_id: null, action: "business.reactivate", entity_type: "business" };
      const id = await record({ ...operator, after: JSON.stringify(after) });
      expect(await get(id, auditor)).toMatchObject({ userId: null, requestId: null, before: null, after });
    });
  });

  describe("costs", () => {
    // Appears nowhere else, so any answer that contains it reveals the cost.
    const COST = "83.17";

    /** Owner, admin and roles with the permission see the values. Others learn only that there are some. */
    const expectWithheld = async (id: string) => {
      const [stored] = await p.sql("SELECT before, after FROM audit_logs WHERE id = $1", [id]);
      for (const browser of [p.owner, p.admin, auditorWithCosts]) {
        expect(await get(id, browser)).toMatchObject({ valuesWithheld: false, ...stored });
      }
      const seen = await get(id, auditor);
      expect(Object.keys(seen).sort()).toEqual(
        ["action", "createdAt", "entityId", "entityType", "id", "requestId", "userId", "valuesWithheld"].sort(),
      );
      expect(seen.valuesWithheld).toBe(true);
    };
    const expectShown = async (id: string) => {
      const [stored] = await p.sql("SELECT before, after FROM audit_logs WHERE id = $1", [id]);
      expect(await get(id, auditor)).toMatchObject({ valuesWithheld: false, ...stored });
    };

    it("of goods that were bought, sold and returned stay hidden, and the rest of the sale does not", async () => {
      const productId = await p.product({ gst_rate: "18", selling_price: "118" });
      const bill = await p.confirmedBill({ items: [p.line({ productId, unitPrice: COST })] });
      const items = [{ productId, quantity: "2" }];
      const request = { customerId: await m.customer(), invoiceDate: bill.purchaseDate, items };
      const { id } = data(await p.admin.post("/api/v1/sales", request), 201);
      const sale = data(await p.admin.post(`/api/v1/sales/${id}/confirm`), 200);
      const salesReturn = await m.salesReturn(sale, "1");
      const purchaseReturn = await p.confirmedReturn(bill, "1");

      for (const entityId of [bill.id, sale.id, salesReturn.id, purchaseReturn.id]) {
        const posting = await written(entityId, "stock.post");
        expect(JSON.stringify(posting.after)).toContain(`"unitCost":"${COST}"`);
        await expectWithheld(posting.id);
      }
      await expectWithheld((await written(bill.id, "purchase.create")).id);
      await expectWithheld((await written(purchaseReturn.id, "purchase-return.create")).id);
      for (const action of ["sale.create", "sale.confirm"]) await expectShown((await written(sale.id, action)).id);
      await expectShown((await written(salesReturn.id, "credit-note.create")).id);
    });

    it("of products and stock adjustments stay hidden", async () => {
      const request = {
        ...{ productCode: next("COST"), name: "Gloves", categoryId: p.shop.categoryId, unitId: p.shop.unitId },
        ...{ gstRate: "5", purchasePrice: COST, sellingPrice: "125" },
      };
      const { id } = data(await p.admin.post("/api/v1/products", request), 201);
      await expectWithheld((await written(id, "product.create")).id);
      const stock = { productId: id, adjustmentType: "OPENING_STOCK", reason: null, unitCost: COST, quantity: "1" };
      const adjustment = await p.confirmedAdjustment(stock);
      for (const { id: audit } of await p.audits(adjustment.id)) await expectWithheld(audit as string);
    });

    it("stay hidden when a payment is reversed, whoever paid", async () => {
      const paid = await m.paid(await m.newSupplier(), COST);
      const received = await m.received(await m.customer(), COST);
      for (const { id } of [paid, received]) {
        data(await m.reverse(id), 200);
        await expectWithheld((await written(id, "payment.reverse")).id);
      }
      await expectWithheld((await written(paid.id, "supplier-payment.create")).id);
    });

    it.each([
      ["an unknown entity type", { entity_type: "salary", action: "salary.create" }],
      ["an unknown action", { entity_type: "sale", action: "sale.recalculate" }],
      ["a cost inside a listed action", { entity_type: "sale", action: "sale.update" }],
    ])("stay hidden in %s", async (_what, event) => {
      const after = JSON.stringify({ lines: [{ detail: { unitCost: COST } }] });
      await expectWithheld(await record({ ...event, after }));
    });

    it("appear in no answer to a user without the permission", async () => {
      const { rows } = await p.database.owner.pool.query<{ id: string; values: string | null }>(
        "SELECT id, concat(before::text, after::text) AS values FROM audit_logs WHERE tenant_id = $1",
        [p.shop.tenantId],
      );
      expect(rows.filter(({ values }) => values?.includes(COST)).length).toBeGreaterThan(10);
      for (const { id } of rows) {
        const { text } = await auditor.get(`${AUDIT_LOGS}/${id}`);
        expect(text).not.toMatch(/83\.17|cost|purchasePrice/i);
      }
      for (let page = 1; page <= Math.ceil(rows.length / 100); page++) {
        const { text } = await auditor.get(`${AUDIT_LOGS}?pageSize=100&page=${page}`);
        expect(text).not.toMatch(/83\.17|before|after/);
      }
    });
  });

  it("shows nobody a secret that got into the log", async () => {
    const after = JSON.stringify({ name: "Bank", details: { accountNumber: "123456789012" } });
    const id = await record({ action: "financial-account.update", entity_type: "financial_account", after });
    const response = await p.owner.get(`${AUDIT_LOGS}/${id}`);
    expect(data(response, 200).valuesWithheld).toBe(true);
    expect(response.text).not.toContain("123456789012");
  });

  it("is only read: nothing changes it, and reading leaves no trace", async () => {
    const id = await record();
    const before = await p.state();
    await list("from=2025-01-01&action=sale.cancel");
    await get(id, p.owner);
    await get(id, auditor);
    const url = `${AUDIT_LOGS}/${id}`;
    const attempts = [p.owner.post(AUDIT_LOGS, {}), p.owner.patch(url, {}), p.owner.put(url, {}), p.owner.delete(url)];
    for (const attempt of attempts) expect((await attempt).status).toBe(404);
    expect(await p.state()).toEqual(before);
  });
});
