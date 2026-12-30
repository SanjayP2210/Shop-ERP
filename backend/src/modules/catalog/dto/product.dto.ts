import { IsBoolean, IsIn, IsOptional, Matches } from "class-validator";
import {
  IsDecimalString,
  IsId,
  IsLine,
  IsOmittable,
  IsPercentage,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { GstTreatment } from "../../../generated/prisma/enums.ts";

/** What a product need not have. `null` means that it has none. */
abstract class OptionalProductFields {
  @IsOptional()
  @IsLine(50)
  barcode?: string | null;

  @IsOptional()
  @IsText(2000)
  description?: string | null;

  @IsOptional()
  @IsId()
  brandId?: string | null;

  /** Not required yet, whatever the GST registration of the business (OQ-05). */
  @IsOptional()
  @Matches(/^(?:\d{2}|\d{4}|\d{6}|\d{8})$/, { message: "hsnCode must have 2, 4, 6 or 8 digits" })
  hsnCode?: string | null;

  /** Why there is no GST, if the rate is 0. `null` if nobody has said so yet. With a rate it is always `TAXABLE`. */
  @IsOptional()
  @IsIn(Object.values(GstTreatment))
  gstTreatment?: GstTreatment | null;

  @IsOptional()
  @IsDecimalString(18, 4)
  mrp?: string | null;

  @IsOptional()
  @IsDecimalString(18, 3)
  minimumStockLevel?: string | null;

  @IsOmittable()
  @IsBoolean()
  trackBatches?: boolean;
}

export class CreateProductDto extends OptionalProductFields {
  @IsLine(50)
  productCode!: string;

  @IsLine(200)
  name!: string;

  @IsId()
  categoryId!: string;

  @IsId()
  unitId!: string;

  @IsPercentage()
  gstRate!: string;

  @IsDecimalString(18, 4)
  purchasePrice!: string;

  @IsDecimalString(18, 4)
  sellingPrice!: string;
}

/** Fields left out stay as they are. */
export class UpdateProductDto extends OptionalProductFields {
  @IsOmittable()
  @IsLine(50)
  productCode?: string;

  @IsOmittable()
  @IsLine(200)
  name?: string;

  @IsOmittable()
  @IsId()
  categoryId?: string;

  @IsOmittable()
  @IsId()
  unitId?: string;

  @IsOmittable()
  @IsPercentage()
  gstRate?: string;

  @IsOmittable()
  @IsDecimalString(18, 4)
  purchasePrice?: string;

  @IsOmittable()
  @IsDecimalString(18, 4)
  sellingPrice?: string;
}
