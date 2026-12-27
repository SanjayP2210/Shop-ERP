import { Module } from "@nestjs/common";
import { TenantsModule } from "../tenants/index.ts";
import { AuditLogsController } from "./audit-logs.controller.ts";
import { AuditLogsService } from "./audit-logs.service.ts";

/** Only reads. The `audit` module writes, and cannot have the endpoints: every module depends on it (AL-10). */
@Module({
  imports: [TenantsModule],
  controllers: [AuditLogsController],
  providers: [AuditLogsService],
})
export class AuditLogsModule {}
