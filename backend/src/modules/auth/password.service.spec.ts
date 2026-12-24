import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { PasswordService } from "./password.service.ts";

const service = new PasswordService();
const user = { email: "rakesh@example.test", phone: "+919800000001" };

describe("PasswordService", () => {
  it("hashes with Argon2id and a salt of its own", async () => {
    const [first, second] = await Promise.all([service.hash("correct horse"), service.hash("correct horse")]);
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toContain("correct horse");
    expect(first).not.toBe(second);
  });

  it("accepts only the right password", async () => {
    const hash = await service.hash("correct horse");
    await expect(service.verify("correct horse", hash)).resolves.toBe(true);
    await expect(service.verify("Correct horse", hash)).resolves.toBe(false);
  });

  it("treats equivalent Unicode forms as the same password", async () => {
    await expect(service.verify("cafe\u0301 au lait", await service.hash("caf\u00e9 au lait"))).resolves.toBe(true);
  });

  it("is false, after the same work, when there is no hash", async () => {
    await expect(service.verify("anything", undefined)).resolves.toBe(false);
  });

  it.each(["correct horse", "x7#kP2m!qL9z", "પાસવર્ડ સુરક્ષિત છે"])("allows %j", (password) => {
    expect(() => service.assertAcceptable(password, user)).not.toThrow();
  });

  it.each([
    ["short", "elevenchars"],
    ["long", "ab1!".repeat(33)],
    ["common", "Password@123"],
    ["repetitive", "abababababab"],
    ["the email name", "my-Rakesh-2026"],
    ["the phone number", "call +919800000001"],
  ])("rejects a password that is %s", (_reason, password) => {
    expect(() => service.assertAcceptable(password, user)).toThrow(BadRequestException);
  });

  it("does not require a phone or email", () => {
    expect(() => service.assertAcceptable("correct horse", { email: null, phone: null })).not.toThrow();
  });
});
