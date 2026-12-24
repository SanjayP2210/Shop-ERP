import { describe, expect, it, jest } from "@jest/globals";
import type { ExecutionContext } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Environment } from "../../config/environment.ts";
import { clientNetwork } from "./rate-limit.guard.ts";
import { RefreshCookie } from "./refresh-cookie.ts";
import { SameOriginGuard } from "./same-origin.guard.ts";
import { createToken, hashToken } from "./tokens.ts";

describe("RefreshCookie", () => {
  const token = createToken();
  const cookieFor = (NODE_ENV: string) => new RefreshCookie({ API_PREFIX: "api", NODE_ENV } as Environment);
  const read = (cookie?: string) => cookieFor("production").read({ headers: { cookie } } as Request);

  it("is hidden from scripts, other sites and other paths, and needs https in production", () => {
    const cookie = jest.fn();
    const expires = new Date();
    for (const environment of ["production", "development"]) {
      cookieFor(environment).write({ cookie } as unknown as Response, token, expires);
      expect(cookie).toHaveBeenLastCalledWith("shop_erp_refresh", token, {
        httpOnly: true,
        secure: environment === "production",
        sameSite: "strict",
        path: "/api/v1/auth",
        expires,
      });
    }
  });

  it("finds a well-formed token among other cookies", () => {
    expect(read(`a=1; shop_erp_refresh=${token}; b=2`)).toBe(token);
    expect(read(`other_shop_erp_refresh=${token}`)).toBeUndefined();
    expect(read("shop_erp_refresh=short")).toBeUndefined();
    expect(read()).toBeUndefined();
  });
});

describe("clientNetwork", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
    ["2001:db8:1:2::9", "2001:db8:1:2"],
    ["2001:db8::9", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
  ])("groups %s as %s", (address, network) => {
    expect(clientNetwork(address)).toBe(network);
  });
});

describe("tokens", () => {
  it("are unique, and stored as a hash that does not contain them", () => {
    const token = createToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(createToken()).not.toBe(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("SameOriginGuard", () => {
  const check = (origin?: string) =>
    new SameOriginGuard().canActivate({
      switchToHttp: () => ({ getRequest: () => ({ headers: { origin }, host: "erp.example.com" }) }),
    } as unknown as ExecutionContext);

  it("allows the application's own origin and clients that send none", () => {
    expect(check("https://erp.example.com")).toBe(true);
    expect(check()).toBe(true);
  });

  it.each(["https://evil.example.com", "https://erp.example.com:8443", "null"])("rejects %s", (origin) => {
    expect(() => check(origin)).toThrow("Requests from this origin are not allowed");
  });
});
