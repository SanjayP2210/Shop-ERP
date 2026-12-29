import * as z from "zod";
import {
  hsnCode,
  isLess,
  optionalDecimal,
  optionalText,
  percentage,
  requiredDecimal,
  requiredLine,
} from "@/lib/validation";

export const nameSchema = z.object({ name: requiredLine(100) });
export type NameInput = z.output<typeof nameSchema>;

export const categorySchema = z.object({ name: requiredLine(100), description: optionalText(2000) });
export type CategoryInput = z.output<typeof categorySchema>;

export const unitSchema = z.object({
  name: requiredLine(50),
  symbol: requiredLine(20),
  decimalPlaces: z.enum(["0", "1", "2", "3"]).transform(Number),
});
export type UnitInput = z.output<typeof unitSchema>;

const productFields = z.object({
  productCode: requiredLine(50),
  name: requiredLine(200),
  description: optionalText(2000),
  categoryId: z.string().min(1, "Choose a category"),
  brandId: z.string().transform((value) => value || null),
  unitId: z.string().min(1, "Choose a unit"),
  hsnCode,
  gstRate: percentage,
  /** Why there is no GST. Not asked for with a rate. */
  gstTreatment: z.string().transform((value) => value || null),
  purchasePrice: requiredDecimal(18, 4),
  sellingPrice: requiredDecimal(18, 4),
  mrp: optionalDecimal(18, 4),
  trackBatches: z.boolean(),
});

type Prices = Pick<z.output<typeof productFields>, "mrp" | "sellingPrice">;
const mrpCoversPrice = ({ mrp, sellingPrice }: Prices) => mrp === null || !isLess(mrp, sellingPrice);
const mrpError = { path: ["mrp"], message: "The MRP must not be lower than the selling price" };

export const productSchema = productFields.refine(mrpCoversPrice, mrpError);
/** For users who may change the purchase price but not see it. Empty means unchanged. */
export const hiddenCostProductSchema = productFields
  .extend({ purchasePrice: optionalDecimal(18, 4) })
  .refine(mrpCoversPrice, mrpError);

export type ProductInput = z.output<typeof hiddenCostProductSchema>;
export type ProductForm = z.input<typeof productSchema>;
