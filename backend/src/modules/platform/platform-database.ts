import {
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationShutdown,
  type OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { Environment } from "../../config/environment.ts";
import { Prisma, PrismaClient } from "../../generated/prisma/client.ts";

/** Few people use the platform, and the server allows few connections in all. */
const MAX_CONNECTIONS = 3;
const CONNECT_TIMEOUT_MS = 5_000;
/** The platform may lock a business. Neither a slow statement nor a forgotten transaction may keep it locked. */
const STATEMENT_TIMEOUT_MS = 10_000;

/**
 * The tables that this connection is for. It can reach a few more, for creating businesses, which this type leaves
 * out until something needs them. It is no substitute for the client of a business, and does not fit where one is
 * expected.
 */
export type PlatformClient = Pick<
  Prisma.TransactionClient,
  | "$executeRaw"
  | "$queryRaw"
  | "platformAdministrator"
  | "platformAuditLog"
  | "platformCredential"
  | "platformRefreshToken"
  | "platformSession"
  | "platformSetupToken"
>;

/** For {@link PlatformDatabase}, and for server commands, which run without the application. */
export function createPlatformClient(connectionString: string, onPoolError?: (error: Error) => void): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString,
        max: MAX_CONNECTIONS,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        // The time zone for the same reason as in DatabaseService.
        options: `-c TimeZone=UTC -c statement_timeout=${STATEMENT_TIMEOUT_MS} -c idle_in_transaction_session_timeout=${STATEMENT_TIMEOUT_MS}`,
      },
      { onPoolError },
    ),
    // The other formats print query arguments, which may be sensitive, into error messages.
    errorFormat: "minimal",
  });
}

/** Refuses any role that could do more than the platform may: read a business, or get around the guards. */
export async function assertPlatformRole(client: Pick<PrismaClient, "$queryRaw">): Promise<void> {
  const [role] = await client.$queryRaw<{ fits: boolean }[]>`
    SELECT pg_has_role(r.oid, 'shop_erp_platform', 'USAGE') AND NOT (
      r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR pg_has_role(r.oid, 'shop_erp_app', 'USAGE')
      OR pg_has_role(r.oid, 'pg_read_all_data', 'USAGE') OR EXISTS (
        SELECT FROM pg_class c
        WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace AND pg_has_role(c.relowner, 'USAGE')
      )
    ) AS fits
    FROM pg_roles r WHERE r.rolname = current_user`;
  if (role?.fits !== true) {
    throw new Error("PLATFORM_DATABASE_URL must use a login role that is granted shop_erp_platform and nothing else");
  }
}

/** `READ COMMITTED`, so that a statement after a lock sees what was saved while it waited. */
export const PLATFORM_TRANSACTION = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };

/**
 * The connection of the platform, with a database role of its own that cannot read business records.
 *
 * It is optional. Without its settings, or if it cannot be used, only the platform is missing: businesses have to
 * keep working.
 */
@Injectable()
export class PlatformDatabase implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PlatformDatabase.name);
  private readonly prisma: PrismaClient | undefined;
  private isReady = false;

  constructor({ PLATFORM_DATABASE_URL }: Environment) {
    if (PLATFORM_DATABASE_URL === undefined) return;
    this.prisma = createPlatformClient(PLATFORM_DATABASE_URL, (error) =>
      this.logger.warn(`Idle platform connection lost: ${error.message}`),
    );
  }

  async onModuleInit(): Promise<void> {
    if (!this.prisma) return;
    try {
      await assertPlatformRole(this.prisma);
      this.isReady = true;
      this.logger.log("Platform database connected");
    } catch (error) {
      await this.prisma.$disconnect();
      this.logger.error(`The platform is not available: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.prisma?.$disconnect();
  }

  /** Without a platform its routes answer like any that do not exist. */
  assertAvailable(): void {
    if (!this.prisma) throw new NotFoundException();
    if (!this.isReady) {
      throw new ServiceUnavailableException({
        code: "PLATFORM_UNAVAILABLE",
        message: "Platform administration is not available at the moment",
      });
    }
  }

  get client(): PlatformClient {
    return this.connected();
  }

  transaction<T>(work: (tx: PlatformClient) => Promise<T>): Promise<T> {
    return this.connected().$transaction((tx) => work(tx), PLATFORM_TRANSACTION);
  }

  private connected(): PrismaClient {
    this.assertAvailable();
    return this.prisma!;
  }
}
