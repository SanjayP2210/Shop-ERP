import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsUUID,
  ValidateNested,
} from "class-validator";
import {
  IsBusinessDate,
  IsDecimalString,
  IsId,
  IsLine,
  IsOmittable,
  IsPercentage,
  IsPositiveDecimalString,
  IsSearchText,
  IsText,
  IsTimestamp,
} from "../../../common/decorators/validation.decorators.ts";
import { DocumentQueryDto } from "../../../common/dto/document-query.dto.ts";
import { GstTreatment, PaymentStatus } from "../../../generated/prisma/enums.ts";
import { IsMobile } from "../../parties/index.ts";
import { DISPATCH_STATUSES, type DispatchState } from "../dispatch-status.ts";

/** One product from one batch. Goods of two batches are two lines. */
export class SaleItemDto {
  @IsId()
  productId!: string;

  /** The batch that the user picked. Needed for a product with batch tracking, refused for any other. */
  @IsOptional()
  @IsId()
  batchId?: string | null;

  @IsPositiveDecimalString(18, 3)
  quantity!: string;

  /** With or without GST, as the invoice says. The selling price of the product if left out. */
  @IsOmittable()
  @IsDecimalString(18, 4)
  unitPrice?: string;

  /** Of the whole line, on the same basis as the price. */
  @IsOmittable()
  @IsDecimalString(18, 2)
  discountAmount?: string;

  /** That of the product if left out. Another one needs `products:update-prices`. */
  @IsOmittable()
  @IsPercentage()
  gstRate?: string;

  /**
   * Why there is no GST, if the rate is 0. Only counts if the product does not say it. Entering it needs
   * `products:update-prices`, like a rate.
   */
  @IsOptional()
  @IsIn(Object.values(GstTreatment))
  gstTreatment?: GstTreatment | null;
}

/** Tax amounts, totals and whether prices include GST are decided by the server, never accepted. */
abstract class OptionalSaleFields {
  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  /** On the same basis as the prices. Divided over the lines. */
  @IsOmittable()
  @IsDecimalString(18, 2)
  invoiceDiscountAmount?: string;
}

export class CreateSaleDto extends OptionalSaleFields {
  @IsId()
  customerId!: string;

  @IsBusinessDate()
  invoiceDate!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];
}

/** What a customer at the counter is always asked for. The business wants all of it, whatever the amount. */
export class CounterCustomerDto {
  @IsLine(200)
  name!: string;

  @IsMobile()
  phone!: string;

  @IsText(1000)
  billingAddress!: string;
}

/** A sale at the counter, either to somebody who is entered now, or to a known customer who has all details. */
export class CreateCounterSaleDto extends OptionalSaleFields {
  @IsOmittable()
  @IsObject()
  @ValidateNested()
  @Type(() => CounterCustomerDto)
  customer?: CounterCustomerDto;

  @IsOmittable()
  @IsId()
  customerId?: string;

  @IsBusinessDate()
  invoiceDate!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];
}

/** Fields left out stay as they are. `items` replaces all of them. */
export class UpdateSaleDto extends OptionalSaleFields {
  @IsOmittable()
  @IsId()
  customerId?: string;

  @IsOmittable()
  @IsBusinessDate()
  invoiceDate?: string;

  @IsOmittable()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items?: SaleItemDto[];
}

export class ConfirmSaleDto {
  /**
   * `updatedAt` of the draft that the user reviewed. Needed for an exceptional discount and for a date that only the
   * owner may confirm. Whenever it is sent, only that version is confirmed.
   */
  @IsOmittable()
  @IsTimestamp()
  updatedAt?: string;
}

export class CancelDto {
  @IsLine(500)
  reason!: string;
}

/** `search` finds the invoice number and the name of the customer. */
export class ListSalesDto extends DocumentQueryDto {
  @IsIn(["invoiceDate", "invoiceNumber", "createdAt"])
  sortBy: "invoiceDate" | "invoiceNumber" | "createdAt" = "createdAt";

  @IsOptional()
  @IsUUID()
  customerId?: string;

  /** Sales with this product. */
  @IsOptional()
  @IsUUID()
  productId?: string;

  /** Sales from a batch with this number. */
  @IsOptional()
  @IsSearchText()
  batchNumber?: string;

  @IsOptional()
  @IsIn(Object.values(PaymentStatus))
  paymentStatus?: PaymentStatus;

  /** Only confirmed sales have one. */
  @IsOptional()
  @IsIn(DISPATCH_STATUSES)
  dispatchStatus?: DispatchState;
}
