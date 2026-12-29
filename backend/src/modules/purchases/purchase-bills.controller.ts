import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { IdempotencyKey } from "../settings/index.ts";
import {
  AmendPurchaseBillDto,
  CreatePurchaseBillDto,
  ListPurchaseBillsDto,
  UpdatePurchaseBillDto,
} from "./dto/purchase-bill.dto.ts";
import {
  type PurchaseBill,
  type PurchaseBillDetails,
  PurchaseBillsService,
  type PurchaseCorrectionView,
} from "./purchase-bills.service.ts";

/** Bills of suppliers. The service leaves out every amount for users who may not see costs. */
@Controller("purchase-bills")
export class PurchaseBillsController {
  constructor(private readonly bills: PurchaseBillsService) {}

  @Permissions(["purchases:view"])
  @Get()
  async list(@Query() query: ListPurchaseBillsDto): Promise<ApiSuccess<PurchaseBill[]>> {
    const { rows, total } = await this.bills.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["purchases:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<PurchaseBillDetails> {
    return this.bills.get(id);
  }

  /** The history of a corrected bill. */
  @Permissions(["purchases:view"])
  @Get(":id/corrections")
  async corrections(@Param("id", ParseUUIDPipe) id: string): Promise<PurchaseCorrectionView[]> {
    return this.bills.corrections(id);
  }

  @Permissions(["purchases:create"])
  @Post()
  async create(
    @Body() body: CreatePurchaseBillDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<PurchaseBillDetails>> {
    const { bill, warnings } = await this.bills.create(body, key);
    return new ApiSuccess(bill, { message: "Purchase bill created", meta: { warnings } });
  }

  @Permissions(["purchases:update"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdatePurchaseBillDto,
  ): Promise<ApiSuccess<PurchaseBillDetails>> {
    const { bill, warnings } = await this.bills.update(id, body);
    return new ApiSuccess(bill, { message: "Purchase bill updated", meta: { warnings } });
  }

  @Permissions(["purchases:delete-draft"])
  @Delete(":id")
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<null>> {
    await this.bills.delete(id);
    return new ApiSuccess(null, { message: "Draft deleted" });
  }

  @Permissions(["purchases:confirm"])
  @Post(":id/confirm")
  @HttpCode(200)
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<PurchaseBillDetails>> {
    return new ApiSuccess(await this.bills.confirm(id, key), { message: "Purchase bill confirmed" });
  }

  /** Corrects a confirmed bill, which keeps its number and dates. */
  @Permissions(["purchases:update", "purchases:cancel", "purchases:confirm"])
  @Post(":id/amend")
  @HttpCode(200)
  async amend(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: AmendPurchaseBillDto,
    @IdempotencyKey() key: string | undefined,
  ): Promise<ApiSuccess<PurchaseBillDetails>> {
    const { bill, warnings } = await this.bills.amend(id, body, key);
    return new ApiSuccess(bill, { message: "Purchase bill corrected", meta: { warnings } });
  }
}
