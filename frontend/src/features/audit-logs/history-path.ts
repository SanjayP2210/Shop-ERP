import type { AuditRecord } from "./api";

/** Every change of one record, of all dates. */
export const historyPath = ({ entityType, entityId }: Pick<AuditRecord, "entityType" | "entityId">) =>
  `/audit-logs?${new URLSearchParams({ entityType, entityId })}`;
