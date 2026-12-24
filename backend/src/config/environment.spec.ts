import { describe, expect, it } from "@jest/globals";
import { Environment, EnvironmentError, parseEnvironment } from "./environment.ts";

const REQUIRED = { NODE_ENV: "development", DATABASE_URL: "postgresql://app:s3cret@localhost:5432/shop_erp" };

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
    expect(environment).toEqual({ ...REQUIRED, PORT: 3000, API_PREFIX: "api", CORS_ORIGIN: [], LOG_LEVEL: "log" });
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

  it("does not keep unrelated process variables", () => {
    expect(parseEnvironment({ ...REQUIRED, OTHER_SECRET: "x" })).not.toHaveProperty("OTHER_SECRET");
  });

  it("names every missing required variable", () => {
    const message = failure({});
    expect(message).toContain("NODE_ENV");
    expect(message).toContain("DATABASE_URL");
  });

  it.each([
    ["NODE_ENV", "staging"],
    ["PORT", "http"],
    ["PORT", ""],
    ["PORT", "70000"],
    ["API_PREFIX", "/api/"],
    ["LOG_LEVEL", "loud"],
    ["DATABASE_URL", "mysql://app:s3cret@localhost/shop_erp"],
    ["CORS_ORIGIN", "*"],
    ["CORS_ORIGIN", "https://app.example.com/path"],
    ["CORS_ORIGIN", "https://ok.example.com,ftp://files.example.com"],
  ])("rejects %s=%j", (name, value) => {
    const message = failure({ ...REQUIRED, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain("s3cret");
  });

  it("requires https origins in production only", () => {
    const variables = { ...REQUIRED, CORS_ORIGIN: "http://app.example.com" };
    expect(() => parseEnvironment(variables)).not.toThrow();
    expect(failure({ ...variables, NODE_ENV: "production" })).toContain("CORS_ORIGIN");
  });
});
