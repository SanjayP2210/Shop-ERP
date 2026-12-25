import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { isUUID } from "class-validator";
import { Environment } from "../config/environment.ts";
import { type Prisma, PrismaClient } from "../generated/prisma/client.ts";

const CONNECT_TIMEOUT_MS = 5_000;
const PING_TIMEOUT_MS = 3_000;

/** Owns the only Prisma Client, and so the only connection pool, of the process. */
@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);

  /**
   * Client without tenant context: Row-Level Security hides every tenant-owned row
   * from it. Only for the global and identity tables, in `auth`, `access` and
   * `tenants`. Business modules use `TenantDatabase`.
   */
  readonly unscoped: PrismaClient;

  constructor(environment: Environment) {
    this.unscoped = new PrismaClient({
      adapter: new PrismaPg(
        {
          connectionString: environment.DATABASE_URL,
          connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
          // The adapter drops the offset of a timestamptz and takes the rest as UTC, in both
          // directions. With another session time zone every instant would be shifted.
          options: "-c TimeZone=UTC",
        },
        { onPoolError: (error) => this.logger.warn(`Idle database connection lost: ${error.message}`) },
      ),
      // The other formats print query arguments, which may be sensitive, into error messages.
      errorFormat: "minimal",
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.assertRestrictedRole();
    } catch (error) {
      await this.unscoped.$disconnect();
      throw error;
    }
    this.logger.log("Database connected");
  }

  /** Runs after the HTTP server has closed, so requests in progress can finish. */
  async onApplicationShutdown(): Promise<void> {
    await this.unscoped.$disconnect();
    this.logger.log("Database disconnected");
  }

  /** Rejects if the database does not answer in time. */
  async ping(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Database did not answer in time")), PING_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.unscoped.$queryRaw`SELECT 1`, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Runs `work` in one transaction that can only see and write the given tenant's rows.
   * The setting is transaction-local, so it never reaches the next user of the pooled
   * connection. Use only the client passed to `work`: other clients run outside the
   * transaction and have no tenant.
   *
   * Business modules use `TenantDatabase`, which supplies the tenant.
   *
   * @param tenantId From a verified membership, never directly from request input.
   * @param options Limits in milliseconds. Without them, those of Prisma apply.
   */
  async withTenant<T>(
    tenantId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { timeout?: number; lockTimeout?: number } = {},
  ): Promise<T> {
    if (!isUUID(tenantId)) throw new Error("A tenant transaction requires a valid tenant ID");
    const { timeout, lockTimeout = 0 } = options;
    return this.unscoped.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('lock_timeout', ${String(lockTimeout)}, true)`;
        return work(tx);
      },
      { timeout },
    );
  }

  /**
   * Superusers, BYPASSRLS roles and the schema owner can get around Row-Level Security
   * or the append-only grants, so the application refuses to run as one. This is also
   * the first query: `$connect()` does not contact the server when an adapter is used.
   */
  private async assertRestrictedRole(): Promise<void> {
    const [role] = await this.unscoped.$queryRaw<{ privileged: boolean }[]>`
      SELECT r.rolsuper OR r.rolbypassrls OR EXISTS (
        SELECT FROM pg_class c
        WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace
          AND pg_has_role(c.relowner, 'USAGE')
      ) AS privileged
      FROM pg_roles r WHERE r.rolname = current_user`;
    if (role?.privileged !== false) {
      throw new Error(
        "DATABASE_URL must use a login role that is granted shop_erp_app, not a superuser or the schema owner",
      );
    }
  }
}
