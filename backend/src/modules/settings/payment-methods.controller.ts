import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AnyPermission, Permissions } from "../access/index.ts";
import { CreatePaymentMethodDto, ListPaymentMethodsDto, UpdatePaymentMethodDto } from "./dto/payment-method.dto.ts";
import { type PaymentMethod, PaymentMethodsService } from "./payment-methods.service.ts";

@Controller("payment-methods")
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  /** Whoever records or looks up payments needs them too, for example staff without `settings:view`. */
  @AnyPermission([
    "settings:view",
    "payments:view",
    "customer-receipts:create",
    "supplier-payments:create",
    "refunds:create",
    "expenses:view",
    "expenses:create",
    "financial-accounts:manage",
  ])
  @Get()
  async list(@Query() { status }: ListPaymentMethodsDto): Promise<PaymentMethod[]> {
    return this.methods.list(status);
  }

  @Permissions(["settings:update"])
  @Post()
  async create(@Body() body: CreatePaymentMethodDto): Promise<ApiSuccess<PaymentMethod>> {
    return new ApiSuccess(await this.methods.create(body), { message: "Payment method created" });
  }

  @Permissions(["settings:update"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { name }: UpdatePaymentMethodDto,
  ): Promise<ApiSuccess<PaymentMethod>> {
    return new ApiSuccess(await this.methods.rename(id, name), { message: "Payment method updated" });
  }

  @Permissions(["settings:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<PaymentMethod>> {
    return new ApiSuccess(await this.methods.setStatus(id, "ACTIVE"), { message: "Payment method activated" });
  }

  @Permissions(["settings:update"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<PaymentMethod>> {
    return new ApiSuccess(await this.methods.setStatus(id, "INACTIVE"), { message: "Payment method deactivated" });
  }
}
