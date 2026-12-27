import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { createValidationPipe } from "../../../common/pipes/validation.pipe.ts";
import { ListAuditLogsDto } from "./list-audit-logs.dto.ts";

const pipe = createValidationPipe();
const parse = (query: object) =>
  pipe.transform(query, { type: "query", metatype: ListAuditLogsDto }) as Promise<ListAuditLogsDto>;
const ID = "0193f3a2-6c1e-7b52-9d0f-3f1c8f2a7b10";

describe("ListAuditLogsDto", () => {
  it("starts with the first 50 records", async () => {
    expect(await parse({})).toEqual({ page: 1, pageSize: 50 });
  });

  it("accepts every filter together", async () => {
    const filters = {
      ...{ from: "2026-12-01", to: "2026-12-31", userId: ID },
      ...{ action: "stock-adjustment.delete-draft", entityType: "stock_adjustment", entityId: ID },
    };
    expect(await parse({ page: "3", pageSize: "100", ...filters })).toEqual({ page: 3, pageSize: 100, ...filters });
  });

  it.each([
    { page: "0" },
    { page: "1.5" },
    { page: "100001" },
    { page: ["1", "2"] },
    { pageSize: "0" },
    { pageSize: "101" },
    { pageSize: "all" },
    { from: "2026-02-30" },
    { from: "27-12-2026" },
    { to: "2026-12-27T00:00:00Z" },
    { to: "" },
    { userId: "me" },
    { userId: [ID, ID] },
    { action: "sale" },
    { action: "Sale.Cancel" },
    { action: "sale.cancel'--" },
    { action: `sale.${"x".repeat(96)}` },
    { action: { contains: "sale" } },
    { entityType: "purchase-return" },
    { entityType: "x".repeat(101) },
    { entityType: "sale", entityId: "1" },
  ])("rejects %j", async (query) => {
    await expect(parse(query)).rejects.toThrow(BadRequestException);
  });

  // No other business can be asked for, and there is no search.
  it.each(["tenantId", "businessId", "search", "before", "sortBy"])("does not know %s", async (field) => {
    await expect(parse({ [field]: ID })).rejects.toThrow(BadRequestException);
  });
});
