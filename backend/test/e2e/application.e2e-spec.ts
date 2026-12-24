import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Body, ConflictException, Controller, Get, HttpCode, InternalServerErrorException, Post } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { IsString } from "class-validator";
import request from "supertest";
import { ApiSuccess } from "../../src/common/types/api-response.ts";
import { Public } from "../../src/modules/access/index.ts";
import { ApplicationDatabase, LogRecorder, createApplication } from "../support/application.ts";

class ProbeDto {
  @IsString()
  name!: string;
}

/** Exists only in this test, to exercise the global pipe, interceptor and filter. */
@Public()
@Controller("probe")
class ProbeController {
  @Post()
  @HttpCode(200)
  echo(@Body() body: ProbeDto) {
    return { name: body.name, isDto: body instanceof ProbeDto };
  }

  @Get("page")
  page() {
    return new ApiSuccess([1], { message: "Listed", meta: { total: 1 } });
  }

  @Get("nothing")
  nothing() {}

  @Get("conflict")
  conflict() {
    throw new ConflictException({ code: "STOCK_INSUFFICIENT", message: "Not enough stock" });
  }

  @Get("crash")
  crash() {
    throw new Error("password=hunter2 at db.internal");
  }

  @Get("internal")
  internal() {
    throw new InternalServerErrorException("relation users does not exist");
  }
}

const UUID = /^[0-9a-f-]{36}$/;

describe("application", () => {
  let database: ApplicationDatabase;
  let app: NestExpressApplication;
  const logger = new LogRecorder();
  const client = () => request(app.getHttpServer());

  beforeAll(async () => {
    database = await ApplicationDatabase.create();
    app = await createApplication(
      { DATABASE_URL: database.url, NODE_ENV: "production", CORS_ORIGIN: "https://app.example.com" },
      { controllers: [ProbeController], logger },
    );
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  describe("health", () => {
    it("reports the application and database", async () => {
      const { body } = await client().get("/api/v1/health").expect(200);
      expect(body).toEqual({
        success: true,
        message: "Application is healthy",
        data: { status: "ok", database: "connected" },
        meta: null,
      });
    });

    it("answers 503 during an outage, stays live, and recovers", async () => {
      await database.refuseConnections();
      try {
        const { body } = await client().get("/api/v1/health").expect(503);
        expect(body).toMatchObject({
          success: false,
          code: "DATABASE_UNAVAILABLE",
          message: "Database is unavailable",
        });
        expect(JSON.stringify(body)).not.toContain(database.owner.name);
        await client().get("/api/v1/health/live").expect(200);
      } finally {
        await database.acceptConnections();
      }
      await client().get("/api/v1/health").expect(200);
    });

    it("exists only under the versioned prefix", async () => {
      await client().get("/health").expect(404);
      await client().get("/api/health").expect(404);
    });
  });

  describe("responses", () => {
    it("wraps plain data and passes a DTO instance to the handler", async () => {
      const { body } = await client().post("/api/v1/probe").send({ name: "a" }).expect(200);
      expect(body).toEqual({
        success: true,
        message: "Request completed successfully",
        data: { name: "a", isDto: true },
        meta: null,
      });
    });

    it("does not wrap a prepared response again", async () => {
      const { body } = await client().get("/api/v1/probe/page").expect(200);
      expect(body).toEqual({ success: true, message: "Listed", data: [1], meta: { total: 1 } });
    });

    it("returns null data when the handler returns nothing", async () => {
      const { body } = await client().get("/api/v1/probe/nothing").expect(200);
      expect(body).toMatchObject({ success: true, data: null });
    });
  });

  describe("errors", () => {
    it("describes invalid and unexpected fields", async () => {
      const { body, headers } = await client()
        .post("/api/v1/probe?email=a@example.test")
        .send({ name: 1, tenantId: "x" })
        .expect(400);
      expect(body).toEqual({
        success: false,
        statusCode: 400,
        code: "VALIDATION_FAILED",
        message: "Validation failed",
        errors: expect.arrayContaining([
          { field: "name", message: "name must be a string" },
          { field: "tenantId", message: "property tenantId should not exist" },
        ]),
        requestId: expect.stringMatching(UUID),
        timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
        path: "/api/v1/probe",
      });
      expect(headers["x-request-id"]).toBe((body as { requestId: string }).requestId);
    });

    it("keeps the code and message of a deliberate exception", async () => {
      const { body } = await client().get("/api/v1/probe/conflict").expect(409);
      expect(body).toMatchObject({ statusCode: 409, code: "STOCK_INSUFFICIENT", message: "Not enough stock" });
    });

    it.each(["crash", "internal"])("hides the cause of an unexpected error (%s) but logs it", async (route) => {
      logger.lines.length = 0;
      const { body, text } = await client().get(`/api/v1/probe/${route}`).expect(500);
      expect(body).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Internal server error", errors: [] });
      expect(text).not.toMatch(/hunter2|db\.internal|relation|probe\.|\.ts/);
      const { requestId } = body as { requestId: string };
      expect(logger.lines.filter((line) => line.includes(requestId))).toEqual([
        expect.stringMatching(/hunter2|relation users/),
      ]);
    });

    it("uses the same structure for unknown routes and unreadable bodies", async () => {
      const missing = await client().get("/api/v1/missing").expect(404);
      expect(missing.body).toMatchObject({ success: false, code: "NOT_FOUND", requestId: expect.stringMatching(UUID) });

      const malformed = await client().post("/api/v1/probe").type("json").send('{"name":').expect(400);
      expect(malformed.body).toMatchObject({ success: false, code: "BAD_REQUEST" });

      const oversized = await client()
        .post("/api/v1/probe")
        .send({ name: "x".repeat(200_000) })
        .expect(413);
      expect(oversized.body).toMatchObject({ success: false, code: "PAYLOAD_TOO_LARGE" });
    });
  });

  describe("security headers and CORS", () => {
    it("sends protective headers and hides the framework", async () => {
      const { headers } = await client().get("/api/v1/health/live");
      expect(headers).toMatchObject({ "x-content-type-options": "nosniff" });
      expect(headers).toHaveProperty("strict-transport-security");
      expect(headers).not.toHaveProperty("x-powered-by");
    });

    it("allows only the listed origins, without credentials", async () => {
      const preflight = (origin: string) =>
        client().options("/api/v1/probe").set("Origin", origin).set("Access-Control-Request-Method", "POST");
      const allowed = await preflight("https://app.example.com").expect(204);
      expect(allowed.headers["access-control-allow-origin"]).toBe("https://app.example.com");
      expect(allowed.headers).not.toHaveProperty("access-control-allow-credentials");
      const denied = await preflight("https://evil.example.com");
      expect(denied.headers).not.toHaveProperty("access-control-allow-origin");
    });

    it("does not let even a listed origin send the header that cookie endpoints require", async () => {
      const { headers } = await client()
        .options("/api/v1/auth/refresh")
        .set("Origin", "https://app.example.com")
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "x-csrf-protection");
      expect(headers["access-control-allow-headers"]).toMatch(/authorization/i);
      expect(headers["access-control-allow-headers"]).not.toMatch(/csrf/i);
    });
  });
});
