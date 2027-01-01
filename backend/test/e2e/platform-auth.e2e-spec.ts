import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { PrismaClient } from "../../src/generated/prisma/client.ts";
import { createPlatformClient } from "../../src/modules/platform/platform-database.ts";
import {
  cancelPendingAdministrator,
  createFirstAdministrator,
  replaceAdministrator,
  resetAdministrator,
} from "../../src/modules/platform/platform-setup.ts";
import { Browser, createAccount, joinBusiness } from "../support/accounts.ts";
import {
  ApplicationDatabase,
  LogRecorder,
  TEST_JWT_SECRET,
  TEST_PLATFORM_SECRET,
  createApplication,
} from "../support/application.ts";
import { type Shop, createShop, next } from "../support/fixtures.ts";
import { heldUp } from "../support/overlap.ts";

const AUTH = "/api/v1/platform/auth";
const PASSWORD = "a long and unusual sentence";
const OPERATOR = { operator: "Test Operator" };
const REASON = { ...OPERATOR, reason: "Asked for by phone" };

interface Administrator {
  id: string;
  email: string;
}

/** A browser of an administrator. It has its own address, so that tests do not share rate limits. */
class Portal extends Browser {
  signIn = async (email: string, password = PASSWORD) =>
    this.keep(await this.http.post(`${AUTH}/login`).send({ email, password }));
  renew = async () => this.keep(await this.http.post(`${AUTH}/refresh`));
  me = () => this.get(`${AUTH}/me`);

  private keep(response: request.Response): request.Response {
    this.accessToken = response.body.data?.accessToken ?? this.accessToken;
    return response;
  }
}

describe("sign-in of platform administrators", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let commands: PrismaClient;
  let shop: Shop;
  let portal: Portal;
  let admin: Administrator;
  const logger = new LogRecorder();
  const sql = async (text: string, values: unknown[] = []) => (await database.owner.pool.query(text, values)).rows;
  const setUp = (token: string, newPassword = PASSWORD) =>
    new Portal(app).post(`${AUTH}/setup`, { token, newPassword });
  const audit = (id: string) =>
    sql("SELECT action, outcome, actor_type FROM platform_audit_logs WHERE entity_id = $1 ORDER BY created_at, id", [
      id,
    ]);

  async function createAdministrator(): Promise<Administrator> {
    const email = `${next("admin")}@example.test`;
    const { token } = await replaceAdministrator(commands, { email, name: "Some Admin", ...REASON });
    await setUp(token).expect(200);
    const [row] = await sql("SELECT id FROM platform_administrators WHERE email = $1", [email]);
    return { id: row.id, email };
  }

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    commands = createPlatformClient(database.platformUrl);
    shop = await createShop(database.owner);
    app = await createApplication(
      {
        DATABASE_URL: database.url,
        PLATFORM_DATABASE_URL: database.platformUrl,
        PLATFORM_JWT_SECRET: TEST_PLATFORM_SECRET,
        TRUST_PROXY_HOPS: "1",
      },
      { logger },
    );
    const { token } = await createFirstAdministrator(commands, {
      email: "first@example.test",
      name: "First",
      ...OPERATOR,
    });
    await setUp(token).expect(200);
  });
  afterAll(async () => {
    await app?.close();
    await commands?.$disconnect();
    await database?.drop();
  });
  beforeEach(async () => {
    admin = await createAdministrator();
    portal = new Portal(app);
  });

  describe("login", () => {
    it("returns the administrator and permissions, and sets a cookie of its own", async () => {
      const response = await portal.signIn(` ${admin.email.toUpperCase()} `);
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual({
        accessToken: expect.any(String),
        tokenType: "Bearer",
        expiresIn: 600,
        administrator: { id: admin.id, name: "Some Admin", email: admin.email, role: "PLATFORM_SUPER_ADMIN" },
        permissions: expect.arrayContaining(["platform:businesses:create", "platform:users:manage"]),
      });
      expect(response.headers["set-cookie"]).toEqual([
        expect.stringMatching(
          /^shop_erp_platform_refresh=[\w-]{43}; Path=\/api\/v1\/platform\/auth; Expires=[^;]+; HttpOnly; SameSite=Strict$/,
        ),
      ]);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect((await portal.me()).body.data.administrator.id).toBe(admin.id);
      expect((await audit(admin.id)).at(-1)).toEqual({
        action: "platform.auth.login",
        outcome: "SUCCESS",
        actor_type: "ADMINISTRATOR",
      });
    });

    it("answers every failure alike, and takes as long for an unknown address", async () => {
      const { email: pending } = await replaceAdministrator(commands, {
        email: `${next("pending")}@example.test`,
        name: "Pending",
        ...REASON,
      });
      const disabled = await createAdministrator();
      await sql("UPDATE platform_administrators SET status = 'INACTIVE' WHERE id = $1", [disabled.id]);
      const answers = [];
      for (const [email, password] of [
        [admin.email, "wrong"],
        ["nobody@example.test", PASSWORD],
        [pending, PASSWORD],
        [disabled.email, PASSWORD],
      ] as const) {
        const start = performance.now();
        const { status, body, headers } = await portal.signIn(email, password);
        expect(performance.now() - start).toBeGreaterThan(390);
        expect(headers).not.toHaveProperty("set-cookie");
        answers.push({ status, ...body, requestId: "", timestamp: "" });
      }
      expect(answers[0]).toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
      for (const answer of answers) expect(answer).toEqual(answers[0]);
    });

    it("locks after five wrong passwords, also for the right one, and not for good", async () => {
      for (let i = 0; i < 5; i++) await portal.signIn(admin.email, "wrong");
      expect((await portal.signIn(admin.email)).status).toBe(401);
      const lock =
        "SELECT failed_attempts, locked_until - now() AS left FROM platform_credentials WHERE administrator_id = $1";
      const [locked] = await sql(lock, [admin.id]);
      // The attempt while it was locked did not count.
      expect(locked.failed_attempts).toBe(5);
      expect(locked.left.seconds).toBeGreaterThan(30);
      expect((await audit(admin.id)).slice(-2).map(({ outcome }) => outcome)).toEqual(["FAILURE", "DENIED"]);

      await sql(
        "UPDATE platform_credentials SET locked_until = now() - interval '1 second' WHERE administrator_id = $1",
        [admin.id],
      );
      expect((await portal.signIn(admin.email)).status).toBe(200);
      expect((await sql(lock, [admin.id]))[0]).toEqual({ failed_attempts: 0, left: null });
    });

    it("does not end an open session when somebody else locks the account", async () => {
      await portal.signIn(admin.email);
      const stranger = new Portal(app);
      for (let i = 0; i < 5; i++) await stranger.signIn(admin.email, "wrong");
      expect((await portal.me()).status).toBe(200);
      expect((await portal.renew()).status).toBe(200);
    });

    it("counts wrong passwords that arrive at the same moment", async () => {
      await Promise.all(Array.from({ length: 5 }, () => new Portal(app).signIn(admin.email, "wrong")));
      const [row] = await sql("SELECT failed_attempts FROM platform_credentials WHERE administrator_id = $1", [
        admin.id,
      ]);
      expect(row.failed_attempts).toBe(5);
    });

    it("limits attempts for one account and from one address", async () => {
      const many = [];
      for (let i = 0; i < 11; i++) many.push((await new Portal(app).signIn("target@example.test", "wrong")).status);
      expect(many).toEqual([...Array<number>(10).fill(401), 429]);
      const statuses = await Promise.all(
        Array.from({ length: 21 }, async (_, i) => (await portal.signIn(`spray${i}@example.test`, "wrong")).status),
      );
      expect(statuses.filter((status) => status === 429)).toHaveLength(1);
    });

    it("refuses other sites, and text that is no email address", async () => {
      const body = { email: admin.email, password: PASSWORD };
      await portal.http.post(`${AUTH}/login`).set("Origin", "https://evil.example").send(body).expect(403);
      expect((await portal.signIn("no address")).body.code).toBe("VALIDATION_FAILED");
    });
  });

  describe("session", () => {
    it("ends after 30 minutes without use, and after 8 hours", async () => {
      await portal.signIn(admin.email);
      const [row] = await sql(
        `SELECT extract(epoch FROM idle_expires_at - created_at)::int AS idle, extract(epoch FROM expires_at - created_at)::int AS total
         FROM platform_sessions WHERE administrator_id = $1`,
        [admin.id],
      );
      expect(Math.abs(row.idle - 1_800)).toBeLessThanOrEqual(2);
      expect(Math.abs(row.total - 28_800)).toBeLessThanOrEqual(2);
      for (const column of ["idle_expires_at", "expires_at"]) {
        const other = new Portal(app);
        await other.signIn(admin.email);
        await sql(`UPDATE platform_sessions SET ${column} = now() - interval '1 second' WHERE administrator_id = $1`, [
          admin.id,
        ]);
        expect((await other.me()).status).toBe(401);
        expect((await other.renew()).body.code).toBe("SESSION_ENDED");
      }
    });

    it("exchanges each refresh token once, and ends when an old one comes back later", async () => {
      const old = (await portal.signIn(admin.email)).headers["set-cookie"]![0]!.split(";")[0]!;
      expect((await portal.renew()).status).toBe(200);
      const replay = () => new Portal(app).http.post(`${AUTH}/refresh`).set("Cookie", old);
      expect((await replay()).body.code).toBe("REFRESH_CONFLICT");
      await sql("UPDATE platform_refresh_tokens SET used_at = now() - interval '1 minute' WHERE used_at IS NOT NULL");
      expect((await replay()).body.code).toBe("SESSION_ENDED");
      expect((await portal.me()).status).toBe(401);
      expect((await audit(admin.id)).at(-1)).toMatchObject({ action: "platform.auth.token-reuse", outcome: "DENIED" });
    });

    it("ends at sign-out, everywhere if wanted, and when the administrator is disabled", async () => {
      const [first, second, third] = [new Portal(app), new Portal(app), new Portal(app)];
      for (const each of [first, second, third]) await each.signIn(admin.email);
      await first.http.post(`${AUTH}/logout`).expect(200);
      expect((await first.me()).status).toBe(401);
      expect((await second.me()).status).toBe(200);
      await second.post(`${AUTH}/logout-all`).expect(200);
      expect((await third.me()).status).toBe(401);

      await portal.signIn(admin.email);
      await sql("UPDATE platform_administrators SET status = 'INACTIVE' WHERE id = $1", [admin.id]);
      expect((await portal.me()).status).toBe(401);
      expect((await portal.renew()).status).toBe(401);
    });

    it("needs the CSRF header for whatever works with the cookie alone", async () => {
      await portal.signIn(admin.email);
      for (const path of ["refresh", "logout"]) {
        const response = await portal.http.post(`${AUTH}/${path}`).set("X-CSRF-Protection", "0");
        expect(response.body.code).toBe("CSRF_HEADER_REQUIRED");
      }
    });
  });

  describe("change of the password", () => {
    const change = (newPassword: string, currentPassword = PASSWORD) =>
      portal.post(`${AUTH}/change-password`, { currentPassword, newPassword });

    it("ends all other sessions, and the old password stops working", async () => {
      const other = new Portal(app);
      await other.signIn(admin.email);
      await portal.signIn(admin.email);
      await change("another long and unusual sentence").expect(200);
      expect((await portal.me()).status).toBe(200);
      expect((await other.me()).status).toBe(401);
      expect((await other.signIn(admin.email)).status).toBe(401);
      expect((await other.signIn(admin.email, "another long and unusual sentence")).status).toBe(200);
    });

    it("refuses a wrong current password and one that is weak, short or the same", async () => {
      await portal.signIn(admin.email);
      expect((await change("another long and unusual sentence", "wrong")).body.errors[0].field).toBe("currentPassword");
      expect((await audit(admin.id)).at(-1)).toMatchObject({ action: "platform.password.change", outcome: "FAILURE" });
      for (const weak of ["thirteen char", PASSWORD, "passwordpassword", `${admin.email.split("@")[0]} and more`]) {
        const { status, body } = await change(weak);
        expect({ status, field: body.errors[0].field }).toEqual({ status: 400, field: "newPassword" });
      }
    });
  });

  describe("setup link", () => {
    const pending = async () => {
      const email = `${next("new")}@example.test`;
      return replaceAdministrator(commands, { email, name: "New", ...REASON });
    };

    it("sets a password once, and opens no session", async () => {
      const { email, token } = await pending();
      expect((await setUp(token, "too short")).body.errors[0].field).toBe("newPassword");
      const response = await setUp(token);
      expect(response.status).toBe(200);
      expect(response.headers).not.toHaveProperty("set-cookie");
      expect((await setUp(token, "yet another long sentence")).body.code).toBe("SETUP_TOKEN_INVALID");
      expect((await portal.signIn(email)).status).toBe(200);
    });

    it("works once also for two requests at the same moment", async () => {
      const { email, token } = await pending();
      const statuses = await heldUp(
        database.owner,
        ["SELECT 1 FROM platform_administrators WHERE email = $1 FOR UPDATE", [email]],
        [() => setUp(token), () => setUp(token, "yet another long sentence")],
      );
      expect(statuses.map(({ status }) => status)).toEqual([200, 400]);
      const [{ id }] = await sql("SELECT id FROM platform_administrators WHERE email = $1", [email]);
      expect((await audit(id)).slice(-2)).toEqual([
        { action: "platform.setup.complete", outcome: "SUCCESS", actor_type: "ADMINISTRATOR" },
        { action: "platform.setup.refused", outcome: "FAILURE", actor_type: "ANONYMOUS" },
      ]);
      expect((await portal.signIn(email)).status).toBe(200);
    });

    it("is refused when it expired, was replaced or cancelled, or is unknown", async () => {
      const expired = await pending();
      await sql(
        "UPDATE platform_setup_tokens t SET created_at = now() - interval '20 minutes', expires_at = now() - interval '1 second' FROM platform_administrators a WHERE a.id = administrator_id AND a.email = $1",
        [expired.email],
      );
      const replaced = await pending();
      const { token: newer } = await resetAdministrator(commands, { email: replaced.email, ...REASON });
      const cancelled = await pending();
      await cancelPendingAdministrator(commands, { email: cancelled.email, ...REASON });
      for (const token of [expired.token, replaced.token, cancelled.token, "x".repeat(43)]) {
        expect((await setUp(token)).body.code).toBe("SETUP_TOKEN_INVALID");
      }
      await setUp(newer).expect(200);
    });
  });

  describe("server commands", () => {
    it("create a first administrator only while there is none, and record every refusal", async () => {
      const again = createFirstAdministrator(commands, { email: "second@example.test", name: "Second", ...OPERATOR });
      await expect(again).rejects.toThrow("has an administrator already");
      expect(await sql("SELECT 1 FROM platform_administrators WHERE email = 'second@example.test'")).toEqual([]);
      const [refusal] = await sql(
        "SELECT operator_name, outcome FROM platform_audit_logs WHERE action = 'platform.bootstrap.refused'",
      );
      expect(refusal).toEqual({ operator_name: "Test Operator", outcome: "DENIED" });
    });

    it("take the password and every session away at a reset, also a sign-in that is under way", async () => {
      await portal.signIn(admin.email);
      const late = new Portal(app);
      const [reset, signIn] = await heldUp<unknown>(
        database.owner,
        ["SELECT 1 FROM platform_administrators WHERE id = $1 FOR UPDATE", [admin.id]],
        [() => resetAdministrator(commands, { email: admin.email, ...REASON }), () => late.signIn(admin.email)],
      );
      expect((signIn as request.Response).status).toBe(401);
      expect((await portal.me()).status).toBe(401);
      expect((await portal.signIn(admin.email)).status).toBe(401);
      await setUp((reset as { token: string }).token, "a new and unusual sentence").expect(200);
      expect((await portal.signIn(admin.email, "a new and unusual sentence")).status).toBe(200);
    });

    it("end the session of a sign-in that finished just before the reset", async () => {
      const [signIn] = await heldUp<unknown>(
        database.owner,
        ["SELECT 1 FROM platform_administrators WHERE id = $1 FOR UPDATE", [admin.id]],
        [() => portal.signIn(admin.email), () => resetAdministrator(commands, { email: admin.email, ...REASON })],
      );
      expect((signIn as request.Response).status).toBe(200);
      expect((await portal.me()).status).toBe(401);
    });

    it("refuse what does not fit, and cancel nobody who can sign in", async () => {
      const nobody = { email: "nobody@example.test", ...REASON };
      await expect(resetAdministrator(commands, nobody)).rejects.toThrow("There is no administrator");
      await expect(replaceAdministrator(commands, { ...REASON, email: admin.email, name: "X" })).rejects.toThrow(
        "already",
      );
      await expect(cancelPendingAdministrator(commands, { email: admin.email, ...REASON })).rejects.toThrow(
        "not waiting",
      );
      expect((await portal.signIn(admin.email)).status).toBe(200);
    });
  });

  it("stores and logs no password, token or address that was typed", async () => {
    const response = await portal.signIn(admin.email);
    const secrets = [PASSWORD, response.body.data.accessToken, response.headers["set-cookie"]![0]!.split(/[=;]/)[1]!];
    await portal.signIn("typed-by-mistake@example.test", "typed-by-mistake");
    const rows = await sql(`
      SELECT to_jsonb(l)::text AS row FROM platform_audit_logs l UNION ALL SELECT to_jsonb(c)::text FROM platform_credentials c
      UNION ALL SELECT to_jsonb(t)::text FROM platform_refresh_tokens t UNION ALL SELECT to_jsonb(s)::text FROM platform_setup_tokens s`);
    const everything = [...rows.map(({ row }) => row), ...logger.lines].join("\n");
    for (const secret of [...secrets, "typed-by-mistake"]) expect(everything).not.toContain(secret);
  });

  describe("separation from businesses", () => {
    /** Every route the application has, as Express knows them. */
    const routes = () => {
      const { router } = app.getHttpAdapter().getInstance() as {
        router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
      };
      return router.stack.flatMap(({ route }) =>
        route
          ? Object.keys(route.methods).map((method) => ({
              method: method as "get" | "post",
              path: route.path.replace(/:\w+/g, "00000000-0000-4000-8000-000000000000"),
            }))
          : [],
      );
    };
    const isPlatform = ({ path }: { path: string }) => path.startsWith("/api/v1/platform/");
    const PUBLIC_PLATFORM = ["login", "refresh", "logout", "setup"].map((name) => `${AUTH}/${name}`);
    const PUBLIC_BUSINESS = [
      "/api/v1/health",
      "/api/v1/health/live",
      "/api/v1/auth/login",
      "/api/v1/auth/refresh",
      "/api/v1/auth/logout",
    ];

    it("refuses an administrator on every route of a business", async () => {
      await portal.signIn(admin.email);
      const closed = routes().filter((route) => !isPlatform(route) && !PUBLIC_BUSINESS.includes(route.path));
      expect(closed.length).toBeGreaterThan(100);
      for (const { method, path } of closed) {
        const { status } = await portal.http[method](path).set("Authorization", `Bearer ${portal.accessToken}`);
        expect(`${method} ${path} ${status}`).toBe(`${method} ${path} 401`);
      }
    });

    it("refuses the owner of a business, and anybody without a token, on every route of the platform", async () => {
      const account = await createAccount(database.owner);
      await joinBusiness(database.owner, account.id, shop.tenantId, "BUSINESS_OWNER", ["sales:view"]);
      const owner = new Browser(app);
      expect((await owner.login(account.email)).status).toBe(200);
      const closed = routes().filter((route) => isPlatform(route) && !PUBLIC_PLATFORM.includes(route.path));
      expect(closed.length).toBeGreaterThanOrEqual(3);
      for (const { method, path } of closed) {
        expect((await owner.http[method](path).set("Authorization", `Bearer ${owner.accessToken}`)).status).toBe(401);
        expect((await owner.http[method](path)).status).toBe(401);
      }
      // Nor is the account of a business one of the platform.
      expect((await portal.signIn(account.email, "correct horse battery")).status).toBe(401);
    });

    it("keeps both sessions apart in one browser", async () => {
      const account = await createAccount(database.owner);
      await joinBusiness(database.owner, account.id, shop.tenantId);
      await portal.login(account.email);
      const businessToken = portal.accessToken;
      await portal.signIn(admin.email);
      await portal.http.post(`${AUTH}/logout`).expect(200);
      expect((await portal.me()).status).toBe(401);
      await portal.http.get("/api/v1/auth/me").set("Authorization", `Bearer ${businessToken}`).expect(200);
      expect((await portal.refresh()).status).toBe(200);
    });
  });
});

describe("the first administrator", () => {
  let database: ApplicationDatabase;
  let commands: PrismaClient;
  let app: NestExpressApplication;
  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    commands = createPlatformClient(database.platformUrl);
    app = await createApplication({
      DATABASE_URL: database.url,
      PLATFORM_DATABASE_URL: database.platformUrl,
      PLATFORM_JWT_SECRET: TEST_PLATFORM_SECRET,
    });
  });
  afterAll(async () => {
    await app?.close();
    await commands?.$disconnect();
    await database?.drop();
  });

  it("gets a new link while nobody used one, and keeps a setup that finishes just before it", async () => {
    const first = { email: "first@example.test", name: "First", ...OPERATOR };
    const setUp = (token: string) => new Portal(app).post(`${AUTH}/setup`, { token, newPassword: PASSWORD });
    const lost = await createFirstAdministrator(commands, first);
    const { token } = await createFirstAdministrator(commands, first);
    expect((await setUp(lost.token)).body.code).toBe("SETUP_TOKEN_INVALID");

    const [setup, reissue] = await heldUp<unknown>(
      database.owner,
      ["SELECT 1 FROM platform_administrators WHERE email = $1 FOR UPDATE", [first.email]],
      [() => setUp(token), () => createFirstAdministrator(commands, first).catch((error: unknown) => error)],
    );
    expect((setup as request.Response).status).toBe(200);
    expect(String(reissue)).toContain("has an administrator already");
    expect((await new Portal(app).signIn(first.email)).status).toBe(200);
  });
});

describe("an application without a platform", () => {
  let database: ApplicationDatabase;
  beforeAll(async () => {
    database = await ApplicationDatabase.create();
  });
  afterAll(() => database?.drop());

  async function withApplication(
    variables: NodeJS.ProcessEnv,
    work: (browser: Browser, lines: string[]) => Promise<void>,
  ) {
    const logger = new LogRecorder();
    const app = await createApplication(
      { DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1", ...variables },
      { logger },
    );
    try {
      await work(new Browser(app), logger.lines);
    } finally {
      await app.close();
    }
  }
  const login = (browser: Browser) =>
    browser.http.post(`${AUTH}/login`).send({ email: "a@example.test", password: "x" });

  it("has none of its routes, and serves businesses", async () => {
    await withApplication({}, async (browser) => {
      expect((await login(browser)).status).toBe(404);
      expect((await browser.get(`${AUTH}/me`)).status).toBe(404);
      expect((await browser.login((await createAccount(database.owner)).email)).status).toBe(200);
    });
  });

  it.each([
    [
      "a role that can read businesses",
      () => `${database.url}?application_name=platform`,
      /granted shop_erp_platform and nothing else/,
    ],
    [
      "a login that does not work",
      () => database.platformUrl.replace(/:[^:@]+@/, ":wrong@").replace("_platform", "_missing"),
      /not available/,
    ],
  ])("refuses the platform with %s, and still serves businesses", async (_what, url, reason) => {
    const variables = { PLATFORM_DATABASE_URL: url(), PLATFORM_JWT_SECRET: TEST_PLATFORM_SECRET };
    await withApplication(variables, async (browser, lines) => {
      const response = await login(browser);
      expect({ status: response.status, code: response.body.code }).toEqual({
        status: 503,
        code: "PLATFORM_UNAVAILABLE",
      });
      expect(lines.join("\n")).toMatch(reason);
      expect((await browser.login((await createAccount(database.owner)).email)).status).toBe(200);
    });
  });

  it("does not start when administrators would share the key of business users", async () => {
    const variables = { PLATFORM_DATABASE_URL: database.platformUrl, PLATFORM_JWT_SECRET: TEST_JWT_SECRET };
    await expect(withApplication(variables, () => Promise.resolve())).rejects.toThrow("must differ");
  });
});
