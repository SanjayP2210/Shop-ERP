import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import type { Party, PartyKind } from "../parties/index.ts";
import { LedgerQueryDto, StatementQueryDto } from "./dto/statement-query.dto.ts";
import { type PartyLedgerEntry, PartyLedgerService, type Statement } from "./party-ledger.service.ts";

@Controller()
export class LedgersController {
  constructor(private readonly ledger: PartyLedgerService) {}

  /** Of all customers, or of one. */
  @Permissions(["customer-ledgers:view"])
  @Get("customer-ledgers")
  async customers(@Query() query: LedgerQueryDto): Promise<ApiSuccess<PartyLedgerEntry[]>> {
    return this.entries("customer", query);
  }

  /** The same for suppliers, without amounts for users who may not see costs. */
  @Permissions(["supplier-ledgers:view"])
  @Get("supplier-ledgers")
  async suppliers(@Query() query: LedgerQueryDto): Promise<ApiSuccess<PartyLedgerEntry[]>> {
    return this.entries("supplier", query);
  }

  @Permissions(["customer-ledgers:view"])
  @Get("customer-ledgers/:customerId")
  async customer(
    @Param("customerId", ParseUUIDPipe) id: string,
    @Query() query: StatementQueryDto,
  ): Promise<ApiSuccess<Statement>> {
    return this.statement({ kind: "customer", id }, query);
  }

  /** Without amounts for users who may not see costs, as on purchase bills. */
  @Permissions(["supplier-ledgers:view"])
  @Get("supplier-ledgers/:supplierId")
  async supplier(
    @Param("supplierId", ParseUUIDPipe) id: string,
    @Query() query: StatementQueryDto,
  ): Promise<ApiSuccess<Statement>> {
    return this.statement({ kind: "supplier", id }, query);
  }

  private async entries(kind: PartyKind, query: LedgerQueryDto): Promise<ApiSuccess<PartyLedgerEntry[]>> {
    const { rows, total } = await this.ledger.entries(kind, query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  private async statement(party: Party, query: StatementQueryDto): Promise<ApiSuccess<Statement>> {
    const { statement, total } = await this.ledger.statement(party, query);
    return new ApiSuccess(statement, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }
}
