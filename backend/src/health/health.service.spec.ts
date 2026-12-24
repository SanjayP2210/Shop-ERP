import { describe, expect, it, jest } from "@jest/globals";
import { Logger, ServiceUnavailableException } from "@nestjs/common";
import type { DatabaseService } from "../database/database.service.ts";
import { HealthService } from "./health.service.ts";

const serviceWith = (ping: () => Promise<void>) => new HealthService({ ping } as DatabaseService);

describe("HealthService", () => {
  it("reports a reachable database", async () => {
    await expect(serviceWith(() => Promise.resolve()).readiness()).resolves.toEqual({
      status: "ok",
      database: "connected",
    });
  });

  it("answers 503 without the cause when the database is unreachable", async () => {
    const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const error = await serviceWith(() => Promise.reject(new Error("no route to db.internal:5432")))
      .readiness()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify((error as ServiceUnavailableException).getResponse())).not.toContain("db.internal");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("db.internal"));
    log.mockRestore();
  });
});
