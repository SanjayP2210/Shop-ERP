import { Injectable, NotFoundException } from "@nestjs/common";
import { addDays, startOfDay } from "../../common/business-date.ts";
import { invalid } from "../../common/errors.ts";
import { TenantDatabase } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { mayViewCost } from "../inventory/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { ListAuditLogsDto } from "./dto/list-audit-logs.dto.ts";
import { mayShowValues } from "./value-visibility.ts";

/** In a list, without the values: those of one document can be large, and only {@link AuditLogsService.get} hides costs. */
const RECORD = {
  id: true,
  createdAt: true,
  userId: true,
  action: true,
  entityType: true,
  entityId: true,
} satisfies Prisma.AuditLogSelect;

/** `userId` is null if an operator acted, not a user. */
export type AuditRecord = Prisma.AuditLogGetPayload<{ select: typeof RECORD }>;

export type AuditRecordDetails = AuditRecord & {
  requestId: string | null;
  /** Whether `before` and `after` are left out, because they can hold something the user may not see. */
  valuesWithheld: boolean;
  /** As stored. Null if the action has none, and absent if withheld. */
  before?: Prisma.JsonValue;
  after?: Prisma.JsonValue;
};

/** Reads what `audit` wrote, and never writes. */
@Injectable()
export class AuditLogsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
  ) {}

  async list(query: ListAuditLogsDto): Promise<{ rows: AuditRecord[]; total: number }> {
    const { page, pageSize, from, to, userId, action, entityType, entityId } = query;
    if (entityId && !entityType) {
      throw invalid("ENTITY_TYPE_REQUIRED", "entityType", "entityId needs the entityType it belongs to");
    }
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.AuditLogWhereInput = { tenantId, userId, action, entityType, entityId };
      if (from || to) {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
        // Up to the start of the day after, because a day does not always have 24 hours.
        where.createdAt = {
          gte: from && startOfDay(timezone, from),
          lt: to && startOfDay(timezone, addDays(to, 1)),
        };
      }
      const total = await tx.auditLog.count({ where });
      const skip = (page - 1) * pageSize;
      // An empty page takes the longest to read, because PostgreSQL goes through every record to find nothing.
      if (skip >= total) return { rows: [], total };
      const rows = await tx.auditLog.findMany({
        where,
        select: RECORD,
        // Records of one request can have the same time.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: pageSize,
      });
      return { rows, total };
    });
  }

  async get(id: string): Promise<AuditRecordDetails> {
    const row = await this.database.run((tx, { tenantId }) =>
      tx.auditLog.findFirst({
        where: { tenantId, id },
        select: { ...RECORD, requestId: true, before: true, after: true },
      }),
    );
    // The same answer for a record of another business.
    if (!row) throw new NotFoundException({ code: "AUDIT_LOG_NOT_FOUND", message: "Audit log not found" });
    const { before, after, ...record } = row;
    return mayShowValues(row, mayViewCost())
      ? { ...record, valuesWithheld: false, before, after }
      : { ...record, valuesWithheld: true };
  }
}
