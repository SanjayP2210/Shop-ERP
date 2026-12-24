import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Account, Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";
import { databaseUrl } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";
import { runSeed } from "../support/seed.ts";

const MEMBERS = "/api/v1/business/members";

interface Person {
  account: Account;
  browser: Browser;
  /** The membership. */
  id: string;
}

describe("members", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let shop: Shop;
  let other: Shop;
  let owner: Person;
  let admin: Person;
  let staff: Person;
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);

  const membership = async (tenantId: string, userId: string) =>
    (
      await sql(
        `SELECT m.id, m.status, r.code AS role FROM business_memberships m JOIN roles r ON r.id = m.role_id
         WHERE m.tenant_id = $1 AND m.user_id = $2`,
        [tenantId, userId],
      )
    ).rows[0];
  const join = async (business: Shop, role: string): Promise<Person> => {
    const account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, business.tenantId, role);
    const browser = new Browser(app);
    expect((await browser.login(account.email)).status).toBe(200);
    return { account, browser, id: (await membership(business.tenantId, account.id)).id };
  };
  const state = (person: Person) => membership(shop.tenantId, person.account.id);
  const audits = async (tenantId = shop.tenantId) =>
    (await sql("SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at, id", [tenantId])).rows;

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    shop = await createShop(database.owner);
    other = await createShop(database.owner);
    await runSeed(databaseUrl(database.owner.name));
    owner = await join(shop, "BUSINESS_OWNER");
    admin = await join(shop, "BUSINESS_ADMIN");
    staff = await join(shop, "STAFF");
  });

  describe("access", () => {
    it("needs a signed-in user", async () => {
      const { http } = new Browser(app);
      expect((await http.get(MEMBERS)).status).toBe(401);
      expect((await http.post(MEMBERS).send({})).status).toBe(401);
      expect((await http.patch(`${MEMBERS}/${staff.id}`).send({})).status).toBe(401);
      expect((await http.post(`${MEMBERS}/${staff.id}/deactivate`)).status).toBe(401);
    });

    it("is closed to staff", async () => {
      const { browser } = staff;
      const responses = [
        await browser.get(MEMBERS),
        await browser.get(`${MEMBERS}/${staff.id}`),
        await browser.post(MEMBERS, { emailOrPhone: "x@example.test", role: "STAFF" }),
        await browser.patch(`${MEMBERS}/${staff.id}`, { role: "BUSINESS_ADMIN" }),
        await browser.post(`${MEMBERS}/${admin.id}/activate`),
        await browser.post(`${MEMBERS}/${admin.id}/deactivate`),
      ];
      expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403]);
      expect(await state(staff)).toMatchObject({ role: "STAFF", status: "ACTIVE" });
    });
  });

  describe("reading", () => {
    it("lists the members of the selected business only, in pages", async () => {
      const outsider = await join(other, "STAFF");
      const { body } = await admin.browser.get(MEMBERS);
      // The fourth is the user of the fixture.
      expect(body.meta).toEqual({ page: 1, pageSize: 50, total: 4 });
      const ids = body.data.map(({ id }: { id: string }) => id);
      expect(ids).toEqual(expect.arrayContaining([owner.id, admin.id, staff.id]));
      expect(ids).not.toContain(outsider.id);

      const pages = await Promise.all([1, 2, 3].map((page) => admin.browser.get(`${MEMBERS}?page=${page}&pageSize=2`)));
      expect(pages.map((page) => page.body.data.length)).toEqual([2, 2, 0]);
      expect(pages.flatMap((page) => page.body.data.map(({ id }: { id: string }) => id))).toEqual(ids);
      expect((await admin.browser.get(`${MEMBERS}?pageSize=101`)).status).toBe(400);
    });

    it("returns one member, without credentials", async () => {
      const { body } = await admin.browser.get(`${MEMBERS}/${staff.id}`);
      expect(body.data).toEqual({
        id: staff.id,
        status: "ACTIVE",
        role: { code: "STAFF", name: expect.any(String) },
        user: {
          id: staff.account.id,
          name: "Test Person",
          email: staff.account.email,
          phone: staff.account.phone,
          status: "ACTIVE",
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });
  });

  it("hides and protects the members of another business", async () => {
    const outsider = await join(other, "STAFF");
    const missing = await owner.browser.get(`${MEMBERS}/${randomUUID()}`);
    const path = `${MEMBERS}/${outsider.id}`;
    for (const response of [
      await owner.browser.get(path),
      await owner.browser.get(`${path}?tenantId=${other.tenantId}`).set("X-Tenant-Id", other.tenantId),
      await owner.browser.patch(path, { role: "BUSINESS_ADMIN" }),
      await owner.browser.post(`${path}/deactivate`),
      await owner.browser.post(`${path}/activate`),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body.code).toBe(missing.body.code);
    }
    expect((await owner.browser.patch(path, { role: "STAFF", tenantId: other.tenantId })).status).toBe(400);
    expect(await membership(other.tenantId, outsider.account.id)).toMatchObject({ role: "STAFF", status: "ACTIVE" });
    expect(await audits(other.tenantId)).toEqual([]);
  });

  describe("adding", () => {
    it("gives an existing user access, and audits it", async () => {
      const account = await createAccount(database.owner);
      const response = await admin.browser.post(MEMBERS, { emailOrPhone: account.email.toUpperCase(), role: "STAFF" });
      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({ status: "ACTIVE", role: { code: "STAFF" }, user: { id: account.id } });

      const login = await new Browser(app).login(account.email);
      expect(login.body.data.activeBusinessId).toBe(shop.tenantId);
      expect(await audits()).toMatchObject([
        {
          user_id: admin.account.id,
          action: "member.add",
          entity_id: response.body.data.id,
          before: null,
          after: { userId: account.id, role: "STAFF", status: "ACTIVE" },
        },
      ]);
    });

    it("refuses unknown and disabled users, existing members and unknown roles", async () => {
      const disabled = await createAccount(database.owner);
      await sql("UPDATE users SET status = 'INACTIVE' WHERE id = $1", [disabled.id]);
      const free = await createAccount(database.owner);
      const add = async (emailOrPhone: string, role = "STAFF") => {
        const { status, body } = await admin.browser.post(MEMBERS, { emailOrPhone, role });
        return [status, body.code];
      };
      expect(await add("nobody@example.test")).toEqual([404, "USER_NOT_FOUND"]);
      expect(await add(disabled.phone)).toEqual([404, "USER_NOT_FOUND"]);
      expect(await add(staff.account.phone)).toEqual([409, "MEMBER_EXISTS"]);
      expect(await add(free.email, "FACILITY_MANAGER")).toEqual([400, "ROLE_NOT_AVAILABLE"]);
      expect(await audits()).toEqual([]);
    });

    it("limits how often a user can look up accounts", async () => {
      const statuses: number[] = [];
      for (let n = 0; n < 11; n++) {
        statuses.push(
          (await admin.browser.post(MEMBERS, { emailOrPhone: `n${n}@example.test`, role: "STAFF" })).status,
        );
      }
      expect(statuses).toEqual([...Array<number>(10).fill(404), 429]);
    });
  });

  describe("changing", () => {
    it("changes a role with effect on the next request", async () => {
      expect((await staff.browser.get(MEMBERS)).status).toBe(403);
      const response = await admin.browser.patch(`${MEMBERS}/${staff.id}`, { role: "BUSINESS_ADMIN" });
      expect(response.body.data).toMatchObject({ id: staff.id, role: { code: "BUSINESS_ADMIN" } });
      expect((await staff.browser.get(MEMBERS)).status).toBe(200);
      expect(await audits()).toMatchObject([
        {
          action: "member.change-role",
          entity_id: staff.id,
          before: { userId: staff.account.id, role: "STAFF" },
          after: { userId: staff.account.id, role: "BUSINESS_ADMIN" },
        },
      ]);
    });

    it("deactivates and activates a member without touching their other businesses", async () => {
      await joinBusiness(database.owner, staff.account.id, other.tenantId, "STAFF");
      expect((await admin.browser.post(`${MEMBERS}/${staff.id}/deactivate`)).body.data.status).toBe("INACTIVE");
      expect((await staff.browser.get("/api/v1/auth/me")).body.data).toMatchObject({
        activeBusinessId: null,
        memberships: [{ businessId: other.tenantId }],
      });
      expect((await staff.browser.select(shop.tenantId)).status).toBe(403);

      expect((await admin.browser.post(`${MEMBERS}/${staff.id}/activate`)).body.data.status).toBe("ACTIVE");
      expect((await staff.browser.select(shop.tenantId)).status).toBe(200);
      expect((await audits()).map(({ action }) => action)).toEqual(["member.deactivate", "member.activate"]);
    });

    it("refuses a role that is deactivated or belongs to another business", async () => {
      await sql("UPDATE roles SET status = 'INACTIVE' WHERE tenant_id = $1 AND code = 'BUSINESS_ADMIN'", [
        shop.tenantId,
      ]);
      await sql(
        "INSERT INTO roles (id, tenant_id, code, name, updated_at) VALUES (gen_random_uuid(), $1, 'CASHIER', 'Cashier', now())",
        [other.tenantId],
      );
      for (const role of ["BUSINESS_ADMIN", "CASHIER"]) {
        const response = await owner.browser.patch(`${MEMBERS}/${staff.id}`, { role });
        expect(response.body.code).toBe("ROLE_NOT_AVAILABLE");
      }
      expect(await state(staff)).toMatchObject({ role: "STAFF" });
    });

    it("never applies to one's own membership", async () => {
      for (const person of [owner, admin]) {
        const path = `${MEMBERS}/${person.id}`;
        const before = await state(person);
        expect((await person.browser.patch(path, { role: "STAFF" })).body.code).toBe("OWN_MEMBERSHIP");
        expect((await person.browser.post(`${path}/deactivate`)).body.code).toBe("OWN_MEMBERSHIP");
        expect(await state(person)).toEqual(before);
      }
      expect((await admin.browser.patch(`${MEMBERS}/${admin.id}`, { role: "BUSINESS_OWNER" })).status).toBe(403);
      expect(await state(admin)).toMatchObject({ role: "BUSINESS_ADMIN" });
    });
  });

  describe("owners", () => {
    it("are out of reach of an admin, even with an ownership permission in the database", async () => {
      await sql(
        `INSERT INTO role_permissions (id, tenant_id, role_id, permission_id)
         SELECT gen_random_uuid(), r.tenant_id, r.id, p.id FROM roles r, permissions p
         WHERE r.tenant_id = $1 AND r.code = 'BUSINESS_ADMIN' AND p.code = 'ownership:manage-owners'`,
        [shop.tenantId],
      );
      const free = await createAccount(database.owner);
      const responses = [
        await admin.browser.post(MEMBERS, { emailOrPhone: free.email, role: "BUSINESS_OWNER" }),
        await admin.browser.patch(`${MEMBERS}/${staff.id}`, { role: "BUSINESS_OWNER" }),
        await admin.browser.patch(`${MEMBERS}/${owner.id}`, { role: "STAFF" }),
        await admin.browser.post(`${MEMBERS}/${owner.id}/deactivate`),
        await admin.browser.post(`${MEMBERS}/${owner.id}/activate`),
      ];
      expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403]);
      expect(await state(owner)).toMatchObject({ role: "BUSINESS_OWNER", status: "ACTIVE" });
      expect(await state(staff)).toMatchObject({ role: "STAFF" });
      expect(await audits()).toEqual([]);
    });

    it("can hand over: one makes another owner, who may then remove the first", async () => {
      expect((await owner.browser.patch(`${MEMBERS}/${admin.id}`, { role: "BUSINESS_OWNER" })).status).toBe(200);
      expect((await admin.browser.patch(`${MEMBERS}/${owner.id}`, { role: "STAFF" })).status).toBe(200);
      expect(await state(admin)).toMatchObject({ role: "BUSINESS_OWNER" });
      expect(await state(owner)).toMatchObject({ role: "STAFF" });
    });

    it.each(["demote", "deactivate"])("cannot %s each other at the same time and leave none", async (how) => {
      const second = await join(shop, "BUSINESS_OWNER");
      const remove = (by: Person, target: Person) =>
        how === "demote"
          ? by.browser.patch(`${MEMBERS}/${target.id}`, { role: "STAFF" })
          : by.browser.post(`${MEMBERS}/${target.id}/deactivate`);

      // Holds both requests at the lock, after they have been authorized.
      const blocker = await database.owner.pool.connect();
      let responses;
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE", [shop.tenantId]);
        const pending = Promise.all([remove(owner, second), remove(second, owner)]);
        for (let waiting = 0, tries = 0; waiting < 2; tries++) {
          if (tries > 400) throw new Error("The requests did not reach the lock");
          await new Promise((resolve) => setTimeout(resolve, 25));
          const { rows } = await sql(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
          );
          waiting = rows[0].n;
        }
        await blocker.query("COMMIT");
        responses = await pending;
      } finally {
        blocker.release();
      }

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body.code).toBe("LAST_OWNER");
      const owners = [await state(owner), await state(second)].filter(
        ({ role, status }) => role === "BUSINESS_OWNER" && status === "ACTIVE",
      );
      expect(owners).toHaveLength(1);
    });
  });
});
