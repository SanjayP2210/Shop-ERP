import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import {
  CreateStockAdjustmentDto,
  ListStockAdjustmentsDto,
  UpdateStockAdjustmentDto,
} from "./dto/stock-adjustment.dto.ts";
import { type StockAdjustment, StockAdjustmentsService } from "./stock-adjustments.service.ts";

/** The service leaves out the unit cost for users who may not see costs. */
@Controller("stock-adjustments")
export class StockAdjustmentsController {
  constructor(private readonly adjustments: StockAdjustmentsService) {}

  @Permissions(["inventory:view"])
  @Get()
  async list(@Query() query: ListStockAdjustmentsDto): Promise<ApiSuccess<StockAdjustment[]>> {
    const { rows, total } = await this.adjustments.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["inventory:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<StockAdjustment> {
    return this.adjustments.get(id);
  }

  @Permissions(["inventory:adjust"])
  @Post()
  async create(
    @Body() body: CreateStockAdjustmentDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<StockAdjustment>> {
    return new ApiSuccess(await this.adjustments.create(body, key), { message: "Stock adjustment created" });
  }

  @Permissions(["inventory:adjust"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateStockAdjustmentDto,
  ): Promise<ApiSuccess<StockAdjustment>> {
    return new ApiSuccess(await this.adjustments.update(id, body), { message: "Stock adjustment updated" });
  }

  @Permissions(["inventory:adjust"])
  @Delete(":id")
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<null>> {
    await this.adjustments.delete(id);
    return new ApiSuccess(null, { message: "Draft deleted" });
  }

  @Permissions(["inventory:adjust"])
  @Post(":id/confirm")
  @HttpCode(200)
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<StockAdjustment>> {
    return new ApiSuccess(await this.adjustments.confirm(id, key), { message: "Stock adjustment confirmed" });
  }
}
