import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import {
  CancelDto,
  ConfirmSaleDto,
  CreateCounterSaleDto,
  CreateSaleDto,
  ListSalesDto,
  UpdateSaleDto,
} from "./dto/sale.dto.ts";
import type { DocumentBankDetails } from "../tenants/index.ts";
import { type Sale, type SaleDetails, SalesService } from "./sales.service.ts";

@Controller("sales")
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Permissions(["sales:view"])
  @Get()
  async list(@Query() query: ListSalesDto): Promise<ApiSuccess<Sale[]>> {
    const { rows, total } = await this.sales.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["sales:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): ReturnType<SalesService["get"]> {
    return this.sales.get(id);
  }

  /** For the printed invoice, which shows the whole account number to whoever may see the sale. */
  @Permissions(["sales:view"])
  @Get(":id/bank-details")
  async getBankDetails(@Param("id", ParseUUIDPipe) id: string): Promise<DocumentBankDetails | null> {
    return this.sales.invoiceBankDetails(id);
  }

  @Permissions(["sales:create"])
  @Post()
  async create(
    @Body() body: CreateSaleDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SaleDetails>> {
    const { sale, warnings } = await this.sales.create(body, key);
    return new ApiSuccess(sale, { message: "Sale created", meta: { warnings } });
  }

  /** A draft for a customer at the counter, who is added to the customers unless they are there already. */
  @Permissions(["sales:create", "customers:create"])
  @Post("counter")
  async createCounterSale(
    @Body() body: CreateCounterSaleDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SaleDetails>> {
    const { sale, warnings } = await this.sales.createCounterSale(body, key);
    return new ApiSuccess(sale, { message: "Counter sale created", meta: { warnings } });
  }

  @Permissions(["sales:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateSaleDto): Promise<ApiSuccess<SaleDetails>> {
    const { sale, warnings } = await this.sales.update(id, body);
    return new ApiSuccess(sale, { message: "Sale updated", meta: { warnings } });
  }

  @Permissions(["sales:delete-draft"])
  @Delete(":id")
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<null>> {
    await this.sales.delete(id);
    return new ApiSuccess(null, { message: "Draft deleted" });
  }

  /** An exceptional discount also needs `sales:authorize-discount`, which the service checks. */
  @Permissions(["sales:confirm"])
  @Post(":id/confirm")
  @HttpCode(200)
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { updatedAt }: ConfirmSaleDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SaleDetails>> {
    return new ApiSuccess(await this.sales.confirm(id, updatedAt, key), { message: "Sale confirmed" });
  }

  @Permissions(["sales:cancel"])
  @Post(":id/cancel")
  @HttpCode(200)
  async cancel(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason }: CancelDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SaleDetails>> {
    return new ApiSuccess(await this.sales.cancel(id, reason, key), { message: "Sale cancelled" });
  }
}
