import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import { CreateSalesReturnDto, ListSalesReturnsDto, UpdateSalesReturnDto } from "./dto/sales-return.dto.ts";
import { type SalesReturn, type SalesReturnDetails, SalesReturnsService } from "./sales-returns.service.ts";

/** Sales returns, each of which is a credit note once confirmed. */
@Controller("sales-returns")
export class SalesReturnsController {
  constructor(private readonly returns: SalesReturnsService) {}

  @Permissions(["sales-returns:view"])
  @Get()
  async list(@Query() query: ListSalesReturnsDto): Promise<ApiSuccess<SalesReturn[]>> {
    const { rows, total } = await this.returns.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["sales-returns:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<SalesReturnDetails> {
    return this.returns.get(id);
  }

  @Permissions(["sales-returns:create"])
  @Post()
  async create(
    @Body() body: CreateSalesReturnDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SalesReturnDetails>> {
    return new ApiSuccess(await this.returns.create(body, key), { message: "Sales return created" });
  }

  @Permissions(["sales-returns:update"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateSalesReturnDto,
  ): Promise<ApiSuccess<SalesReturnDetails>> {
    return new ApiSuccess(await this.returns.update(id, body), { message: "Sales return updated" });
  }

  @Permissions(["sales-returns:delete-draft"])
  @Delete(":id")
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<null>> {
    await this.returns.delete(id);
    return new ApiSuccess(null, { message: "Draft deleted" });
  }

  @Permissions(["sales-returns:confirm"])
  @Post(":id/confirm")
  @HttpCode(200)
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<SalesReturnDetails>> {
    return new ApiSuccess(await this.returns.confirm(id, key), { message: "Sales return confirmed" });
  }
}
