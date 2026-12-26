import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { RequiredIdempotencyKey } from "../settings/index.ts";
import { type AccountTransfer, AccountTransfersService } from "./account-transfers.service.ts";
import {
  CreateAccountTransferDto,
  ListAccountTransfersDto,
  ReverseAccountTransactionDto,
} from "./dto/account-transaction.dto.ts";

/** Seeing them needs what a statement needs, as they are part of it. */
@Controller("account-transfers")
export class AccountTransfersController {
  constructor(private readonly transfers: AccountTransfersService) {}

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get()
  async list(@Query() query: ListAccountTransfersDto): Promise<ApiSuccess<AccountTransfer[]>> {
    const { rows, total } = await this.transfers.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<AccountTransfer> {
    return this.transfers.get(id);
  }

  @Permissions(["account-transactions:create"])
  @Post()
  async create(
    @Body() body: CreateAccountTransferDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<AccountTransfer>> {
    return new ApiSuccess(await this.transfers.create(body, key), { message: "Transfer recorded" });
  }

  @Permissions(["account-transactions:reverse"])
  @Post(":id/reverse")
  @HttpCode(200)
  async reverse(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason, moneyMoved }: ReverseAccountTransactionDto,
  ): Promise<ApiSuccess<AccountTransfer>> {
    return new ApiSuccess(await this.transfers.reverse(id, reason, moneyMoved), { message: "Transfer reversed" });
  }
}
