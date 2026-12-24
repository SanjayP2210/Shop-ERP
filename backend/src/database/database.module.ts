import { Global, Module } from "@nestjs/common";
import { DatabaseService } from "./database.service.ts";
import { TenantDatabase } from "./tenant-database.ts";

/**
 * Unrestricted access. Not global on purpose: only the modules that own identity data,
 * and the health check, import it.
 */
@Module({ providers: [DatabaseService], exports: [DatabaseService] })
export class DatabaseModule {}

/** Makes {@link TenantDatabase} injectable everywhere. */
@Global()
@Module({ imports: [DatabaseModule], providers: [TenantDatabase], exports: [TenantDatabase] })
export class TenantDatabaseModule {}
