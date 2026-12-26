import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { RequiredIdempotencyKey } from "../settings/index.ts";
import { type AccountAdjustment, AccountAdjustmentsService } from "./account-adjustments.service.ts";
import {
  CreateAccountAdjustmentDto,
  ListAccountAdjustmentsDto,
  ReverseAccountTransactionDto,
} from "./dto/account-transaction.dto.ts";

/** Seeing them needs what a statement needs, as they are part of it. */
@Controller("account-adjustments")
export class AccountAdjustmentsController {
  constructor(private readonly adjustments: AccountAdjustmentsService) {}

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get()
  async list(@Query() query: ListAccountAdjustmentsDto): Promise<ApiSuccess<AccountAdjustment[]>> {
    const { rows, total } = await this.adjustments.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<AccountAdjustment> {
    return this.adjustments.get(id);
  }

  @Permissions(["account-transactions:create"])
  @Post()
  async create(
    @Body() body: CreateAccountAdjustmentDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<AccountAdjustment>> {
    return new ApiSuccess(await this.adjustments.create(body, key), { message: "Adjustment recorded" });
  }

  @Permissions(["account-transactions:reverse"])
  @Post(":id/reverse")
  @HttpCode(200)
  async reverse(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason, moneyMoved }: ReverseAccountTransactionDto,
  ): Promise<ApiSuccess<AccountAdjustment>> {
    return new ApiSuccess(await this.adjustments.reverse(id, reason, moneyMoved), { message: "Adjustment reversed" });
  }
}
