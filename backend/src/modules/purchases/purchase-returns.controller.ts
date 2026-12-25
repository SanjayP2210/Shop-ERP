import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import { CreatePurchaseReturnDto, ListPurchaseReturnsDto, UpdatePurchaseReturnDto } from "./dto/purchase-return.dto.ts";
import { type PurchaseReturn, type PurchaseReturnDetails, PurchaseReturnsService } from "./purchase-returns.service.ts";

/** Goods sent back to suppliers. The service leaves out every amount for users who may not see costs. */
@Controller("purchase-returns")
export class PurchaseReturnsController {
  constructor(private readonly returns: PurchaseReturnsService) {}

  @Permissions(["purchase-returns:view"])
  @Get()
  async list(@Query() query: ListPurchaseReturnsDto): Promise<ApiSuccess<PurchaseReturn[]>> {
    const { rows, total } = await this.returns.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["purchase-returns:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<PurchaseReturnDetails> {
    return this.returns.get(id);
  }

  @Permissions(["purchase-returns:create"])
  @Post()
  async create(
    @Body() body: CreatePurchaseReturnDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<PurchaseReturnDetails>> {
    return new ApiSuccess(await this.returns.create(body, key), { message: "Purchase return created" });
  }

  @Permissions(["purchase-returns:update"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdatePurchaseReturnDto,
  ): Promise<ApiSuccess<PurchaseReturnDetails>> {
    return new ApiSuccess(await this.returns.update(id, body), { message: "Purchase return updated" });
  }

  @Permissions(["purchase-returns:delete-draft"])
  @Delete(":id")
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<null>> {
    await this.returns.delete(id);
    return new ApiSuccess(null, { message: "Draft deleted" });
  }

  @Permissions(["purchase-returns:confirm"])
  @Post(":id/confirm")
  @HttpCode(200)
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<PurchaseReturnDetails>> {
    return new ApiSuccess(await this.returns.confirm(id, key), { message: "Purchase return confirmed" });
  }
}
