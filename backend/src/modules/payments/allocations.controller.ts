import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { RequiredIdempotencyKey } from "../settings/index.ts";
import { type Allocation, AllocationsService } from "./allocations.service.ts";
import { CreateAllocationsDto, ReleaseAllocationDto } from "./dto/payment.dto.ts";

/** For suppliers, the service also asks for `inventory:view-cost`. */
@Controller("payment-allocations")
export class AllocationsController {
  constructor(private readonly allocations: AllocationsService) {}

  @Permissions(["payments:allocate"])
  @Post()
  async create(
    @Body() body: CreateAllocationsDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<Allocation[]>> {
    return new ApiSuccess(await this.allocations.create(body, key), { message: "Credit allocated" });
  }

  @Permissions(["payments:allocate"])
  @Post(":id/release")
  @HttpCode(200)
  async release(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason }: ReleaseAllocationDto,
  ): Promise<ApiSuccess<Allocation>> {
    return new ApiSuccess(await this.allocations.releaseOne(id, reason), { message: "Allocation released" });
  }
}
