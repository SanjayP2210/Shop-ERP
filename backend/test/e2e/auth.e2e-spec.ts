import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { JwtService } from "@nestjs/jwt";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Account, Browser, PASSWORD, createAccount, joinBusiness, refreshCookie } from "../support/accounts.ts";
import { ApplicationDatabase, LogRecorder, TEST_JWT_SECRET, createApplication } from "../support/application.ts";
import { type Shop, createShop } from "../support/fixtures.ts";

const ME = "/api/v1/auth/me";

describe("authentication", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let shop: Shop;
  let account: Account;
  let browser: Browser;
  const logger = new LogRecorder();
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    shop = await createShop(database.owner);
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" }, { logger });
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    account = await createAccount(database.owner);
    await joinBusiness(database.owner, account.id, shop.tenantId, "STAFF", ["sales:view"]);
    browser = new Browser(app);
  });

  describe("login", () => {
    it("returns an access token, the user and the memberships, and sets the refresh cookie", async () => {
      const response = await browser.login(account.email);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: "Signed in",
        meta: null,
        data: {
          accessToken: expect.any(String),
          tokenType: "Bearer",
          expiresIn: 900,
          user: {
            id: account.id,
            name: "Test Person",
            email: account.email,
            phone: account.phone,
            status: "ACTIVE",
          },
          memberships: [
            {
              businessId: shop.tenantId,
              businessName: "Test Business",
              status: "ACTIVE",
              role: { code: "STAFF", name: "STAFF" },
              permissions: ["sales:view"],
            },
          ],
          // Selected automatically, because it is the only one.
          activeBusinessId: shop.tenantId,
        },
      });
      expect(response.headers["set-cookie"]).toEqual([
        expect.stringMatching(
          /^shop_erp_refresh=[\w-]{43}; Path=\/api\/v1\/auth; Expires=[^;]+; HttpOnly; SameSite=Strict$/,
        ),
      ]);
      expect(response.headers["cache-control"]).toBe("no-store");
    });

    it("accepts the email in any case and the mobile number with separators", async () => {
      expect((await browser.login(` ${account.email.toUpperCase()} `)).status).toBe(200);
      const phone = `${account.phone.slice(0, 3)} ${account.phone.slice(3, 8)}-${account.phone.slice(8)}`;
      expect((await browser.login(phone)).status).toBe(200);
    });

    it("puts only identifiers in the access token", async () => {
      await browser.login(account.email);
      const claims = app.get(JwtService).decode<object>(browser.accessToken);
      expect(claims).toEqual({
        sub: account.id,
        sid: expect.any(String),
        tid: shop.tenantId,
        iat: expect.any(Number),
        exp: expect.any(Number),
      });
    });

    it("stores no password or token, only hashes", async () => {
      const token = refreshCookie(await browser.login(account.email)).split("=")[1]!;
      const { rows } = await sql(
        `SELECT c.password_hash, t.token_hash FROM user_credentials c
         JOIN sessions s USING (user_id) JOIN refresh_tokens t ON t.session_id = s.id WHERE c.user_id = $1`,
        [account.id],
      );
      expect(rows).toEqual([
        {
          password_hash: expect.stringMatching(/^\$argon2id\$/),
          token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      ]);
      expect(JSON.stringify(rows)).not.toContain(PASSWORD);
      expect(JSON.stringify(rows)).not.toContain(token);
      await expect(
        sql("UPDATE refresh_tokens SET token_hash = $1 WHERE token_hash = $2", [token, rows[0].token_hash]),
      ).rejects.toThrow(/refresh_tokens_token_hash_check/);
    });

    it("answers a wrong password, an unknown user, a disabled user and one without a password alike", async () => {
      const disabled = await createAccount(database.owner);
      await sql("UPDATE users SET status = 'INACTIVE' WHERE id = $1", [disabled.id]);
      const invited = await createAccount(database.owner);
      await sql("DELETE FROM user_credentials WHERE user_id = $1", [invited.id]);

      const responses = [
        await browser.login(account.email, "wrong password"),
        await browser.login("nobody@example.test"),
        await browser.login("+910000000000"),
        await browser.login(disabled.email),
        await browser.login(invited.email),
      ];
      const [first] = responses;
      expect(first!.body).toMatchObject({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "The email, mobile number or password is incorrect",
        errors: [],
      });
      for (const { status, body, headers } of responses) {
        expect({ ...body, requestId: "", timestamp: "" }).toEqual({ ...first!.body, requestId: "", timestamp: "" });
        expect(status).toBe(401);
        expect(headers).not.toHaveProperty("set-cookie");
      }
    });

    it.each([
      ["missing fields", {}, ["identifier", "password"]],
      ["wrong types", { identifier: ["a"], password: 1 }, ["identifier", "password"]],
      ["an empty password", { identifier: "a@example.test", password: "" }, ["password"]],
      ["control characters", { identifier: "a\u0000@example.test", password: "x" }, ["identifier"]],
      ["an oversized password", { identifier: "a@example.test", password: "x".repeat(129) }, ["password"]],
      ["a business ID", { identifier: "a@example.test", password: "x", businessId: "1" }, ["businessId"]],
    ])("rejects %s", async (_case, body, fields) => {
      const response = await browser.http.post("/api/v1/auth/login").send(body);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("VALIDATION_FAILED");
      expect([...new Set(response.body.errors.map((e: { field: string }) => e.field))].sort()).toEqual(fields);
    });

    it("refuses a browser on another site", async () => {
      const response = await browser.http
        .post("/api/v1/auth/login")
        .set("Origin", "https://evil.example.com")
        .send({ identifier: account.email, password: PASSWORD });
      expect(response.status).toBe(403);
      expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(response.headers).not.toHaveProperty("set-cookie");
    });

    it("blocks an account after ten attempts, from any address, without affecting others", async () => {
      const attempts = await Promise.all(
        Array.from({ length: 10 }, () => new Browser(app).login(account.email, "wrong password")),
      );
      expect(attempts.map((r) => r.status)).toEqual(Array(10).fill(401));
      // Even with the right password and another spelling of the same email.
      const blocked = await new Browser(app).login(account.email.toUpperCase());
      expect(blocked.status).toBe(429);
      expect(blocked.body).toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: "Too many attempts. Try again later",
      });
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(800);
      const other = await createAccount(database.owner);
      expect((await browser.login(other.email)).status).toBe(200);
    });

    it("limits the attempts from one address across accounts", async () => {
      const attempts = await Promise.all(
        Array.from({ length: 61 }, (_, i) => browser.login(`guess-${i}@example.test`, "wrong password")),
      );
      expect(attempts.map((r) => r.status).sort()).toEqual([...Array<number>(60).fill(401), 429]);
    });

    it("deletes the user's long expired sessions", async () => {
      await browser.login(account.email);
      await sql("UPDATE sessions SET expires_at = now() - interval '2 days' WHERE user_id = $1", [account.id]);
      await browser.login(account.email);
      const { rows } = await sql("SELECT expires_at > now() AS open FROM sessions WHERE user_id = $1", [account.id]);
      expect(rows).toEqual([{ open: true }]);
    });
  });

  describe("access tokens", () => {
    const sign = (claims: object, options: object = {}) =>
      app.get(JwtService).signAsync(claims, { subject: account.id, ...options });

    beforeEach(async () => {
      await browser.login(account.email);
    });

    it("identify the user", async () => {
      const { status, body } = await browser.get(ME);
      expect(status).toBe(200);
      expect(body.data).toMatchObject({
        user: { id: account.id, name: "Test Person", email: account.email, status: "ACTIVE" },
        memberships: [{ businessId: shop.tenantId, role: { code: "STAFF" } }],
        activeBusinessId: shop.tenantId,
      });
      expect(JSON.stringify(body)).not.toMatch(/hash|argon2|secret/i);
    });

    it("are required", async () => {
      const response = await browser.http.get(ME);
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: "UNAUTHORIZED", message: "Authentication required" });
      expect((await browser.http.get(ME).set("Authorization", "Basic YTpi")).status).toBe(401);
    });

    it("are rejected when expired, forged, unsigned or altered", async () => {
      const { sid } = app.get(JwtService).decode<{ sid: string }>(browser.accessToken);
      expect((await browser.get(ME)).status).toBe(200);

      const [header, payload, signature] = browser.accessToken.split(".") as [string, string, string];
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const altered = encode({ ...app.get(JwtService).decode<object>(browser.accessToken), sub: shop.userId });
      const tokens = {
        expired: await sign({ sid }, { expiresIn: -1 }),
        otherSecret: await sign({ sid }, { secret: `${TEST_JWT_SECRET}!` }),
        otherAlgorithm: await sign({ sid }, { algorithm: "HS512" }),
        unsigned: `${encode({ alg: "none", typ: "JWT" })}.${payload}.`,
        altered: `${header}.${altered}.${signature}`,
        garbage: "garbage",
      };
      for (const [name, token] of Object.entries(tokens)) {
        browser.accessToken = token;
        expect([name, (await browser.get(ME)).status]).toEqual([name, 401]);
      }
    });

    it("do not work with the session of another user", async () => {
      const other = new Browser(app);
      await other.login((await createAccount(database.owner)).email);
      const { sid } = app.get(JwtService).decode<{ sid: string }>(other.accessToken);
      browser.accessToken = await sign({ sid });
      expect((await browser.get(ME)).status).toBe(401);
    });

    it("stop working at once when the user is disabled", async () => {
      await sql("UPDATE users SET status = 'INACTIVE' WHERE id = $1", [account.id]);
      expect((await browser.get(ME)).status).toBe(401);
      expect((await browser.refresh()).status).toBe(401);
    });
  });

  describe("refresh", () => {
    const useToken = (cookie: string) => new Browser(app).http.post("/api/v1/auth/refresh").set("Cookie", cookie);
    let first: string;

    beforeEach(async () => {
      first = refreshCookie(await browser.login(account.email));
    });

    it("returns a new access token and replaces the refresh token", async () => {
      const response = await browser.refresh();
      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({ user: { id: account.id }, activeBusinessId: shop.tenantId });
      expect(refreshCookie(response)).toMatch(/^shop_erp_refresh=[\w-]{43}$/);
      expect(refreshCookie(response)).not.toBe(first);
      expect((await browser.get(ME)).status).toBe(200);
      expect((await browser.refresh()).status).toBe(200);
    });

    it("does not extend the session", async () => {
      const expiry = () => sql("SELECT expires_at FROM sessions WHERE user_id = $1", [account.id]);
      const before = (await expiry()).rows;
      await browser.refresh();
      expect((await expiry()).rows).toEqual(before);
    });

    it("rejects a missing, malformed or unknown token and clears the cookie", async () => {
      for (const cookie of ["", "shop_erp_refresh=x", `shop_erp_refresh=${"A".repeat(43)}`]) {
        const response = await useToken(cookie);
        expect(response.status).toBe(401);
        expect(response.body.code).toBe("SESSION_ENDED");
        expect(response.headers["set-cookie"]).toEqual([expect.stringMatching(/^shop_erp_refresh=;.*1970/)]);
      }
    });

    it("rejects the token of an expired session", async () => {
      await sql("UPDATE sessions SET expires_at = now() WHERE user_id = $1", [account.id]);
      expect((await browser.refresh()).status).toBe(401);
      expect((await browser.get(ME)).status).toBe(401);
    });

    it("rejects the token of a revoked session", async () => {
      await sql("UPDATE sessions SET revoked_at = now() WHERE user_id = $1", [account.id]);
      expect((await browser.refresh()).status).toBe(401);
    });

    it("gives simultaneous requests one new token and keeps the session", async () => {
      const responses = await Promise.all(Array.from({ length: 6 }, () => useToken(first)));
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
      const conflict = responses.find((r) => r.status === 409)!;
      expect(conflict.body.code).toBe("REFRESH_CONFLICT");
      // The cookie of the request that succeeded must survive.
      expect(conflict.headers).not.toHaveProperty("set-cookie");
      const { rows } = await sql(
        `SELECT count(*)::int AS tokens FROM refresh_tokens t JOIN sessions s ON s.id = t.session_id
         WHERE s.user_id = $1 AND t.used_at IS NULL`,
        [account.id],
      );
      expect(rows).toEqual([{ tokens: 1 }]);
      const winner = refreshCookie(responses.find((r) => r.status === 200)!);
      expect((await useToken(winner)).status).toBe(200);
    });

    it("never accepts a used token, and ends the session when one is used again later", async () => {
      await browser.refresh();
      expect((await useToken(first)).status).toBe(409);
      expect((await browser.get(ME)).status).toBe(200);

      await sql(
        `UPDATE refresh_tokens t SET used_at = now() - interval '1 minute' FROM sessions s
         WHERE s.id = t.session_id AND s.user_id = $1 AND used_at IS NOT NULL`,
        [account.id],
      );
      const replay = await useToken(first);
      expect(replay.status).toBe(401);
      expect(replay.body.code).toBe("SESSION_ENDED");
      // Whoever holds the newest tokens is signed out too.
      expect((await browser.get(ME)).status).toBe(401);
      expect((await browser.refresh()).status).toBe(401);
      expect(logger.lines.some((l) => l.includes("Refresh token reused") && l.includes(account.id))).toBe(true);
    });

    it("refuses a browser on another site and keeps the session", async () => {
      const response = await browser.http.post("/api/v1/auth/refresh").set("Origin", "https://evil.example.com");
      expect(response.status).toBe(403);
      expect((await browser.refresh()).status).toBe(200);
    });
  });

  describe("logout", () => {
    it("ends the session, its access token and its refresh token", async () => {
      const cookie = refreshCookie(await browser.login(account.email));
      const response = await browser.http.post("/api/v1/auth/logout");
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ success: true, message: "Signed out", data: null, meta: null });
      expect(response.headers["set-cookie"]).toEqual([expect.stringMatching(/^shop_erp_refresh=;.*1970/)]);

      expect((await browser.get(ME)).status).toBe(401);
      const reuse = await browser.http.post("/api/v1/auth/refresh").set("Cookie", cookie);
      expect(reuse.status).toBe(401);
    });

    it("succeeds without a session and can be repeated", async () => {
      expect((await browser.http.post("/api/v1/auth/logout")).status).toBe(200);
      await browser.login(account.email);
      expect((await browser.http.post("/api/v1/auth/logout")).status).toBe(200);
      expect((await browser.http.post("/api/v1/auth/logout")).status).toBe(200);
    });

    it("leaves other sessions alone", async () => {
      const other = new Browser(app);
      await other.login(account.email);
      await browser.login(account.email);
      await browser.http.post("/api/v1/auth/logout");
      expect((await other.get(ME)).status).toBe(200);
    });

    it("ends every session of the user, and only theirs, with logout-all", async () => {
      const colleague = new Browser(app);
      await colleague.login((await createAccount(database.owner)).email);
      const browsers = [browser, new Browser(app), new Browser(app)];
      for (const each of browsers) await each.login(account.email);

      expect((await browser.http.post("/api/v1/auth/logout-all")).status).toBe(401);
      expect((await browser.post("/api/v1/auth/logout-all")).status).toBe(200);
      for (const each of browsers) {
        expect((await each.get(ME)).status).toBe(401);
        expect((await each.refresh()).status).toBe(401);
      }
      expect((await colleague.get(ME)).status).toBe(200);
      expect((await browser.login(account.email)).status).toBe(200);
    });
  });

  it("writes no password, token, secret or identifier to the log", async () => {
    logger.lines.length = 0;
    await browser.login(account.email, "a-wrong-password");
    const cookie = refreshCookie(await browser.login(account.email));
    const { accessToken } = browser;
    await browser.refresh();
    await browser.get("/api/v1/missing");
    await browser.post("/api/v1/auth/logout-all");

    const log = logger.lines.join("\n");
    expect(log).toMatch(/Sign-in failed[\s\S]*Signed in[\s\S]*Signed out everywhere/);
    for (const secret of ["a-wrong-password", PASSWORD, cookie.split("=")[1]!, accessToken, TEST_JWT_SECRET]) {
      expect(log).not.toContain(secret);
    }
    expect(log).not.toContain(account.email);
  });
});
