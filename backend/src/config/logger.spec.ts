import { describe, expect, it } from "@jest/globals";
import { createLogger } from "./logger.ts";

describe("createLogger", () => {
  it("logs the configured level and anything more severe", () => {
    const logger = createLogger({ LOG_LEVEL: "warn", NODE_ENV: "development" });
    expect((["fatal", "error", "warn"] as const).every((level) => logger.isLevelEnabled(level))).toBe(true);
    expect((["log", "debug", "verbose"] as const).some((level) => logger.isLevelEnabled(level))).toBe(false);
  });
});
