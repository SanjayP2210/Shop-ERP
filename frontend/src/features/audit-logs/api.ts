import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import type { QueryValues } from "@/lib/api-client";
import { getPage } from "@/lib/resource";
import { api } from "@/lib/session";

/** The audit log can only be read. The API has no way to add, change or delete a record. */
const AUDIT_LOGS = "/audit-logs";

const recordSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  /** Null if an operator acted, not a user. */
  userId: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
});
export type AuditRecord = z.infer<typeof recordSchema>;

const detailsSchema = recordSchema.extend({
  requestId: z.string().nullable(),
  /** The API leaves out the values if they can hold something that this user may not see. */
  valuesWithheld: z.boolean(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
});
export type AuditRecordDetails = z.infer<typeof detailsSchema>;

/** One page, the newest first. The list has no values. */
export const useAuditLogs = (query: QueryValues, { enabled }: { enabled: boolean }) =>
  useQuery({
    queryKey: [AUDIT_LOGS, "list", query],
    queryFn: ({ signal }) => getPage(AUDIT_LOGS, recordSchema, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useAuditLog = (id: string) =>
  useQuery({
    queryKey: [AUDIT_LOGS, "details", id],
    queryFn: async ({ signal }) =>
      (await api.get(`${AUDIT_LOGS}/${encodeURIComponent(id)}`, detailsSchema, { signal })).data,
  });
