import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { RequiredIdempotencyKey } from "../settings/index.ts";
import {
  CreateCustomerReceiptDto,
  CreateCustomerRefundDto,
  CreateSupplierPaymentDto,
  CreateSupplierRefundDto,
  ListPaymentsDto,
  ReversePaymentDto,
} from "./dto/payment.dto.ts";
import { type Payment, type PaymentDetails, PaymentsService } from "./payments.service.ts";

/** Whoever records money of suppliers sees what the business pays, so that also needs `inventory:view-cost`. */
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Permissions(["payments:view"])
  @Get("payments")
  async list(@Query() query: ListPaymentsDto): Promise<ApiSuccess<Payment[]>> {
    const { rows, total } = await this.payments.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["payments:view"])
  @Get("payments/:id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<PaymentDetails> {
    return this.payments.get(id);
  }

  @Permissions(["payments:reverse"])
  @Post("payments/:id/reverse")
  @HttpCode(200)
  async reverse(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason, confirmMoneyReturned, moneyMoved }: ReversePaymentDto,
  ): Promise<ApiSuccess<PaymentDetails>> {
    return new ApiSuccess(
      await this.payments.reverse(id, reason, { moneyReturned: confirmMoneyReturned, moneyMoved }),
      {
        message: "Payment reversed",
      },
    );
  }

  @Permissions(["customer-receipts:create"])
  @Post("customer-receipts")
  async receipt(
    @Body() { customerId, allocations = [], ...body }: CreateCustomerReceiptDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<PaymentDetails>> {
    const payment = await this.payments.pay({ kind: "customer", id: customerId }, { ...body, allocations }, key);
    return new ApiSuccess(payment, { message: "Receipt recorded" });
  }

  @Permissions(["supplier-payments:create", "inventory:view-cost"])
  @Post("supplier-payments")
  async payment(
    @Body() { supplierId, allocations = [], ...body }: CreateSupplierPaymentDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<PaymentDetails>> {
    const payment = await this.payments.pay({ kind: "supplier", id: supplierId }, { ...body, allocations }, key);
    return new ApiSuccess(payment, { message: "Payment recorded" });
  }

  @Permissions(["refunds:create"])
  @Post("customer-refunds")
  async customerRefund(
    @Body() { customerId, ...body }: CreateCustomerRefundDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<PaymentDetails>> {
    const refund = await this.payments.refund({ kind: "customer", id: customerId }, body, key);
    return new ApiSuccess(refund, { message: "Refund recorded" });
  }

  @Permissions(["refunds:create", "inventory:view-cost"])
  @Post("supplier-refunds")
  async supplierRefund(
    @Body() { supplierId, ...body }: CreateSupplierRefundDto,
    @RequiredIdempotencyKey() key: string,
  ): Promise<ApiSuccess<PaymentDetails>> {
    const refund = await this.payments.refund({ kind: "supplier", id: supplierId }, body, key);
    return new ApiSuccess(refund, { message: "Refund recorded" });
  }
}
