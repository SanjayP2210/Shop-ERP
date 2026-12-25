import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import { type Dispatch, type DispatchDetails, DispatchesService } from "./dispatches.service.ts";
import { CreateDispatchDto, ListDispatchesDto } from "./dto/dispatch.dto.ts";
import { CancelDto } from "./dto/sale.dto.ts";

/** There is no way to edit a dispatch. */
@Controller("dispatches")
export class DispatchesController {
  constructor(private readonly dispatches: DispatchesService) {}

  @Permissions(["dispatches:view"])
  @Get()
  async list(@Query() query: ListDispatchesDto): Promise<ApiSuccess<Dispatch[]>> {
    const { rows, total } = await this.dispatches.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["dispatches:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<DispatchDetails> {
    return this.dispatches.get(id);
  }

  @Permissions(["dispatches:create"])
  @Post()
  async create(
    @Body() body: CreateDispatchDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<DispatchDetails>> {
    return new ApiSuccess(await this.dispatches.create(body, key), { message: "Dispatch recorded" });
  }

  @Permissions(["dispatches:cancel"])
  @Post(":id/cancel")
  @HttpCode(200)
  async cancel(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason }: CancelDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<DispatchDetails>> {
    return new ApiSuccess(await this.dispatches.cancel(id, reason, key), { message: "Dispatch cancelled" });
  }
}
