import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { BatchesService } from "./batches.service.ts";
import { CreateBatchDto } from "./dto/create-batch.dto.ts";
import {
  BatchQueryDto,
  ExpiringStockQueryDto,
  MovementQueryDto,
  StockDetailsQueryDto,
  StockQueryDto,
  StockStatusQueryDto,
} from "./dto/stock-query.dto.ts";
import {
  type Batch,
  type Movement,
  type Page,
  type ReorderLine,
  type StockDetails,
  type StockStatus,
  type StockValue,
  StockService,
} from "./stock.service.ts";

const paged = <Row>({ page, pageSize }: { page: number; pageSize: number }, { rows, total }: Page<Row>, more = {}) =>
  new ApiSuccess(rows, { meta: { page, pageSize, total, ...more } });

/** Stock of the selected business. Costs are only in the valuation, and in movements for users who may see them. */
@Controller("inventory")
export class InventoryController {
  constructor(
    private readonly stock: StockService,
    private readonly batches: BatchesService,
  ) {}

  @Permissions(["inventory:view"])
  @Get("stock-status")
  async status(@Query() query: StockStatusQueryDto): Promise<ApiSuccess<StockStatus[]>> {
    return paged(query, await this.stock.status(query));
  }

  @Permissions(["inventory:view"])
  @Get("low-stock")
  async lowStock(@Query() query: StockQueryDto): Promise<ApiSuccess<StockStatus[]>> {
    return paged(query, await this.stock.lowStock(query));
  }

  @Permissions(["inventory:view"])
  @Get("reorder")
  async reorder(@Query() query: StockQueryDto): Promise<ApiSuccess<ReorderLine[]>> {
    return paged(query, await this.stock.reorder(query));
  }

  @Permissions(["inventory:view", "inventory:view-cost"])
  @Get("valuation")
  async valuation(@Query() query: StockQueryDto): Promise<ApiSuccess<StockValue[]>> {
    const { totalValue, ...page } = await this.stock.valuation(query);
    return paged(query, page, { totalValue });
  }

  /** What a stock list shows of one product on demand. Purchase rates only for users who may see costs. */
  @Permissions(["inventory:view"])
  @Get("products/:productId/details")
  async details(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Query() { batchId }: StockDetailsQueryDto,
  ): Promise<StockDetails> {
    return this.stock.details(productId, batchId);
  }

  @Permissions(["inventory:view"])
  @Get("products/:productId/movements")
  async movements(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Query() query: MovementQueryDto,
  ): Promise<ApiSuccess<Movement[]>> {
    return paged(query, await this.stock.movements(productId, query));
  }

  @Permissions(["inventory:view"])
  @Get("expiry")
  async expiry(@Query() query: ExpiringStockQueryDto): Promise<ApiSuccess<Batch[]>> {
    return paged(query, await this.stock.expiring(query));
  }

  @Permissions(["inventory:view"])
  @Get("batches")
  async listBatches(@Query() query: BatchQueryDto): Promise<ApiSuccess<Batch[]>> {
    return paged(query, await this.stock.batches(query));
  }

  @Permissions(["inventory:view"])
  @Get("batches/:id")
  async batch(@Param("id", ParseUUIDPipe) id: string): Promise<Batch> {
    return this.stock.batch(id);
  }

  @Permissions(["inventory:adjust"])
  @Post("batches")
  async createBatch(@Body() body: CreateBatchDto): Promise<ApiSuccess<Batch>> {
    const id = await this.batches.create(body);
    return new ApiSuccess(await this.stock.batch(id), { message: "Batch created" });
  }
}
