import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AnyPermission, Permissions } from "../access/index.ts";
import {
  AccountStatementQueryDto,
  CreateFinancialAccountDto,
  ListFinancialAccountsDto,
  SetDefaultAccountDto,
  UpdateFinancialAccountDto,
} from "./dto/financial-account.dto.ts";
import {
  type AccountOption,
  type AccountStatement,
  type FinancialAccount,
  type FinancialAccountWithBalance,
  FinancialAccountsService,
} from "./financial-accounts.service.ts";

/** Balances and statements contain what suppliers are paid, so they also need `inventory:view-cost` (CB-25). */
@Controller("financial-accounts")
export class FinancialAccountsController {
  constructor(private readonly accounts: FinancialAccountsService) {}

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get()
  async list(@Query() query: ListFinancialAccountsDto): Promise<FinancialAccountWithBalance[]> {
    return this.accounts.list(query);
  }

  /** Names only, for whoever records money, staff included. */
  @AnyPermission([
    "customer-receipts:create",
    "supplier-payments:create",
    "refunds:create",
    "expenses:create",
    "account-transactions:create",
    "financial-accounts:view",
    "financial-accounts:manage",
  ])
  @Get("options")
  async options(): Promise<AccountOption[]> {
    return this.accounts.options();
  }

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<FinancialAccountWithBalance> {
    return this.accounts.get(id);
  }

  @Permissions(["financial-accounts:view", "inventory:view-cost"])
  @Get(":id/statement")
  async statement(
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: AccountStatementQueryDto,
  ): Promise<ApiSuccess<AccountStatement>> {
    const { statement, total } = await this.accounts.statement(id, query);
    return new ApiSuccess(statement, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["financial-accounts:manage"])
  @Post()
  async create(@Body() body: CreateFinancialAccountDto): Promise<ApiSuccess<FinancialAccount>> {
    return new ApiSuccess(await this.accounts.create(body), { message: "Account created" });
  }

  @Permissions(["financial-accounts:manage"])
  @Put("defaults/:paymentMethodId")
  async setDefault(
    @Param("paymentMethodId", ParseUUIDPipe) paymentMethodId: string,
    @Body() { financialAccountId }: SetDefaultAccountDto,
  ): Promise<ApiSuccess<FinancialAccount>> {
    return new ApiSuccess(await this.accounts.setDefault(paymentMethodId, financialAccountId), {
      message: "Default account set",
    });
  }

  @Permissions(["financial-accounts:manage"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateFinancialAccountDto,
  ): Promise<ApiSuccess<FinancialAccount>> {
    return new ApiSuccess(await this.accounts.update(id, body), { message: "Account updated" });
  }

  @Permissions(["financial-accounts:manage"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<FinancialAccount>> {
    return new ApiSuccess(await this.accounts.setStatus(id, "ACTIVE"), { message: "Account activated" });
  }

  @Permissions(["financial-accounts:manage"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<FinancialAccount>> {
    return new ApiSuccess(await this.accounts.setStatus(id, "INACTIVE"), { message: "Account deactivated" });
  }
}
