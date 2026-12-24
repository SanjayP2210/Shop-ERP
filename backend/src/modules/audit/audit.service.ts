import { Injectable } from "@nestjs/common";
import { requestContext, requireTenant, requireUser } from "../../common/context/request-context.ts";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";

export interface AuditEntry {
  /** For example "sale.cancel". */
  action: `${string}.${string}`;
  entityType: string;
  entityId: string;
  /** Only the values that changed. Never credentials or secrets. */
  before?: Prisma.InputJsonObject;
  after?: Prisma.InputJsonObject;
}

/** Writes the append-only audit trail. */
@Injectable()
export class AuditService {
  /**
   * Records an action of the signed-in user in the selected business.
   *
   * @param tx The transaction of the change, so that neither is saved without the other.
   */
  async record(tx: Pick<TenantClient, "auditLog">, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: { ...entry, tenantId: requireTenant().id, userId: requireUser().id, requestId: requestContext().requestId },
      select: { id: true },
    });
  }
}
