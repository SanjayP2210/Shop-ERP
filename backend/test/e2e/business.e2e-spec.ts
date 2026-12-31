import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { databaseUrl } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";
import { overlapping } from "../support/overlap.ts";
import { runSeed } from "../support/seed.ts";

const BUSINESS = "/api/v1/business";
const SETTINGS = `${BUSINESS}/settings`;
const DEACTIVATE = `${BUSINESS}/deactivate`;

describe("business", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let a: Shop;
  let b: Shop;
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);

  /** A signed-in user with the seeded permissions of a role. */
  const signIn = async (shop: Shop, role: string): Promise<{ account: Account; browser: Browser }> => {
    const account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, shop.tenantId, role);
    const browser = new Browser(app);
    expect((await browser.login(account.email)).status).toBe(200);
    return { account, browser };
  };
  const row = async (shop: Shop) => (await sql("SELECT * FROM businesses WHERE id = $1", [shop.tenantId])).rows[0];
  const audits = async (shop: Shop) =>
    (await sql("SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at, id", [shop.tenantId])).rows;

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    a = await createShop(database.owner);
    b = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
  });

  it("needs a signed-in user with a selected business", async () => {
    const stranger = new Browser(app);
    for (const path of [BUSINESS, SETTINGS]) {
      expect((await stranger.http.get(path)).status).toBe(401);
      expect((await stranger.http.patch(path).send({})).status).toBe(401);
    }
    expect((await stranger.http.post(DEACTIVATE)).status).toBe(401);

    const account = await createAccount(database.owner);
    await stranger.login(account.email);
    expect((await stranger.get(BUSINESS)).body.code).toBe("BUSINESS_NOT_SELECTED");
  });

  it("returns the profile and settings of the selected business", async () => {
    const { browser } = await signIn(a, "BUSINESS_ADMIN");
    const profile = await browser.get(BUSINESS);
    expect(profile.status).toBe(200);
    expect(profile.body.data).toEqual({
      id: a.tenantId,
      code: expect.any(String),
      name: "Test Business",
      ownerName: null,
      gstin: null,
      isCompositionTaxpayer: false,
      pan: null,
      drugLicenceNumbers: null,
      stateCode: "24",
      email: null,
      phone: null,
      address: null,
      status: "ACTIVE",
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect((await browser.get(SETTINGS)).body.data).toEqual({
      timezone: "Asia/Kolkata",
      currency: "INR",
      salesPricesIncludeTax: true,
    });
  });

  it("changes the given fields only, and audits what changed", async () => {
    const { account, browser } = await signIn(a, "BUSINESS_ADMIN");
    const response = await browser.patch(BUSINESS, { name: "New Name", phone: "+91 98765 43210", stateCode: "24" });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ name: "New Name", phone: "+91 98765 43210", stateCode: "24" });

    expect((await browser.patch(SETTINGS, { timezone: "Asia/Dubai" })).body.data).toEqual({
      timezone: "Asia/Dubai",
      currency: "INR",
      salesPricesIncludeTax: true,
    });

    const [profile, settings, ...rest] = await audits(a);
    expect(profile).toMatchObject({
      user_id: account.id,
      action: "business.update",
      entity_type: "business",
      entity_id: a.tenantId,
      before: { name: "Test Business", phone: null },
      after: { name: "New Name", phone: "+91 98765 43210" },
      request_id: response.headers["x-request-id"],
    });
    expect(settings).toMatchObject({ action: "business.update-settings", after: { timezone: "Asia/Dubai" } });
    expect(rest).toEqual([]);
  });

  it("does not audit a request that changes nothing", async () => {
    const { browser } = await signIn(a, "BUSINESS_ADMIN");
    expect((await browser.patch(BUSINESS, { name: "Test Business" })).status).toBe(200);
    expect((await browser.patch(BUSINESS, {})).status).toBe(200);
    expect(await audits(a)).toEqual([]);
  });

  it("does not save a change that waited for the deactivation", async () => {
    const { browser } = await signIn(a, "BUSINESS_OWNER");
    const responses = await overlapping(database.owner, a.tenantId, [
      () => browser.post(DEACTIVATE),
      () => browser.patch(BUSINESS, { name: "Too late" }),
      () => browser.patch(SETTINGS, { timezone: "UTC" }),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([200, 403, 403]);
    expect(await row(a)).toMatchObject({ status: "INACTIVE", name: "Test Business", timezone: "Asia/Kolkata" });
    expect(await audits(a)).toHaveLength(1);
  });

  it("is closed to staff", async () => {
    const { browser } = await signIn(a, "STAFF");
    const before = await row(a);
    const responses = [
      await browser.get(BUSINESS),
      await browser.patch(BUSINESS, { name: "Mine" }),
      await browser.get(SETTINGS),
      await browser.patch(SETTINGS, { timezone: "UTC" }),
      await browser.post(DEACTIVATE),
    ];
    expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403]);
    expect(await row(a)).toEqual(before);
  });

  it("cannot be redirected to another business", async () => {
    const { browser } = await signIn(a, "BUSINESS_OWNER");
    const before = await row(b);

    const read = await browser
      .get(`${BUSINESS}?tenantId=${b.tenantId}&businessId=${b.tenantId}`)
      .set("X-Tenant-Id", b.tenantId);
    expect(read.body.data.id).toBe(a.tenantId);
    expect((await browser.get(`${BUSINESS}/${b.tenantId}`)).status).toBe(404);
    for (const field of ["id", "tenantId", "businessId"]) {
      expect((await browser.patch(BUSINESS, { name: "Taken", [field]: b.tenantId })).status).toBe(400);
    }
    for (const field of ["tenantId", "businessId"]) {
      expect((await browser.patch(SETTINGS, { timezone: "UTC", [field]: b.tenantId })).status).toBe(400);
      expect((await browser.post(DEACTIVATE, { [field]: b.tenantId })).status).toBe(400);
    }
    expect((await row(a)).status).toBe("ACTIVE");
    await browser.patch(`${BUSINESS}?businessId=${b.tenantId}`, { name: "Renamed" }).set("X-Tenant-Id", b.tenantId);

    expect((await row(a)).name).toBe("Renamed");
    expect(await row(b)).toEqual(before);
    expect(await audits(b)).toEqual([]);
  });

  it("is deactivated only by an owner, which ends all access and keeps the data", async () => {
    const admin = await signIn(a, "BUSINESS_ADMIN");
    const owner = await signIn(a, "BUSINESS_OWNER");
    const staff = await signIn(a, "STAFF");
    expect((await admin.browser.post(DEACTIVATE)).status).toBe(403);
    expect((await row(a)).status).toBe("ACTIVE");

    expect((await owner.browser.post(DEACTIVATE)).status).toBe(200);
    for (const { browser } of [owner, admin, staff]) {
      expect((await browser.get(BUSINESS)).body.code).toBe("BUSINESS_NOT_SELECTED");
      expect((await browser.get(`${BUSINESS}/members`)).body.code).toBe("BUSINESS_NOT_SELECTED");
      expect((await browser.select(a.tenantId)).body.code).toBe("BUSINESS_ACCESS_DENIED");
    }

    expect((await row(a)).status).toBe("INACTIVE");
    expect((await sql("SELECT 1 FROM products WHERE tenant_id = $1", [a.tenantId])).rowCount).toBe(1);
    expect(await audits(a)).toMatchObject([
      { action: "business.deactivate", before: { status: "ACTIVE" }, after: { status: "INACTIVE" } },
    ]);
    const other = await signIn(b, "BUSINESS_OWNER");
    expect((await other.browser.get(BUSINESS)).status).toBe(200);
  });

  describe("reactivation by an operator", () => {
    /** The real command, with the restricted role of the application. */
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", "scripts/reactivate-business.ts", ...args], {
        env: { ...process.env, DATABASE_URL: database.url },
        encoding: "utf8",
      });
    const code = async (shop: Shop): Promise<string> => (await row(shop)).code;

    it("restores everybody's access and is audited, without touching another business", async () => {
      const owner = await signIn(a, "BUSINESS_OWNER");
      const staff = await signIn(a, "STAFF");
      await sql("UPDATE businesses SET status = 'INACTIVE' WHERE id = $1", [b.tenantId]);
      expect((await owner.browser.post(DEACTIVATE)).status).toBe(200);
      // Nobody can do it through the API.
      for (const { browser } of [owner, staff]) {
        expect((await browser.patch(BUSINESS, { status: "ACTIVE" })).status).toBe(403);
      }

      const result = run(await code(a), "Asked for by the owner, deactivated by mistake");
      expect(result.stderr).toBe("");
      expect(result).toMatchObject({ status: 0, stdout: "Test Business is active again.\n" });

      expect((await owner.browser.get(BUSINESS)).body.data).toMatchObject({ id: a.tenantId, status: "ACTIVE" });
      expect((await staff.browser.select(a.tenantId)).status).toBe(200);
      expect(await audits(a)).toMatchObject([
        { action: "business.deactivate", user_id: owner.account.id },
        {
          action: "business.reactivate",
          user_id: null,
          entity_type: "business",
          entity_id: a.tenantId,
          before: { status: "INACTIVE" },
          after: { status: "ACTIVE", reason: "Asked for by the owner, deactivated by mistake" },
        },
      ]);
      expect((await row(b)).status).toBe("INACTIVE");
      expect(await audits(b)).toEqual([]);
    });

    it("does not lift a suspension by the platform", async () => {
      const owner = await signIn(a, "BUSINESS_OWNER");
      await sql("UPDATE businesses SET status = 'SUSPENDED', status_before_suspension = 'ACTIVE' WHERE id = $1", [
        a.tenantId,
      ]);
      // Everybody is refused at once, as in a closed business.
      expect((await owner.browser.get(BUSINESS)).body.code).toBe("BUSINESS_NOT_SELECTED");
      expect((await owner.browser.select(a.tenantId)).body.code).toBe("BUSINESS_ACCESS_DENIED");

      const result = run(await code(a), "Asked for by the owner");
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("is suspended by the platform");
      expect(await row(a)).toMatchObject({ status: "SUSPENDED", status_before_suspension: "ACTIVE" });
      expect(await audits(a)).toEqual([]);
    });

    it("changes nothing for an active or unknown business, or without a reason", async () => {
      const active = await code(a);
      expect(run(active, "Not needed")).toMatchObject({ status: 0, stdout: expect.stringContaining("active already") });
      await sql("UPDATE businesses SET status = 'INACTIVE' WHERE id = $1", [a.tenantId]);
      for (const args of [["NO-SUCH-CODE", "Reason"], [active], [active, " "]]) expect(run(...args).status).toBe(1);
      expect((await row(a)).status).toBe("INACTIVE");
      expect(await audits(a)).toEqual([]);
    });
  });
});
