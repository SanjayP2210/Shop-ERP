import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Account, Browser, createAccount, joinBusiness } from "./accounts.ts";
import { ApplicationDatabase, createApplication } from "./application.ts";
import { databaseUrl } from "./database.ts";
import { type Shop, createShop } from "./fixtures.ts";
import { runSeed } from "./seed.ts";

export interface PartyKind {
  /** Singular; the path, the table and the permissions have the plural. */
  kind: "supplier" | "customer";
  prefix: "SUP" | "CUS";
  types: [string, string];
  /** What staff may do besides viewing, as decided in OQ-03. */
  staffEdits: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows of any table
type Row = Record<string, any>;

export interface PartyContext {
  path: string;
  a: Shop;
  b: Shop;
  database: ApplicationDatabase;
  signIn: (shop: Shop, role: string, permissions?: string[]) => Promise<{ account: Account; browser: Browser }>;
  sql: (text: string, values?: unknown[]) => Promise<{ rows: Row[] }>;
  audits: (shop: Shop) => Promise<Row[]>;
}

const GSTIN = "24AAAAA0000A1Z5";
const NOT_FOUND = randomUUID();
/** Of businesses prepared together, because the seed goes through all that exist each time. */
const BATCH = 40;

/** The rules suppliers and customers have in common, on the real application. `more` adds those of one kind. */
export function describeParties(
  { kind, prefix, types, staffEdits }: PartyKind,
  more?: (c: PartyContext) => void,
): void {
  const plural = `${kind}s`;
  /** What users call one. */
  const noun = kind === "supplier" ? "creditor" : "debtor";
  const PATH = `/api/v1/${plural}`;
  const code = `${kind}Code`;
  const type = `${kind}Type`;
  const required = { name: "Demo Party", [type]: types[0], stateCode: "24" };

  describe(plural, () => {
    const c = { path: PATH } as PartyContext;
    let app: NestExpressApplication;
    let browser: Browser;
    let account: Account;
    const unused: Shop[] = [];

    /** A business with the default roles, and one party that has no GSTIN. */
    const nextShop = async (): Promise<Shop> => {
      if (unused.length === 0) {
        for (let i = 0; i < BATCH; i++) unused.push(await createShop(c.database.owner));
        await runSeed(databaseUrl(c.database.owner.name));
      }
      return unused.pop()!;
    };

    c.sql = (text, values = []) => c.database.owner.pool.query(text, values);
    c.signIn = async (shop, role, permissions) => {
      const person = await createAccount(c.database.owner);
      await joinBusiness(c.database.owner, person.id, shop.tenantId, role, permissions);
      const session = new Browser(app);
      expect((await session.login(person.email)).status).toBe(200);
      return { account: person, browser: session };
    };
    c.audits = async (shop) =>
      (await c.sql("SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at, id", [shop.tenantId])).rows;

    const rows = async (shop: Shop) =>
      (await c.sql(`SELECT * FROM ${plural} WHERE tenant_id = $1 ORDER BY created_at, id`, [shop.tenantId])).rows;
    const partyOf = (shop: Shop) => (kind === "supplier" ? shop.supplierId : shop.customerId);
    const data = (response: { status: number; body: { errors?: unknown; data: Row } }): Row => {
      expect([response.status, response.body.errors]).toEqual([201, undefined]);
      return response.body.data;
    };
    const create = async (values: object = {}, by = browser): Promise<Record<string, string>> => {
      const response = await by.post(PATH, { ...required, ...values });
      expect([response.status, response.body.errors]).toEqual([201, undefined]);
      return response.body.data;
    };
    const names = async (query: string): Promise<string[]> => {
      const { status, body } = await browser.get(`${PATH}?${query}`);
      expect([status, body.meta?.total]).toEqual([200, body.data?.length]);
      return body.data.map(({ name }: { name: string }) => name);
    };

    beforeAll(async () => {
      c.database = await ApplicationDatabase.create();
      app = await createApplication({ DATABASE_URL: c.database.url, TRUST_PROXY_HOPS: "1" });
    });
    afterAll(async () => {
      await app?.close();
      await c.database?.drop();
    });
    beforeEach(async () => {
      c.a = await nextShop();
      c.b = await nextShop();
      ({ account, browser } = await c.signIn(c.a, "BUSINESS_ADMIN"));
    });

    describe("access", () => {
      /** One request to every endpoint, about the party of business a. */
      const statuses = async (by: Browser) => {
        const party = `${PATH}/${partyOf(c.a)}`;
        const responses = [
          await by.get(PATH),
          await by.get(party),
          await by.post(PATH, required),
          await by.patch(party, { notes: "Changed" }),
          await by.post(`${party}/deactivate`),
          await by.post(`${party}/activate`),
        ];
        return responses.map(({ status }) => status);
      };

      it("needs a valid session with a selected business", async () => {
        const stranger = new Browser(app);
        expect(await statuses(stranger)).toEqual([401, 401, 401, 401, 401, 401]);
        stranger.accessToken = `${browser.accessToken}x`;
        expect(await statuses(stranger)).toEqual([401, 401, 401, 401, 401, 401]);

        const { email } = await createAccount(c.database.owner);
        await stranger.login(email);
        expect(await statuses(stranger)).toEqual([403, 403, 403, 403, 403, 403]);
        expect((await stranger.get(PATH)).body.code).toBe("BUSINESS_NOT_SELECTED");
      });

      it("ends with the session, the membership and the business", async () => {
        const closed = [401, 401, 401, 401, 401, 401];
        const expired = await c.signIn(c.a, "BUSINESS_ADMIN");
        await c.sql("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [
          expired.account.id,
        ]);
        expect(await statuses(expired.browser)).toEqual(closed);

        const former = await c.signIn(c.a, "BUSINESS_ADMIN");
        await c.sql("UPDATE business_memberships SET status = 'INACTIVE' WHERE user_id = $1", [former.account.id]);
        expect(await statuses(former.browser)).toEqual([403, 403, 403, 403, 403, 403]);

        await c.sql("UPDATE businesses SET status = 'INACTIVE' WHERE id = $1", [c.a.tenantId]);
        expect(await statuses(browser)).toEqual([403, 403, 403, 403, 403, 403]);
        expect(await rows(c.a)).toHaveLength(1);
      });

      it.each(["BUSINESS_OWNER", "BUSINESS_ADMIN"])("is complete for %s", async (role) => {
        expect(await statuses((await c.signIn(c.a, role)).browser)).toEqual([200, 200, 201, 200, 200, 200]);
      });

      it("of staff is what was decided", async () => {
        const edit = staffEdits ? [201, 200] : [403, 403];
        expect(await statuses((await c.signIn(c.a, "STAFF")).browser)).toEqual([200, 200, ...edit, 403, 403]);
      });

      it.each([
        ["view", [200, 200, 403, 403, 403, 403]],
        ["create", [403, 403, 201, 403, 403, 403]],
        ["update", [403, 403, 403, 200, 403, 403]],
        ["deactivate", [403, 403, 403, 403, 200, 200]],
      ])("needs %s for itself only", async (action, expected) => {
        const other = kind === "supplier" ? "customers" : "suppliers";
        const permitted = await c.signIn(c.a, "SPECIAL", [`${plural}:${action}`]);
        expect(await statuses(permitted.browser)).toEqual(expected);
        const wrong = await c.signIn(c.a, "WRONG", [`${other}:${action}`]);
        expect(await statuses(wrong.browser)).toEqual([403, 403, 403, 403, 403, 403]);
      });
    });

    describe("creating", () => {
      it("saves every field, and who entered it", async () => {
        const values = {
          [code]: "X/1",
          [type]: types[1],
          name: "City Surgicals",
          contactPerson: "Asha Rao",
          phone: "+919876543210",
          alternatePhone: "0281234567",
          email: "city@example.test",
          gstin: GSTIN,
          pan: "AAAAA0000A",
          drugLicenceNumbers: "XX-YYY-20B-000000,XX-YYY-20B-000001,XX-YYY-20B-000002",
          foodLicenceNumber: "10012345678901",
          tradeType: "WHOLESALER",
          stateCode: "24",
          billingAddress: "1 Station Road\nNear the clock tower",
          city: "Rajkot",
          postalCode: "360001",
          country: "IN",
          notes: "Closed on Sundays",
        };
        const deliveries = kind === "supplier" ? { shippingAddress: null } : { shippingAddresses: [] };
        const response = await browser.post(PATH, { ...values, phone: "+91 98765 43210" });
        expect(response.status).toBe(201);
        expect(response.body.meta).toEqual({ warnings: [] });
        expect(response.body.data).toEqual({
          ...values,
          ...deliveries,
          id: expect.any(String),
          status: "ACTIVE",
          createdById: account.id,
          updatedById: account.id,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        const { data } = response.body;
        expect((await browser.get(`${PATH}/${data.id}`)).body.data).toEqual(data);
        expect((await rows(c.a)).at(-1)).toMatchObject({ id: data.id, tenant_id: c.a.tenantId });
        expect(await c.audits(c.a)).toEqual([
          expect.objectContaining({
            action: `${kind}.create`,
            entity_type: kind,
            entity_id: data.id,
            user_id: account.id,
            request_id: response.headers["x-request-id"],
            before: null,
            after: { ...values, ...deliveries, status: "ACTIVE" },
          }),
        ]);
      });

      it("needs only a name, and takes the state from the GSTIN or the business", async () => {
        const plain = data(await browser.post(PATH, { name: "Only a name" }));
        expect(plain).toMatchObject({
          name: "Only a name",
          stateCode: "24",
          [type]: null,
          tradeType: null,
          gstin: null,
        });
        const registered = data(await browser.post(PATH, { name: "From GSTIN", gstin: "27AAAAA0000A1Z5" }));
        expect(registered.stateCode).toBe("27");
        const chosen = data(await browser.post(PATH, { name: "Chosen", gstin: "29AAAAA0000A1Z5", stateCode: "33" }));
        expect(chosen.stateCode).toBe("33");

        await c.sql("UPDATE businesses SET state_code = NULL WHERE id = $1", [c.a.tenantId]);
        const { status, body } = await browser.post(PATH, { name: "Nowhere" });
        expect([status, body.code, body.errors[0].field]).toEqual([400, "STATE_REQUIRED", "stateCode"]);
      });

      it("keeps several drug licence numbers in one field, in one form", async () => {
        const typed = " XX-YYY-20B-000000 ,XX-YYY-20B-000001,, XX-YYY-20B-000000,";
        const party = await create({ drugLicenceNumbers: typed });
        expect(party.drugLicenceNumbers).toBe("XX-YYY-20B-000000,XX-YYY-20B-000001");
        const cleared = await browser.patch(`${PATH}/${party.id}`, { drugLicenceNumbers: null, tradeType: "RETAILER" });
        expect(cleared.body.data).toMatchObject({ drugLicenceNumbers: null, tradeType: "RETAILER" });
      });

      it.each([
        [
          "drugLicenceNumbers",
          [
            "",
            " , ",
            "20B<1>",
            "A".repeat(51),
            ["20B-1"],
            Array(60)
              .fill("1234567890")
              .map((n, i) => n + i)
              .join(","),
          ],
        ],
        ["pan", ["AAAAA0000", "aaaaa0000a", "AAAA00000A", ""]],
        ["foodLicenceNumber", ["1001234567890", "100123456789012", "1001234567890A"]],
        ["tradeType", ["DISTRIBUTOR", "wholesaler", ""]],
      ])("refuses a wrong %s", async (field, values) => {
        for (const value of values as unknown[]) {
          const { status, body } = await browser.post(PATH, { ...required, [field]: value });
          expect([value, status, body.errors?.map((e: { field: string }) => e.field)]).toEqual([value, 400, [field]]);
        }
        expect(await rows(c.a)).toHaveLength(1);
      });

      it("can be filtered by trade type", async () => {
        await create({ name: "Big", tradeType: "WHOLESALER" });
        await create({ name: "Small", tradeType: "RETAILER" });
        expect(await names("tradeType=RETAILER")).toEqual(["Small"]);
      });

      it("takes a kind that earlier versions asked for", async () => {
        const party = await create();
        expect(party).toMatchObject({ gstin: null, phone: null, email: null, country: null, status: "ACTIVE" });
        const [audit] = await c.audits(c.a);
        expect(audit!.after).toMatchObject({ ...required, [code]: party[code], gstin: null, status: "ACTIVE" });
      });

      it("names every invalid field, and saves nothing", async () => {
        const invalid = { name: " ", [type]: "OTHER", phone: "x", email: "x", gstin: "x" };
        const { status, body } = await browser.post(PATH, invalid);
        expect([status, body.code]).toEqual([400, "VALIDATION_FAILED"]);
        expect(new Set(body.errors.map(({ field }: { field: string }) => field))).toEqual(
          new Set(["name", type, "phone", "email", "gstin"]),
        );
        expect(await rows(c.a)).toHaveLength(1);
        expect(await c.audits(c.a)).toEqual([]);
      });

      it("numbers parties without a code, and skips codes in use", async () => {
        // The party of the fixture is the first.
        expect((await create())[code]).toBe(`${prefix}-0002`);
        await create({ [code]: `${prefix}-0004` });
        await create({ [code]: `${prefix}-0005` });
        expect((await create())[code]).toBe(`${prefix}-0006`);
        await create({ [code]: `${prefix}-99999999999999` });
        expect((await create())[code]).toBe(`${prefix}-0007`);
        const other = await c.signIn(c.b, "BUSINESS_ADMIN");
        expect((await create({}, other.browser))[code]).toBe(`${prefix}-0002`);
      });

      it("gives each its own code when many are created at once", async () => {
        const parties = await Promise.all(Array.from({ length: 8 }, () => create()));
        expect(new Set(parties.map((party) => party[code])).size).toBe(8);
      });

      it.each([
        ["code", code, "X-1", `${kind.toUpperCase()}_CODE_EXISTS`],
        ["GSTIN", "gstin", GSTIN, `${kind.toUpperCase()}_GSTIN_EXISTS`],
      ])("rejects a %s that is in use, also by an inactive one", async (what, field, value, error) => {
        const first = await create({ [field]: value });
        const before = [await rows(c.a), await c.audits(c.a)];
        const { status, body } = await browser.post(PATH, { ...required, [field]: value });
        expect([status, body.code]).toEqual([409, error]);
        expect(body.errors).toEqual([
          { field, message: `Another ${noun}, possibly an inactive one, has this ${what}` },
        ]);
        expect(JSON.stringify(body)).not.toMatch(/prisma|constraint|tenant/i);
        expect([await rows(c.a), await c.audits(c.a)]).toEqual(before);

        await browser.post(`${PATH}/${first.id}/deactivate`);
        expect((await browser.post(PATH, { ...required, [field]: value })).status).toBe(409);
      });

      it("lets only one of two requests at once have a GSTIN", async () => {
        const responses = await Promise.all([1, 2, 3].map(() => browser.post(PATH, { ...required, gstin: GSTIN })));
        expect(responses.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
      });

      it("lets another business use the same code and GSTIN", async () => {
        const values = { [code]: "X-1", gstin: GSTIN };
        await create(values);
        const other = await c.signIn(c.b, "BUSINESS_ADMIN");
        const response = await other.browser.post(PATH, { ...required, ...values, phone: "9876543210" });
        expect([response.status, response.body.meta]).toEqual([201, { warnings: [] }]);
      });

      it("allows the same name and phone number, with a warning", async () => {
        await create({ name: "City 100%", phone: "9876543210" });
        const same = { ...required, name: "CITY 100%", phone: "98765 43210" };
        const { status, body } = await browser.post(PATH, same);
        expect(status).toBe(201);
        expect(body.meta.warnings).toEqual([
          { field: "name", message: `Another ${noun} has this name` },
          { field: "phone", message: `Another ${noun} has this phone number` },
        ]);
        // As a pattern, the first name would match this one.
        await create({ name: "City 100 beds" });
        expect((await browser.post(PATH, { ...required, name: "City%" })).body.meta.warnings).toEqual([]);
      });
    });

    describe("changing", () => {
      it("saves the given fields only, and audits what changed", async () => {
        const party = await create({ phone: "9876543210", city: "Rajkot", notes: "Old" });
        const response = await browser.patch(`${PATH}/${party.id}`, { name: "New Name", city: "Rajkot", notes: null });
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual({
          ...party,
          name: "New Name",
          notes: null,
          updatedById: account.id,
          updatedAt: expect.any(String),
        });
        expect((await c.audits(c.a)).slice(1)).toEqual([
          expect.objectContaining({
            action: `${kind}.update`,
            entity_type: kind,
            entity_id: party.id,
            user_id: account.id,
            before: { name: "Demo Party", notes: "Old" },
            after: { name: "New Name", notes: null },
          }),
        ]);
      });

      it("does not audit a request that changes nothing", async () => {
        const party = await create();
        for (const body of [{}, { name: party.name }, { phone: null }]) {
          const response = await browser.patch(`${PATH}/${party.id}`, body);
          expect([response.status, response.body.data]).toEqual([200, party]);
        }
        expect(await c.audits(c.a)).toHaveLength(1);
      });

      it("warns about a name only when it changes", async () => {
        await create({ name: "Same" });
        const party = await create({ name: "Other" });
        const change = async (body: object) => (await browser.patch(`${PATH}/${party.id}`, body)).body.meta.warnings;
        expect(await change({ name: "same" })).toEqual([{ field: "name", message: `Another ${noun} has this name` }]);
        expect(await change({ notes: "x" })).toEqual([]);
      });

      it("rejects a code or GSTIN of another party", async () => {
        await create({ [code]: "X-1", gstin: GSTIN });
        const party = await create();
        for (const [body, error] of [
          [{ [code]: "X-1", name: "Changed" }, `${kind.toUpperCase()}_CODE_EXISTS`],
          [{ gstin: GSTIN, name: "Changed" }, `${kind.toUpperCase()}_GSTIN_EXISTS`],
        ] as const) {
          const response = await browser.patch(`${PATH}/${party.id}`, body);
          expect([response.status, response.body.code]).toEqual([409, error]);
        }
        expect((await browser.get(`${PATH}/${party.id}`)).body.data).toEqual(party);
        expect(await c.audits(c.a)).toHaveLength(2);
      });

      it("records every one of several changes at once with the value it replaced", async () => {
        const party = await create({ notes: "0" });
        const values = ["1", "2", "3", "4", "5"];
        await Promise.all(values.map((notes) => browser.patch(`${PATH}/${party.id}`, { notes }).expect(200)));
        const changes = (await c.audits(c.a)).slice(1).map(({ before, after }) => [before.notes, after.notes]);
        // Each value was replaced once, except the last one.
        const { notes: last } = (await browser.get(`${PATH}/${party.id}`)).body.data;
        expect(changes.map(([, after]) => after).sort()).toEqual(values);
        expect([...changes.map(([before]) => before), last].sort()).toEqual(["0", ...values]);
      });
    });

    describe("status", () => {
      const setStatus = (id: string, action: string) => browser.post(`${PATH}/${id}/${action}`);

      it("is changed without deleting anything, and audited once", async () => {
        const party = await create({ notes: "Kept" });
        for (const action of ["deactivate", "deactivate", "activate", "activate"]) {
          const status = action === "activate" ? "ACTIVE" : "INACTIVE";
          const response = await setStatus(party.id!, action);
          expect([response.status, response.body.data]).toEqual([
            200,
            { ...party, status, updatedById: account.id, updatedAt: expect.any(String) },
          ]);
        }
        expect((await c.audits(c.a)).slice(1)).toEqual([
          expect.objectContaining({
            action: `${kind}.deactivate`,
            before: { status: "ACTIVE" },
            after: { status: "INACTIVE" },
          }),
          expect.objectContaining({
            action: `${kind}.activate`,
            before: { status: "INACTIVE" },
            after: { status: "ACTIVE" },
          }),
        ]);
      });

      it("is visible, can be filtered, and does not prevent corrections", async () => {
        const party = await create({ name: "Closed" });
        await setStatus(party.id!, "deactivate");
        expect(await names("status=INACTIVE")).toEqual(["Closed"]);
        expect(await names("status=ACTIVE")).not.toContain("Closed");
        expect(await names("search=closed")).toEqual(["Closed"]);
        const { body } = await browser.patch(`${PATH}/${party.id}`, { notes: "Moved away" });
        expect(body.data).toMatchObject({ status: "INACTIVE", notes: "Moved away" });
      });

      it("cannot be set in another way, and nothing can be deleted", async () => {
        const party = await create();
        expect((await browser.patch(`${PATH}/${party.id}`, { status: "INACTIVE" })).status).toBe(400);
        const deletion = browser.http.delete(`${PATH}/${party.id}`);
        expect((await deletion.set("Authorization", `Bearer ${browser.accessToken}`)).status).toBe(404);
        expect((await browser.get(`${PATH}/${party.id}`)).body.data).toEqual(party);
      });
    });

    describe("listing", () => {
      beforeEach(async () => {
        await create({
          name: "Alpha 100%",
          [code]: "A-1",
          contactPerson: "Meera_Shah",
          phone: "+91 98765 43210",
          gstin: GSTIN,
        });
        await create({ name: "Beta", [code]: "C-9", [type]: types[1], stateCode: "27", alternatePhone: "0281 234567" });
        await create({ name: "Gamma", [code]: "B-5", stateCode: "27", notes: "alpha" });
      });

      it.each([
        ["alpha", ["Alpha 100%"]],
        ["c-9", ["Beta"]],
        ["MEERA", ["Alpha 100%"]],
        ["98765 43210", ["Alpha 100%"]],
        ["98765-432", ["Alpha 100%"]],
        ["0281", ["Beta"]],
        ["0000a1z", ["Alpha 100%"]],
        ["  gam ", ["Gamma"]],
        ["%", ["Alpha 100%"]],
        ["_", ["Alpha 100%"]],
        ["\\", []],
        ["-", ["Beta", "Gamma", "Alpha 100%", `Test ${kind[0]!.toUpperCase()}${kind.slice(1)}`]],
        ["' OR 1=1 --", []],
        ["nobody", []],
      ])("finds %j", async (search, expected) => {
        expect((await names(`search=${encodeURIComponent(search)}`)).sort()).toEqual([...expected].sort());
      });

      it("ignores an empty search", async () => {
        expect(await names("search=")).toHaveLength(4);
      });

      it("combines filters with the search", async () => {
        expect(await names("stateCode=27")).toEqual(["Beta", "Gamma"]);
        expect(await names(`stateCode=27&${type}=${types[1]}`)).toEqual(["Beta"]);
        expect(await names("stateCode=27&search=alpha")).toEqual([]);
      });

      it("sorts by the allowed fields", async () => {
        const [first] = await names("");
        expect(first).toBe("Alpha 100%");
        expect((await names("sortOrder=desc")).slice(-1)).toEqual(["Alpha 100%"]);
        expect(await names(`sortBy=${code}&stateCode=27`)).toEqual(["Gamma", "Beta"]);
        for (const field of ["createdAt", "updatedAt"]) {
          const latest = await names(`sortBy=${field}&sortOrder=desc`);
          expect(latest.slice(0, 3)).toEqual(["Gamma", "Beta", "Alpha 100%"]);
        }
        for (const field of ["gstin", "tenantId", "createdBy", "constructor"]) {
          expect((await browser.get(`${PATH}?sortBy=${field}`)).status).toBe(400);
        }
      });

      it("returns pages that do not overlap", async () => {
        // With equal names only the ID decides the order.
        for (let i = 0; i < 3; i++) await create({ name: "Beta" });
        const all = (await browser.get(PATH)).body;
        expect(all.meta).toEqual({ page: 1, pageSize: 50, total: 7 });
        const pages = await Promise.all([1, 2, 3, 4].map((page) => browser.get(`${PATH}?page=${page}&pageSize=3`)));
        expect(pages.map(({ body }) => body.data.length)).toEqual([3, 3, 1, 0]);
        expect(pages.map(({ body }) => body.meta.total)).toEqual([7, 7, 7, 7]);
        expect(pages.flatMap(({ body }) => body.data)).toEqual(all.data);
        expect((await browser.get(`${PATH}?pageSize=101`)).status).toBe(400);
      });
    });

    describe("another business", () => {
      it("is hidden and protected", async () => {
        const foreign = partyOf(c.b);
        await c.sql(`UPDATE ${plural} SET name = 'Foreign Secret', gstin = $2 WHERE id = $1`, [foreign, GSTIN]);
        const before = await rows(c.b);
        /** Every answer about an ID, without what differs between any two requests. */
        const answers = async (id: string) => {
          const responses = [
            await browser.get(`${PATH}/${id}`),
            await browser.get(`${PATH}/${id}?tenantId=${c.b.tenantId}`).set("X-Tenant-Id", c.b.tenantId),
            await browser.patch(`${PATH}/${id}`, { name: "Taken" }),
            await browser.patch(`${PATH}/${id}`, {}),
            await browser.post(`${PATH}/${id}/deactivate`),
            await browser.post(`${PATH}/${id}/activate`),
          ];
          return responses.map(({ status, body }) => [status, body.code, body.message]);
        };
        const unknown = await answers(NOT_FOUND);
        expect(unknown).toEqual(Array(6).fill([404, `${kind.toUpperCase()}_NOT_FOUND`, expect.any(String)]));
        expect(await answers(foreign)).toEqual(unknown);

        for (const query of ["", "search=Foreign", `search=${GSTIN}`, "status=ACTIVE", "stateCode=24"]) {
          const { body } = await browser.get(`${PATH}?${query}`);
          expect(JSON.stringify(body)).not.toMatch(/Foreign|24AAAAA/);
          expect(body.meta.total).toBe(query.startsWith("search") ? 0 : 1);
        }
        expect(await rows(c.b)).toEqual(before);
        expect(await c.audits(c.b)).toEqual([]);
      });

      it("cannot be named in a request", async () => {
        for (const field of ["tenantId", "businessId", "tenant"]) {
          expect((await browser.get(`${PATH}?${field}=${c.b.tenantId}`)).status).toBe(400);
          expect((await browser.post(PATH, { ...required, [field]: c.b.tenantId })).status).toBe(400);
          expect((await browser.patch(`${PATH}/${partyOf(c.a)}`, { [field]: c.b.tenantId })).status).toBe(400);
        }
        const { body } = await browser.post(PATH, required).set("X-Tenant-Id", c.b.tenantId);
        expect((await rows(c.a)).map(({ id }) => id)).toContain(body.data.id);
        expect(await rows(c.b)).toHaveLength(1);
      });

      it("opens only after the user has selected it", async () => {
        const party = await create();
        await joinBusiness(c.database.owner, account.id, c.b.tenantId, "BUSINESS_ADMIN");
        expect((await browser.select(c.b.tenantId)).status).toBe(200);
        expect((await browser.get(`${PATH}/${party.id}`)).status).toBe(404);
        expect((await browser.get(PATH)).body.data.map(({ id }: { id: string }) => id)).toEqual([partyOf(c.b)]);
      });
    });

    it("rejects an ID that is none", async () => {
      expect((await browser.get(`${PATH}/1`)).status).toBe(400);
      expect((await browser.patch(`${PATH}/1`, {})).status).toBe(400);
      expect((await browser.post(`${PATH}/1/activate`)).status).toBe(400);
    });

    more?.(c);
  });
}
