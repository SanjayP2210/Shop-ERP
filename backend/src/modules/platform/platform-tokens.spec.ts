import { describe, expect, it } from "@jest/globals";
import { JwtService } from "@nestjs/jwt";
import type { Environment } from "../../config/environment.ts";
import { lockMinutes } from "./platform-lock.ts";
import { PlatformTokens } from "./platform-tokens.ts";

const SECRET = "platform-secret-that-is-long-enough-0";
const CLAIMS = { sub: "administrator", sid: "session" };
const VALID = {
  secret: SECRET,
  issuer: "shop-erp/platform-auth",
  audience: "shop-erp-platform",
  expiresIn: 60,
  header: { alg: "HS256", typ: "platform-access+jwt" },
};
const tokens = new PlatformTokens({ PLATFORM_JWT_SECRET: SECRET } as Environment);

describe("PlatformTokens", () => {
  it("accepts its own tokens, which last ten minutes", async () => {
    const token = await tokens.sign(CLAIMS);
    expect(await tokens.verify(token)).toMatchObject(CLAIMS);
    const { iat, exp } = new JwtService().decode<{ iat: number; exp: number }>(token);
    expect(exp - iat).toBe(600);
  });

  it("accepts a token only if everything about it is right", async () => {
    const jwt = new JwtService();
    expect(await tokens.verify(await jwt.signAsync(CLAIMS, VALID))).toMatchObject(CLAIMS);
    for (const wrong of [
      { secret: "another-secret-that-is-long-enough-00" },
      { issuer: "shop-erp/business-auth" },
      { audience: "shop-erp-business" },
      { header: { alg: "HS256", typ: "JWT" } },
      { algorithm: "HS384", header: { alg: "HS384", typ: "platform-access+jwt" } },
      { expiresIn: -1 },
    ] as const) {
      expect(await tokens.verify(await jwt.signAsync(CLAIMS, { ...VALID, ...wrong }))).toBeUndefined();
    }
    expect(await tokens.verify("not a token")).toBeUndefined();
  });
});

describe("lockMinutes", () => {
  it("allows four mistakes and then waits longer each time, but never more than 15 minutes", () => {
    expect([1, 4, 5, 6, 7, 8, 9, 10, 1_000].map(lockMinutes)).toEqual([0, 0, 1, 2, 4, 8, 15, 15, 15]);
  });
});
