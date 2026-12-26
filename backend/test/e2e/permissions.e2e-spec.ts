import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { Controller, Get } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type PermissionCode, Permissions } from "../../src/modules/access/index.ts";
import { PERMISSIONS } from "../../src/modules/access/permission-catalogue.ts";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { databaseUrl } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";
import { runSeed } from "../support/seed.ts";

const CODES = Object.keys(PERMISSIONS) as PermissionCode[];
const path = (code: string) => code.replace(":", "/");

/** One route for each permission, because the modules that will use them do not exist yet. */
@Controller("can")
class PermissionProbeController {}
for (const code of CODES) {
  const descriptor = { value: () => code, configurable: true, writable: true };
  Object.defineProperty(PermissionProbeController.prototype, code, descriptor);
  Get(path(code))(PermissionProbeController.prototype, code, descriptor);
  Permissions([code])(PermissionProbeController.prototype, code, descriptor);
}

// Written out from the decision of 2026-12-24 instead of taken from the catalogue.
const OWNER_ONLY = [
  "business:deactivate",
  "ownership:backdate",
  "ownership:manage-owners",
  "ownership:manage-settings",
  "ownership:transfer",
];
const STAFF = [
  "categories:view",
  "customer-ledgers:view",
  "customer-receipts:create",
  "customers:create",
  "customers:update",
  "customers:view",
  "dispatches:create",
  "dispatches:view",
  "inventory:view",
  "products:view",
  "purchases:view",
  "reports:view-operational",
  "sales:confirm",
  "sales:create",
  "sales:update",
  "sales:view",
  "supplier-ledgers:view",
  "suppliers:view",
];
const NOT_FOR_STAFF: [string, PermissionCode[]][] = [
  ["manage users or roles", ["users:create", "users:update", "users:deactivate", "roles:manage"]],
  ["change product prices", ["products:update-prices", "products:update"]],
  ["create or modify purchases", ["purchases:create", "purchases:update", "purchases:confirm", "purchases:cancel"]],
  ["modify inventory", ["inventory:adjust"]],
  ["process refunds", ["refunds:create"]],
  ["process supplier payments", ["supplier-payments:create"]],
  [
    "create or approve returns",
    ["sales-returns:create", "sales-returns:confirm", "purchase-returns:create", "purchase-returns:confirm"],
  ],
  [
    "delete, cancel or reverse transactions",
    [
      "sales:delete-draft",
      "purchases:delete-draft",
      "sales:cancel",
      "dispatches:cancel",
      "payments:reverse",
      "opening-balances:reverse",
    ],
  ],
  ["authorize exceptional discounts", ["sales:authorize-discount"]],
  ["modify business settings", ["business:update", "settings:update"]],
  ["access audit logs", ["audit-logs:view"]],
  [
    "manage cash, bank accounts or expenses",
    [
      "financial-accounts:view",
      "financial-accounts:manage",
      "account-transactions:create",
      "account-transactions:reverse",
      "expenses:view",
      "expenses:create",
      "expenses:reverse",
      "expense-categories:manage",
    ],
  ],
  ["see cost, margin or financial reports", ["inventory:view-cost", "reports:view-financial"]],
];

describe("permissions of the default roles", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let shop: Shop;
  let account: Account;
  let browser: Browser;
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);

  const signIn = async (role: string, business = shop) => {
    await joinBusiness(database.owner, account.id, business.tenantId, role);
    await browser.login(account.email);
  };
  const status = async (code: string) => (await browser.get(`/api/v1/can/${path(code)}`)).status;
  /** What the API really allows, by trying every permission. */
  const allowed = async () => {
    const results = await Promise.all(CODES.map(async (code) => [code, await status(code)] as const));
    expect(results.filter(([, result]) => result !== 200 && result !== 403)).toEqual([]);
    return results.filter(([, result]) => result === 200).map(([code]) => code);
  };
  const assign = (role: string, permission: string) =>
    sql(
      `INSERT INTO role_permissions (id, tenant_id, role_id, permission_id)
       SELECT gen_random_uuid(), r.tenant_id, r.id, p.id FROM roles r, permissions p
       WHERE r.tenant_id = $1 AND r.code = $2 AND p.code = $3`,
      [shop.tenantId, role, permission],
    );

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication(
      { DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" },
      { controllers: [PermissionProbeController] },
    );
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    shop = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
    account = await createAccount(database.owner);
    browser = new Browser(app);
  });

  it("allow the owner everything", async () => {
    await signIn("BUSINESS_OWNER");
    expect(await allowed()).toEqual(CODES);
  });

  it("allow the admin everything except ownership", async () => {
    await signIn("BUSINESS_ADMIN");
    const permitted = await allowed();
    expect(CODES.filter((code) => !permitted.includes(code)).sort()).toEqual(OWNER_ONLY);
  });

  it("allow staff exactly what was decided", async () => {
    await signIn("STAFF");
    expect((await allowed()).sort()).toEqual(STAFF);
    const { body } = await browser.get("/api/v1/auth/me");
    expect(body.data.memberships[0].permissions).toEqual(STAFF);
  });

  it.each<[string, PermissionCode]>([
    ["create sales", "sales:create"],
    ["edit draft sales", "sales:update"],
    ["confirm sales", "sales:confirm"],
    ["view sales and their invoices", "sales:view"],
    ["record what a customer pays", "customer-receipts:create"],
  ])("let staff %s", async (_, code) => {
    await signIn("STAFF");
    expect(await status(code)).toBe(200);
  });

  it("do not let staff do what was ruled out", async () => {
    await signIn("STAFF");
    for (const [what, codes] of NOT_FOR_STAFF) {
      expect([what, await Promise.all(codes.map(status))]).toEqual([what, codes.map(() => 403)]);
    }
  });

  it.each(["BUSINESS_ADMIN", "STAFF"])("reserve ownership even if it is assigned to %s", async (role) => {
    for (const code of OWNER_ONLY) await assign(role, code);
    await signIn(role);
    for (const code of OWNER_ONLY) expect([code, await status(code)]).toEqual([code, 403]);
    const { body } = await browser.get("/api/v1/auth/me");
    expect(body.data.memberships[0].permissions).not.toEqual(expect.arrayContaining([OWNER_ONLY[0]]));
  });

  it("deny everything to a role without permissions", async () => {
    await signIn("TRAINEE");
    expect(await allowed()).toEqual([]);
  });

  it("deny a missing permission to everyone, including the owner", async () => {
    await sql(
      `DELETE FROM role_permissions rp USING permissions p
       WHERE p.id = rp.permission_id AND rp.tenant_id = $1 AND p.code = 'sales:view'`,
      [shop.tenantId],
    );
    await signIn("BUSINESS_OWNER");
    expect(await status("sales:view")).toBe(403);
    expect(await status("sales:create")).toBe(200);
  });

  it("can differ between businesses", async () => {
    const other = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
    await assign("STAFF", "sales:cancel");
    await signIn("STAFF");
    expect(await status("sales:cancel")).toBe(200);

    account = await createAccount(database.owner);
    await signIn("STAFF", other);
    expect(await status("sales:cancel")).toBe(403);
    expect((await allowed()).sort()).toEqual(STAFF);
  });
});
