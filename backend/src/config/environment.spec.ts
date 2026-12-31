import { describe, expect, it } from "@jest/globals";
import { Environment, EnvironmentError, parseEnvironment } from "./environment.ts";

const REQUIRED = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://app:s3cret@localhost:5432/shop_erp",
  JWT_ACCESS_SECRET: "s3cret".repeat(6),
};

function failure(variables: NodeJS.ProcessEnv): string {
  try {
    parseEnvironment(variables);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentError);
    return (error as Error).message;
  }
  throw new Error("expected the configuration to be rejected");
}

describe("parseEnvironment", () => {
  it("applies defaults to optional variables", () => {
    const environment = parseEnvironment(REQUIRED);
    expect(environment).toBeInstanceOf(Environment);
    expect(environment).toEqual({
      ...REQUIRED,
      PORT: 3000,
      API_PREFIX: "api",
      CORS_ORIGIN: [],
      TRUST_PROXY_HOPS: 0,
      JWT_ACCESS_EXPIRES_IN: 900,
      JWT_REFRESH_EXPIRES_IN: 604_800,
      SESSION_ABSOLUTE_EXPIRES_IN: 2_592_000,
      PASSWORD_RESET_EXPIRES_IN: 1_800,
      LOG_LEVEL: "log",
    });
  });

  it("converts the port and splits the origins", () => {
    const environment = parseEnvironment({
      ...REQUIRED,
      PORT: "8080",
      CORS_ORIGIN: "http://localhost:5173, https://app.example.com",
    });
    expect(environment.PORT).toBe(8080);
    expect(environment.CORS_ORIGIN).toEqual(["http://localhost:5173", "https://app.example.com"]);
  });

  it("converts durations to seconds", () => {
    const environment = parseEnvironment({ ...REQUIRED, JWT_ACCESS_EXPIRES_IN: "90s", JWT_REFRESH_EXPIRES_IN: "12h" });
    expect(environment.JWT_ACCESS_EXPIRES_IN).toBe(90);
    expect(environment.JWT_REFRESH_EXPIRES_IN).toBe(43_200);
  });

  it("does not keep unrelated process variables", () => {
    expect(parseEnvironment({ ...REQUIRED, OTHER_SECRET: "x" })).not.toHaveProperty("OTHER_SECRET");
  });

  it("names every missing required variable", () => {
    const message = failure({});
    expect(message).toContain("NODE_ENV");
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("JWT_ACCESS_SECRET");
  });

  it.each([
    ["NODE_ENV", "staging"],
    ["PORT", "http"],
    ["PORT", ""],
    ["PORT", "70000"],
    ["API_PREFIX", "/api/"],
    ["LOG_LEVEL", "loud"],
    ["DATABASE_URL", "mysql://app:s3cret@localhost/shop_erp"],
    ["JWT_ACCESS_SECRET", "s3cret-but-short"],
    ["JWT_ACCESS_EXPIRES_IN", "15"],
    ["JWT_ACCESS_EXPIRES_IN", "0m"],
    ["JWT_ACCESS_EXPIRES_IN", "2h"],
    ["JWT_REFRESH_EXPIRES_IN", "31d"],
    ["SESSION_ABSOLUTE_EXPIRES_IN", "31d"],
    ["PASSWORD_RESET_EXPIRES_IN", "soon"],
    ["TRUST_PROXY_HOPS", "all"],
    ["CORS_ORIGIN", "*"],
    ["CORS_ORIGIN", "https://app.example.com/path"],
    ["CORS_ORIGIN", "https://ok.example.com,ftp://files.example.com"],
  ])("rejects %s=%j", (name, value) => {
    const message = failure({ ...REQUIRED, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain("s3cret");
  });

  describe("platform", () => {
    const PLATFORM = {
      PLATFORM_DATABASE_URL: "postgresql://platform:s3cret@localhost:5432/shop_erp",
      PLATFORM_JWT_SECRET: "other-s3cret".repeat(3),
    };

    it("is optional, and set to nothing means not set", () => {
      const environment = parseEnvironment({ ...REQUIRED, PLATFORM_DATABASE_URL: "", PLATFORM_JWT_SECRET: "" });
      expect(environment.PLATFORM_DATABASE_URL).toBeUndefined();
      expect(environment.PLATFORM_JWT_SECRET).toBeUndefined();
      expect(parseEnvironment({ ...REQUIRED, ...PLATFORM })).toMatchObject(PLATFORM);
    });

    it.each([
      ["only the connection", { PLATFORM_JWT_SECRET: "" }, "must be set together"],
      ["only the key", { PLATFORM_DATABASE_URL: "" }, "must be set together"],
      ["the key of business users", { PLATFORM_JWT_SECRET: REQUIRED.JWT_ACCESS_SECRET }, "must differ"],
      ["the role of business users", { PLATFORM_DATABASE_URL: REQUIRED.DATABASE_URL }, "another role"],
      ["a short key", { PLATFORM_JWT_SECRET: "s3cret" }, "at least 32"],
      ["another database", { PLATFORM_DATABASE_URL: "mysql://s3cret" }, "postgresql://"],
    ])("rejects %s", (_what, variables, expected) => {
      const message = failure({ ...REQUIRED, ...PLATFORM, ...variables });
      expect(message).toContain(expected);
      expect(message).not.toContain("s3cret");
    });
  });

  it("requires https origins in production only", () => {
    const variables = { ...REQUIRED, CORS_ORIGIN: "http://app.example.com" };
    expect(() => parseEnvironment(variables)).not.toThrow();
    expect(failure({ ...variables, NODE_ENV: "production" })).toContain("CORS_ORIGIN");
  });
});
