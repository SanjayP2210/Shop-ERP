import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Min,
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
  IsSignedDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { DocumentQueryDto } from "../../../common/dto/document-query.dto.ts";
import { PaymentStatus } from "../../../generated/prisma/enums.ts";

/** One product, in one batch. */
export class PurchaseItemDto {
  @IsId()
  productId!: string;

  @IsPositiveDecimalString(18, 3)
  quantity!: string;

  /** Without GST. */
  @IsDecimalString(18, 4)
  unitPrice!: string;

  /** Of the whole line. */
  @IsOmittable()
  @IsDecimalString(18, 2)
  discountAmount?: string;

  /** That of the product if left out. Required if the supplier has no GSTIN. */
  @IsOmittable()
  @IsPercentage()
  gstRate?: string;

  /** Only for a product with batch tracking, which needs it. */
  @IsOptional()
  @IsLine(100)
  batchNumber?: string | null;

  @IsOptional()
  @IsBusinessDate()
  expiryDate?: string | null;

  @IsOptional()
  @IsDecimalString(18, 4)
  mrp?: string | null;
}

/** Totals are calculated, never accepted. */
abstract class OptionalPurchaseFields {
  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  /** Before tax. Divided over the lines. */
  @IsOmittable()
  @IsDecimalString(18, 2)
  invoiceDiscountAmount?: string;

  /** To match the total of the supplier. At most 1.00 up or down. */
  @IsOmittable()
  @IsSignedDecimalString(18, 2)
  roundOff?: string;
}

export class CreatePurchaseBillDto extends OptionalPurchaseFields {
  @IsId()
  supplierId!: string;

  @IsLine(50)
  supplierInvoiceNumber!: string;

  /** Printed on the invoice. */
  @IsBusinessDate()
  invoiceDate!: string;

  /** When the goods were received. Decides the financial year. */
  @IsBusinessDate()
  purchaseDate!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemDto)
  items!: PurchaseItemDto[];
}

/**
 * What a confirmed bill should say, and why it is corrected. Its number, supplier and dates cannot be changed, so they
 * are not accepted.
 */
export class AmendPurchaseBillDto extends OptionalPurchaseFields {
  @IsLine(50)
  supplierInvoiceNumber!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemDto)
  items!: PurchaseItemDto[];

  @IsLine(500)
  reason!: string;

  /** Of the bill that the user has seen, so that nobody overwrites a correction that they do not know. */
  @IsInt()
  @Min(0)
  revision!: number;
}

/** Fields left out stay as they are. `items` replaces all of them. */
export class UpdatePurchaseBillDto extends OptionalPurchaseFields {
  @IsOmittable()
  @IsId()
  supplierId?: string;

  @IsOmittable()
  @IsLine(50)
  supplierInvoiceNumber?: string;

  @IsOmittable()
  @IsBusinessDate()
  invoiceDate?: string;

  @IsOmittable()
  @IsBusinessDate()
  purchaseDate?: string;

  @IsOmittable()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemDto)
  items?: PurchaseItemDto[];
}

/** `search` finds our number, that of the supplier's invoice, and the name of the supplier. */
export class ListPurchaseBillsDto extends DocumentQueryDto {
  @IsIn(["purchaseDate", "invoiceDate", "createdAt"])
  sortBy: "purchaseDate" | "invoiceDate" | "createdAt" = "createdAt";

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  /** Bills with this product. */
  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsIn(Object.values(PaymentStatus))
  paymentStatus?: PaymentStatus;
}
