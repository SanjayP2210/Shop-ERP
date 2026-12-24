import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Controller, Get } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { DatabaseService } from "../../src/database/database.service.ts";
import { Public } from "../../src/modules/access/index.ts";
import { ApplicationDatabase, LogRecorder, createApplication } from "../support/application.ts";
import { databaseUrl } from "../support/database.ts";
import { type Shop, createShop } from "../support/fixtures.ts";

/** Queries the database some time after the request arrived. */
@Public()
@Controller("slow")
class SlowController {
  static onRequest = (): void => undefined;

  constructor(private readonly database: DatabaseService) {}

  @Get()
  async query() {
    SlowController.onRequest();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await this.database.ping();
  }
}

describe("database integration", () => {
  let database: ApplicationDatabase;
  beforeAll(async () => {
    database = await ApplicationDatabase.create();
  });
  afterAll(async () => {
    await database?.drop();
  });

  describe("lifecycle", () => {
    it("connects on startup and closes every connection on shutdown", async () => {
      const logger = new LogRecorder();
      const app = await createApplication({ DATABASE_URL: database.url }, { logger });
      expect(await database.connectionCount()).toBe(1);
      await app.close();
      expect(await database.connectionCount()).toBe(0);
      const messages = logger.lines.join("\n");
      expect(messages).toMatch(/Database connected[\s\S]*Shutting down[\s\S]*Database disconnected/);
    });

    it("lets a request in progress use the database before shutting down", async () => {
      const app = await createApplication({ DATABASE_URL: database.url }, { controllers: [SlowController] });
      await app.listen(0, "127.0.0.1");
      const arrived = new Promise<void>((resolve) => (SlowController.onRequest = resolve));
      const response = fetch(`${await app.getUrl()}/api/v1/slow`);
      await arrived;
      const closing = Date.now();
      await app.close();
      expect((await response).status).toBe(200);
      expect(Date.now() - closing).toBeLessThan(3_000);
    });

    it("reads and writes instants correctly when the server is not in UTC", async () => {
      await database.owner.pool.query(`ALTER DATABASE ${database.owner.name} SET TimeZone = 'Asia/Kolkata'`);
      const app = await createApplication({ DATABASE_URL: database.url });
      const sent = new Date();
      const [row] = await app.get(DatabaseService).unscoped.$queryRaw<{ now: Date; written: number }[]>`
        SELECT now(), extract(epoch FROM ${sent}::timestamptz)::float8 AS written`;
      expect(Math.abs(row!.now.getTime() - sent.getTime())).toBeLessThan(60_000);
      expect(row!.written).toBeCloseTo(sent.getTime() / 1_000, 2);
      await app.close();
    });

    it("refuses to start when the server is unreachable, without revealing the password", async () => {
      const error = await createApplication({ DATABASE_URL: "postgresql://app:s3cret@127.0.0.1:1/shop_erp" }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).toMatch(/reach database server/);
      expect(String(error)).not.toContain("s3cret");
    });

    it("refuses to start as a role that can bypass Row-Level Security", async () => {
      await expect(createApplication({ DATABASE_URL: databaseUrl(database.owner.name) })).rejects.toThrow(
        /granted shop_erp_app/,
      );
    });

    it("refuses to start with an invalid configuration", async () => {
      await expect(createApplication({ DATABASE_URL: "" })).rejects.toThrow(/DATABASE_URL must be/);
    });

    it("disables CORS when no origin is configured and honours the prefix", async () => {
      const app = await createApplication({ DATABASE_URL: database.url, API_PREFIX: "erp" });
      const { headers } = await request(app.getHttpServer())
        .get("/erp/v1/health")
        .set("Origin", "https://app.example.com")
        .expect(200);
      expect(headers).not.toHaveProperty("access-control-allow-origin");
      await app.close();
    });
  });

  describe("tenant transactions", () => {
    let app: NestExpressApplication;
    let service: DatabaseService;
    let a: Shop;
    let b: Shop;

    beforeAll(async () => {
      a = await createShop(database.owner);
      b = await createShop(database.owner);
      app = await createApplication({ DATABASE_URL: database.url });
      service = app.get(DatabaseService);
    });
    afterAll(async () => {
      await app?.close();
    });

    it("shows only the tenant's rows, even without a filter", async () => {
      const rows = await service.withTenant(a.tenantId, (tx) => tx.product.findMany());
      expect(rows.map((row) => row.id)).toEqual([a.productId]);
    });

    it("cannot write another tenant's rows", async () => {
      const changed = await service.withTenant(a.tenantId, (tx) =>
        tx.product.updateMany({ where: { id: b.productId }, data: { name: "changed" } }),
      );
      expect(changed.count).toBe(0);
    });

    it("shows nothing outside a tenant transaction", async () => {
      await expect(service.unscoped.product.findMany()).resolves.toEqual([]);
    });

    it("never mixes tenants when connections are reused concurrently", async () => {
      // More transactions than pooled connections, interleaved with queries that have no tenant.
      const results = await Promise.all(
        Array.from({ length: 60 }, async (_, i) => {
          if (i % 3 === 2) return (await service.unscoped.product.findMany()).length === 0;
          const shop = i % 3 === 0 ? a : b;
          const rows = await service.withTenant(shop.tenantId, (tx) => tx.product.findMany());
          return rows.length === 1 && rows[0]?.tenantId === shop.tenantId;
        }),
      );
      expect(results.every(Boolean)).toBe(true);
    });

    it("rolls back and clears the tenant when the work fails", async () => {
      const failing = service.withTenant(a.tenantId, async (tx) => {
        await tx.product.update({ where: { id: a.productId }, data: { name: "changed" } });
        throw new Error("stop");
      });
      await expect(failing).rejects.toThrow("stop");
      await expect(service.unscoped.product.findMany()).resolves.toEqual([]);
      const product = await service.withTenant(a.tenantId, (tx) =>
        tx.product.findUniqueOrThrow({ where: { id: a.productId } }),
      );
      expect(product.name).toBe("Test Product");
    });

    it("rejects a missing or malformed tenant", async () => {
      await expect(service.withTenant("", () => Promise.resolve())).rejects.toThrow(/valid tenant ID/);
    });
  });
});
