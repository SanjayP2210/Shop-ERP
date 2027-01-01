import { randomUUID } from "node:crypto";
import type { LoggerService, ModuleMetadata } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { AppModule } from "../../src/app.module.ts";
import { configureApp } from "../../src/configure-app.ts";
import { DatabaseModule } from "../../src/database/database.module.ts";
import { TestDatabase, databaseUrl, withServer } from "./database.ts";

/** A migrated database with a login role like the one the deployed application uses. */
export class ApplicationDatabase {
  readonly owner: TestDatabase;
  readonly url: string;
  /** For PLATFORM_DATABASE_URL: the login of the platform. */
  readonly platformUrl: string;
  private readonly role: string;

  private constructor(owner: TestDatabase, role: string, password: string) {
    this.owner = owner;
    this.role = role;
    const url = new URL(databaseUrl(owner.name));
    url.username = role;
    url.password = password;
    this.url = url.toString();
    url.username = `${role}_platform`;
    this.platformUrl = url.toString();
  }

  static async create(): Promise<ApplicationDatabase> {
    const owner = await TestDatabase.create();
    const role = `${owner.name}_app`;
    const password = randomUUID();
    await withServer(async (client) => {
      await client.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' IN ROLE shop_erp_app`);
      await client.query(`CREATE ROLE ${role}_platform LOGIN PASSWORD '${password}' IN ROLE shop_erp_platform`);
    });
    return new ApplicationDatabase(owner, role, password);
  }

  /** Cuts off the application: no new connections, and open ones are closed. */
  async refuseConnections(): Promise<void> {
    await withServer(async (client) => {
      await client.query(`ALTER ROLE ${this.role} NOLOGIN`);
      await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1", [this.role]);
    });
  }

  async acceptConnections(): Promise<void> {
    await withServer((client) => client.query(`ALTER ROLE ${this.role} LOGIN`));
  }

  async connectionCount(): Promise<number> {
    let count = 0;
    await withServer(async (client) => {
      const { rows } = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE usename = $1",
        [this.role],
      );
      count = rows[0]?.count ?? 0;
    });
    return count;
  }

  async drop(): Promise<void> {
    await this.owner.drop();
    await withServer((client) => client.query(`DROP ROLE ${this.role}, ${this.role}_platform`));
  }
}

/** Keeps log lines for assertions instead of printing them. */
export class LogRecorder implements LoggerService {
  readonly lines: string[] = [];
  private readonly record = (...args: unknown[]) => void this.lines.push(args.map(String).join(" "));
  readonly log = this.record;
  readonly warn = this.record;
  readonly error = this.record;
}

export const TEST_JWT_SECRET = "test-only-secret-that-is-long-enough";
export const TEST_PLATFORM_SECRET = "test-only-platform-secret-of-its-own";

/** The real application, set up as in main.ts, with optional test-only controllers. */
export async function createApplication(
  variables: { DATABASE_URL: string } & NodeJS.ProcessEnv,
  options: { controllers?: ModuleMetadata["controllers"]; logger?: LoggerService } = {},
): Promise<NestExpressApplication> {
  // Everything is set, so that a developer's .env cannot influence the tests.
  Object.assign(process.env, {
    NODE_ENV: "test",
    PORT: "3000",
    API_PREFIX: "api",
    CORS_ORIGIN: "",
    LOG_LEVEL: "log",
    TRUST_PROXY_HOPS: "0",
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    JWT_ACCESS_EXPIRES_IN: "15m",
    JWT_REFRESH_EXPIRES_IN: "7d",
    SESSION_ABSOLUTE_EXPIRES_IN: "30d",
    PASSWORD_RESET_EXPIRES_IN: "30m",
    // As on every server where nobody has enabled the platform.
    PLATFORM_DATABASE_URL: "",
    PLATFORM_JWT_SECRET: "",
    ...variables,
  });
  // DatabaseModule only for test controllers that query without a tenant.
  const module = await Test.createTestingModule({
    imports: [AppModule, DatabaseModule],
    controllers: options.controllers ?? [],
  })
    .setLogger(options.logger ?? new LogRecorder())
    .compile();
  const app = module.createNestApplication<NestExpressApplication>();
  configureApp(app);
  try {
    return await app.init();
  } catch (error) {
    await app.close();
    throw error;
  }
}
