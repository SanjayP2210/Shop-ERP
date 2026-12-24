import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { Controller, Get, Param } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { runInRequestContext } from "../../src/common/context/request-context.ts";
import { DatabaseService } from "../../src/database/database.service.ts";
import { TenantDatabase } from "../../src/database/tenant-database.ts";
import { AuthenticatedOnly, Permissions, Roles } from "../../src/modules/access/index.ts";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { type Shop, createShop } from "../support/fixtures.ts";

/** Stands in for a business module, which does not exist yet. */
@Controller("probe")
class ProbeController {
  constructor(private readonly database: TenantDatabase) {}

  /** Deliberately without a tenant filter, so that only Row-Level Security separates the businesses. */
  @Permissions(["products:view"])
  @Get("products")
  products() {
    return this.database.run(async (tx, scope) => {
      await tx.$executeRaw`SELECT pg_sleep(0.01)`;
      const rows = await tx.product.findMany({ select: { id: true, tenantId: true } });
      return { rows, scope };
    });
  }

  @Permissions(["products:view"])
  @Get("products/:id")
  product(@Param("id") id: string) {
    return this.database.run((tx, { tenantId }) => tx.product.findFirst({ where: { tenantId, id } }));
  }

  @Roles(["BUSINESS_OWNER", "BUSINESS_ADMIN"])
  @Get("administration")
  administration() {
    return "ok";
  }

  @AuthenticatedOnly()
  @Get("unscoped")
  withoutBusiness() {
    return this.database.run((tx) => tx.product.findMany());
  }

  @Get("undeclared")
  undeclared() {
    return "never";
  }
}

const PRODUCTS = "/api/v1/probe/products";
const ADMINISTRATION = "/api/v1/probe/administration";

describe("authorization", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let a: Shop;
  let b: Shop;
  let account: Account;
  let browser: Browser;
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);
  const join = (user: Account, shop: Shop, role?: string, permissions?: string[]) =>
    joinBusiness(database.owner, user.id, shop.tenantId, role, permissions);

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication(
      { DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" },
      { controllers: [ProbeController] },
    );
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    a = await createShop(database.owner);
    b = await createShop(database.owner);
    account = await createAccount(database.owner);
    browser = new Browser(app);
  });

  describe("roles and permissions", () => {
    it("require a signed-in user", async () => {
      for (const path of [PRODUCTS, ADMINISTRATION, "/api/v1/probe/undeclared"]) {
        expect((await browser.http.get(path)).status).toBe(401);
      }
    });

    it("let staff do what their permissions allow, and nothing else", async () => {
      await join(account, a, "STAFF", ["products:view"]);
      await browser.login(account.email);
      expect((await browser.get(PRODUCTS)).status).toBe(200);
      const denied = await browser.get(ADMINISTRATION);
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({
        code: "FORBIDDEN",
        message: "You do not have permission to do this",
      });
    });

    it("admit a listed role, which does not replace a missing permission", async () => {
      await join(account, a, "BUSINESS_ADMIN");
      await browser.login(account.email);
      expect((await browser.get(ADMINISTRATION)).status).toBe(200);
      expect((await browser.get(PRODUCTS)).status).toBe(403);
    });

    it("close a route that declares no rule", async () => {
      await join(account, a, "BUSINESS_OWNER", ["products:view"]);
      await browser.login(account.email);
      expect((await browser.get("/api/v1/probe/undeclared")).status).toBe(403);
    });

    it("follow a change of permissions at once", async () => {
      const { roleId } = await join(account, a, "STAFF", ["products:view"]);
      await browser.login(account.email);
      expect((await browser.get(PRODUCTS)).status).toBe(200);
      await sql("DELETE FROM role_permissions WHERE role_id = $1", [roleId]);
      expect((await browser.get(PRODUCTS)).status).toBe(403);
    });

    it("cannot be supplied by the client", async () => {
      await join(account, a, "STAFF");
      await browser.login(account.email);
      const response = await browser
        .get(`${PRODUCTS}?role=BUSINESS_OWNER&permissions=products:view`)
        .set("X-Role", "BUSINESS_OWNER")
        .set("X-Permissions", "products:view");
      expect(response.status).toBe(403);
    });

    it.each([
      ["membership", "UPDATE business_memberships SET status = 'INACTIVE' WHERE tenant_id = $1 AND user_id = $2"],
      ["business", "UPDATE businesses SET status = 'INACTIVE' WHERE id = $1 AND $2::uuid IS NOT NULL"],
      ["role", "UPDATE roles SET status = 'INACTIVE' WHERE tenant_id = $1 AND code = 'STAFF' AND $2::uuid IS NOT NULL"],
    ])("end at once when the %s is deactivated", async (_what, statement) => {
      await join(account, a, "STAFF", ["products:view"]);
      await browser.login(account.email);
      expect((await browser.get(PRODUCTS)).status).toBe(200);

      await sql(statement, [a.tenantId, account.id]);
      const denied = await browser.get(PRODUCTS);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe("BUSINESS_NOT_SELECTED");
      // Still signed in, and told that no business is left.
      const me = await browser.get("/api/v1/auth/me");
      expect(me.body.data).toMatchObject({ memberships: [], activeBusinessId: null });
      expect((await browser.select(a.tenantId)).status).toBe(403);
      expect((await browser.refresh()).body.data.activeBusinessId).toBeNull();
    });
  });

  describe("selecting a business", () => {
    it("is needed when the user belongs to several", async () => {
      await join(account, a, "STAFF", ["products:view"]);
      await join(account, b, "BUSINESS_OWNER", ["products:view"]);
      const { body } = await browser.login(account.email);
      expect(body.data.activeBusinessId).toBeNull();
      expect(body.data.memberships.map((m: { businessId: string }) => m.businessId).sort()).toEqual(
        [a.tenantId, b.tenantId].sort(),
      );
      const denied = await browser.get(PRODUCTS);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe("BUSINESS_NOT_SELECTED");
    });

    it("applies the role in that business and lasts across a refresh", async () => {
      await join(account, a, "STAFF", ["products:view"]);
      await join(account, b, "BUSINESS_OWNER", ["products:view"]);
      await browser.login(account.email);

      const selected = await browser.select(b.tenantId);
      expect(selected.status).toBe(200);
      expect(selected.body.data.activeBusinessId).toBe(b.tenantId);
      expect((await browser.get(ADMINISTRATION)).status).toBe(200);
      expect((await browser.get(PRODUCTS)).body.data.rows).toEqual([{ id: b.productId, tenantId: b.tenantId }]);

      expect((await browser.refresh()).body.data.activeBusinessId).toBe(b.tenantId);
      expect((await browser.get(PRODUCTS)).body.data.rows).toEqual([{ id: b.productId, tenantId: b.tenantId }]);

      await browser.select(a.tenantId);
      expect((await browser.get(ADMINISTRATION)).status).toBe(403);
      expect((await browser.get(PRODUCTS)).body.data.rows).toEqual([{ id: a.productId, tenantId: a.tenantId }]);
    });

    it("is refused without a membership, exactly as for a business that does not exist", async () => {
      await join(account, a, "BUSINESS_OWNER", ["products:view"]);
      await browser.login(account.email);
      const [foreign, missing] = [await browser.select(b.tenantId), await browser.select(randomUUID())];
      for (const { status, body } of [foreign, missing]) {
        expect(status).toBe(403);
        expect(body).toMatchObject({
          code: "BUSINESS_ACCESS_DENIED",
          message: "You do not have access to this business",
        });
      }
      expect((await browser.get(PRODUCTS)).body.data.rows).toEqual([{ id: a.productId, tenantId: a.tenantId }]);
    });

    it("needs a signed-in user and a valid ID", async () => {
      expect((await browser.select(a.tenantId)).status).toBe(401);
      await browser.login(account.email);
      expect((await browser.select("1 OR 1=1")).status).toBe(400);
    });

    it("cannot be stored for a business the user does not belong to", async () => {
      await browser.login(account.email);
      await expect(
        sql("UPDATE sessions SET tenant_id = $1 WHERE user_id = $2", [a.tenantId, account.id]),
      ).rejects.toThrow(/sessions_tenant_id_user_id_fkey/);
    });
  });

  describe("tenant isolation", () => {
    it("ignores a tenant named in a header, query or path", async () => {
      await join(account, a, "STAFF", ["products:view"]);
      await browser.login(account.email);
      const listed = await browser
        .get(`${PRODUCTS}?tenantId=${b.tenantId}&businessId=${b.tenantId}`)
        .set("X-Tenant-Id", b.tenantId);
      expect(listed.body.data).toEqual({
        rows: [{ id: a.productId, tenantId: a.tenantId }],
        scope: { tenantId: a.tenantId, userId: account.id },
      });
      expect((await browser.get(`${PRODUCTS}/${a.productId}`)).body.data.id).toBe(a.productId);
      expect((await browser.get(`${PRODUCTS}/${b.productId}`)).body.data).toBeNull();
    });

    it("never mixes simultaneous requests of different businesses", async () => {
      const colleague = await createAccount(database.owner);
      await join(account, a, "STAFF", ["products:view"]);
      await join(colleague, b, "STAFF", ["products:view"]);
      const other = new Browser(app);
      await browser.login(account.email);
      await other.login(colleague.email);

      // More requests than pooled connections, so that connections are reused by the other business.
      const results = await Promise.all(
        Array.from({ length: 40 }, async (_, i) => {
          const [client, shop, user] = i % 2 ? [browser, a, account] : [other, b, colleague];
          const { body } = await client.get(PRODUCTS);
          return { body: body.data, expected: { shop, user } };
        }),
      );
      for (const { body, expected } of results) {
        expect(body).toEqual({
          rows: [{ id: expected.shop.productId, tenantId: expected.shop.tenantId }],
          scope: { tenantId: expected.shop.tenantId, userId: expected.user.id },
        });
      }
      // And no connection kept a tenant.
      const { unscoped } = app.get(DatabaseService);
      const leaks = await Promise.all(Array.from({ length: 20 }, () => unscoped.product.count()));
      expect(new Set(leaks)).toEqual(new Set([0]));
    });

    it("refuses tenant data without a selected business", async () => {
      await browser.login(account.email);
      const response = await browser.get("/api/v1/probe/unscoped");
      expect(response.status).toBe(403);
      expect(response.body.code).toBe("BUSINESS_NOT_SELECTED");

      const tenants = app.get(TenantDatabase);
      const count = () => tenants.run((tx) => tx.product.count());
      await expect(count()).rejects.toThrow("There is no request context here");
      await expect(runInRequestContext({ requestId: "r" }, count)).rejects.toThrow("Authentication required");
    });
  });
});
