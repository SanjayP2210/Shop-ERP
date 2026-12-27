import { describe, expect, it, jest } from "@jest/globals";
import { runInRequestContext } from "../../common/context/request-context.ts";
import type { TenantDatabase } from "../../database/tenant-database.ts";
import type { TenantsService } from "../tenants/index.ts";
import { AuditLogsService } from "./audit-logs.service.ts";

const ID = "0193f3a2-6c1e-7b52-9d0f-3f1c8f2a7b10";
const record = {
  ...{ id: ID, createdAt: new Date("2026-12-27T09:14:03.512Z"), userId: ID, action: "stock.post", entityType: "sale" },
  ...{ entityId: ID, requestId: "request-1" },
};

const serviceWith = (auditLog: object) => {
  const database = { run: (work: (...args: unknown[]) => unknown) => work({ auditLog }, { tenantId: ID, userId: ID }) };
  return new AuditLogsService(database as unknown as TenantDatabase, {} as TenantsService);
};

describe("AuditLogsService.get", () => {
  const values = { before: null, after: { movements: [{ unitCost: "80" }] } };
  /** What the endpoint answers for this record to a user with these permissions. */
  const details = (...permissions: string[]) => {
    const service = serviceWith({ findFirst: () => Promise.resolve({ ...record, ...values }) });
    const tenant = { id: ID, role: "CUSTOM", permissions: new Set(permissions) };
    return runInRequestContext({ requestId: "request-2", tenant }, () => service.get(ID));
  };

  it("has the values for users who may see costs", async () => {
    expect(await details("inventory:view-cost")).toStrictEqual({ ...record, valuesWithheld: false, ...values });
  });

  it("has neither value, and says so, for others", async () => {
    expect(await details("audit-logs:view")).toStrictEqual({ ...record, valuesWithheld: true });
  });
});

describe("AuditLogsService.list", () => {
  it.each([
    { total: 0, page: 1, read: false },
    { total: 1, page: 1, read: true },
    { total: 50, page: 2, read: false },
    { total: 51, page: 2, read: true },
  ])("reads page $page of $total records: $read", async ({ total, page, read }) => {
    const findMany = jest.fn(() => Promise.resolve([record]));
    const service = serviceWith({ count: () => Promise.resolve(total), findMany });
    expect(await service.list({ page, pageSize: 50 })).toEqual({ rows: read ? [record] : [], total });
    expect(findMany).toHaveBeenCalledTimes(read ? 1 : 0);
  });
});
