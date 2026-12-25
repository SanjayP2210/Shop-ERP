import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { PageQueryDto } from "../../common/dto/page-query.dto.ts";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import type { Party, PartyKind } from "../parties/index.ts";
import { ListOutstandingDto } from "./dto/payment.dto.ts";
import { type OutstandingParty, OutstandingService, type PartyOutstanding } from "./outstanding.service.ts";

/** These consist of amounts, so those of suppliers need `inventory:view-cost` as well. */
@Controller("outstanding")
export class OutstandingController {
  constructor(private readonly outstanding: OutstandingService) {}

  @Permissions(["reports:view-operational"])
  @Get("customers")
  async customers(@Query() query: ListOutstandingDto): Promise<ApiSuccess<OutstandingParty[]>> {
    return this.list("customer", query);
  }

  @Permissions(["customer-ledgers:view"])
  @Get("customers/:id")
  async customer(
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: PageQueryDto,
  ): Promise<ApiSuccess<PartyOutstanding>> {
    return this.get({ kind: "customer", id }, query);
  }

  @Permissions(["reports:view-financial", "inventory:view-cost"])
  @Get("suppliers")
  async suppliers(@Query() query: ListOutstandingDto): Promise<ApiSuccess<OutstandingParty[]>> {
    return this.list("supplier", query);
  }

  @Permissions(["supplier-ledgers:view", "inventory:view-cost"])
  @Get("suppliers/:id")
  async supplier(
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: PageQueryDto,
  ): Promise<ApiSuccess<PartyOutstanding>> {
    return this.get({ kind: "supplier", id }, query);
  }

  private async list(kind: PartyKind, query: ListOutstandingDto): Promise<ApiSuccess<OutstandingParty[]>> {
    const { rows, total } = await this.outstanding.list(kind, query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  private async get(party: Party, query: PageQueryDto): Promise<ApiSuccess<PartyOutstanding>> {
    const { outstanding, total } = await this.outstanding.get(party, query);
    return new ApiSuccess(outstanding, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }
}
