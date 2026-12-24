import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PasswordResetService } from "../../src/modules/auth/index.ts";
import { type Account, Browser, PASSWORD, createAccount } from "../support/accounts.ts";
import { ApplicationDatabase, createApplication } from "../support/application.ts";

const ME = "/api/v1/auth/me";
const NEW_PASSWORD = "another good password";

describe("passwords", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  let account: Account;
  let browser: Browser;
  const sql = (text: string, values: unknown[] = []) => database.owner.pool.query(text, values);

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication({ DATABASE_URL: database.url, TRUST_PROXY_HOPS: "1" });
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
  beforeEach(async () => {
    account = await createAccount(database.owner);
    browser = new Browser(app);
    await browser.login(account.email);
  });

  describe("change", () => {
    const change = (from: Browser, currentPassword: string, newPassword: string) =>
      from.post("/api/v1/auth/change-password", { currentPassword, newPassword });

    it("replaces the password, keeps this session and ends the others", async () => {
      const other = new Browser(app);
      await other.login(account.email);

      const response = await change(browser, PASSWORD, NEW_PASSWORD);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ success: true, message: "Password changed", data: null, meta: null });
      expect((await browser.get(ME)).status).toBe(200);
      expect((await browser.refresh()).status).toBe(200);
      expect((await other.get(ME)).status).toBe(401);
      expect((await other.refresh()).status).toBe(401);

      expect((await other.login(account.email, PASSWORD)).status).toBe(401);
      expect((await other.login(account.email, NEW_PASSWORD)).status).toBe(200);
    });

    it("requires a signed-in user", async () => {
      expect((await change(new Browser(app), PASSWORD, NEW_PASSWORD)).status).toBe(401);
    });

    it.each([
      ["a wrong current password", "not the password", NEW_PASSWORD, "currentPassword"],
      ["the same password", PASSWORD, PASSWORD, "newPassword"],
      ["a short password", PASSWORD, "short", "newPassword"],
      ["a common password", PASSWORD, "Password@1234", "newPassword"],
    ])("rejects %s", async (_case, current, replacement, field) => {
      const response = await change(browser, current, replacement);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ field }] });
      expect((await new Browser(app).login(account.email)).status).toBe(200);
    });

    it("limits guesses of the current password", async () => {
      for (let i = 0; i < 10; i++) expect((await change(browser, "wrong", NEW_PASSWORD)).status).toBe(400);
      expect((await change(browser, PASSWORD, NEW_PASSWORD)).status).toBe(429);
    });

    it("lets one of two simultaneous changes win", async () => {
      const responses = await Promise.all([
        change(browser, PASSWORD, NEW_PASSWORD),
        change(browser, PASSWORD, "yet another password"),
      ]);
      expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    });

    it("leaves no session of the old password behind when signing in at the same time", async () => {
      const others = Array.from({ length: 8 }, () => new Browser(app));
      const [changed] = await Promise.all([
        change(browser, PASSWORD, NEW_PASSWORD),
        ...others.map((other) => other.login(account.email, PASSWORD)),
      ]);
      expect(changed.status).toBe(200);
      for (const other of others) expect((await other.get(ME)).status).toBe(401);
      expect((await browser.get(ME)).status).toBe(200);
    });
  });

  describe("reset", () => {
    let resets: PasswordResetService;
    const tokenFor = async (identifier: string) => (await resets.issue(identifier))!.token;
    beforeAll(() => {
      resets = app.get(PasswordResetService);
    });

    it("sets a new password and ends every session", async () => {
      const token = await tokenFor(account.email);
      await resets.redeem(token, NEW_PASSWORD);
      expect((await browser.get(ME)).status).toBe(401);
      expect((await browser.login(account.email, PASSWORD)).status).toBe(401);
      expect((await browser.login(account.email, NEW_PASSWORD)).status).toBe(200);
    });

    it("stores only a hash of the token", async () => {
      const token = await tokenFor(account.phone);
      const { rows } = await sql("SELECT * FROM password_reset_tokens WHERE user_id = $1", [account.id]);
      expect(rows).toEqual([expect.objectContaining({ token_hash: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
      expect(JSON.stringify(rows)).not.toContain(token);
    });

    it("works once, even for simultaneous requests", async () => {
      const token = await tokenFor(account.email);
      const results = await Promise.allSettled([
        resets.redeem(token, NEW_PASSWORD),
        resets.redeem(token, "yet another password"),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      await expect(resets.redeem(token, NEW_PASSWORD)).rejects.toThrow(/invalid or has expired/);
    });

    it("rejects expired, replaced and unknown tokens, and those of a disabled user", async () => {
      const replaced = await tokenFor(account.email);
      const current = await tokenFor(account.email);
      await expect(resets.redeem(replaced, NEW_PASSWORD)).rejects.toThrow(/invalid or has expired/);
      await expect(resets.redeem("unknown", NEW_PASSWORD)).rejects.toThrow(/invalid or has expired/);

      await sql("UPDATE users SET status = 'INACTIVE' WHERE id = $1", [account.id]);
      await expect(resets.redeem(current, NEW_PASSWORD)).rejects.toThrow(/invalid or has expired/);
      await sql("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [account.id]);

      await sql("UPDATE password_reset_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1", [
        account.id,
      ]);
      await expect(resets.redeem(current, NEW_PASSWORD)).rejects.toThrow(/invalid or has expired/);
      expect((await browser.get(ME)).status).toBe(200);
    });

    it("keeps the token when the new password is refused", async () => {
      const token = await tokenFor(account.email);
      await expect(resets.redeem(token, "short")).rejects.toThrow("Validation failed");
      await resets.redeem(token, NEW_PASSWORD);
    });

    it("is cancelled by a password change", async () => {
      const token = await tokenFor(account.email);
      await browser.post("/api/v1/auth/change-password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      await expect(resets.redeem(token, "yet another password")).rejects.toThrow(/invalid or has expired/);
    });

    it("does not deadlock with a password change at the same time", async () => {
      const token = await tokenFor(account.email);
      const [changed, reset] = await Promise.allSettled([
        browser.post("/api/v1/auth/change-password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
        resets.redeem(token, "yet another password"),
      ]);
      // Either may come first, but neither fails unexpectedly.
      expect(changed).toMatchObject({ status: "fulfilled" });
      expect([200, 400, 401]).toContain((changed as PromiseFulfilledResult<{ status: number }>).value.status);
      if (reset.status === "rejected") expect(String(reset.reason)).toMatch(/invalid or has expired/);
    });

    it("issues nothing for unknown or disabled users", async () => {
      await sql("UPDATE users SET status = 'INACTIVE' WHERE id = $1", [account.id]);
      await expect(resets.issue(account.email)).resolves.toBeUndefined();
      await expect(resets.issue("nobody@example.test")).resolves.toBeUndefined();
    });
  });
});
