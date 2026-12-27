import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { type AuditRecord, type AuditRecordDetails, AuditLogsService } from "./audit-logs.service.ts";
import { ListAuditLogsDto } from "./dto/list-audit-logs.dto.ts";

/** The audit log of the selected business. There is no way to change it, and reading it is not recorded (AL-13). */
@Permissions(["audit-logs:view"])
@Controller("audit-logs")
export class AuditLogsController {
  constructor(private readonly auditLogs: AuditLogsService) {}

  @Get()
  async list(@Query() query: ListAuditLogsDto): Promise<ApiSuccess<AuditRecord[]>> {
    const { page, pageSize } = query;
    const { rows, total } = await this.auditLogs.list(query);
    return new ApiSuccess(rows, { meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  }

  /** The service leaves out the values if they can hold a cost that the user may not see. */
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<AuditRecordDetails> {
    return this.auditLogs.get(id);
  }
}
