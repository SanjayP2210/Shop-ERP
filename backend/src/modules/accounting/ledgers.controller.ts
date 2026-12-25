import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import type { Party } from "../parties/index.ts";
import { StatementQueryDto } from "./dto/statement-query.dto.ts";
import { PartyLedgerService, type Statement } from "./party-ledger.service.ts";

@Controller()
export class LedgersController {
  constructor(private readonly ledger: PartyLedgerService) {}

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

  private async statement(party: Party, query: StatementQueryDto): Promise<ApiSuccess<Statement>> {
    const { statement, total } = await this.ledger.statement(party, query);
    return new ApiSuccess(statement, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }
}
