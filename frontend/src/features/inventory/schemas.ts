import * as z from "zod";
import {
  hasMoreDecimals,
  isNumber,
  optionalDate,
  optionalDecimal,
  optionalText,
  requiredDate,
  requiredDecimal,
  requiredLine,
} from "@/lib/validation";
import { isZero, negated } from "./quantities";

export const batchSchema = z.object({
  batchNumber: requiredLine(100),
  expiryDate: optionalDate,
  mrp: optionalDecimal(18, 4),
});
export type BatchInput = z.output<typeof batchSchema>;

const fields = z.object({
  adjustmentType: z.enum(["ADJUSTMENT", "OPENING_STOCK"]),
  adjustmentDate: requiredDate,
  productId: z.string().min(1, "Choose a product"),
  batchId: z.string().transform((value) => value || null),
  /** How the amount is meant. Opening stock always comes in. */
  method: z.enum(["COUNTED", "IN", "OUT"]),
  amount: requiredDecimal(18, 3),
  unitCost: optionalDecimal(18, 4),
  reason: z.string().transform((value) => value || null),
  notes: optionalText(2000),
});
export type AdjustmentForm = z.input<typeof fields>;

export interface AdjustmentInput {
  adjustmentType: "ADJUSTMENT" | "OPENING_STOCK";
  adjustmentDate: string;
  productId: string;
  batchId: string | null;
  quantity?: string;
  countedQuantity?: string;
  unitCost?: string | null;
  reason: string | null;
  notes: string | null;
}

/**
 * @param product Undefined until it is loaded.
 * @param isCostHidden The draft may have a unit cost that the user may not see.
 */
export const adjustmentSchema = ({
  today,
  product,
  isCostHidden,
}: {
  today: string;
  product: { trackBatches: boolean; unit: { symbol: string; decimalPlaces: number } } | undefined;
  isCostHidden: boolean;
}) =>
  fields
    .superRefine((values, context) => {
      const issue = (field: string, message: string) => context.addIssue({ code: "custom", path: [field], message });
      const isOpening = values.adjustmentType === "OPENING_STOCK";
      if (values.adjustmentDate > today) issue("adjustmentDate", "The date must not be in the future");
      if (product?.trackBatches && values.batchId === null) issue("batchId", "Choose the batch");
      if (product && hasMoreDecimals(values.amount, product.unit.decimalPlaces)) {
        const { symbol, decimalPlaces } = product.unit;
        issue("amount", decimalPlaces === 0 ? `Whole ${symbol} only` : `At most ${decimalPlaces} decimals`);
      }
      // Nothing may be left in a count.
      if ((isOpening || values.method !== "COUNTED") && isNumber(values.amount) && isZero(values.amount)) {
        issue("amount", "Enter a number above 0");
      }
      if (isOpening) {
        if (values.unitCost === null && !isCostHidden) issue("unitCost", "Opening stock needs a unit cost");
        return;
      }
      if (values.reason === null) issue("reason", "Choose a reason");
      if (values.reason === "OTHER" && values.notes === null) issue("notes", "Explain the reason in the notes");
    })
    .transform(({ method, amount, ...values }): AdjustmentInput => {
      const isOpening = values.adjustmentType === "OPENING_STOCK";
      const quantity =
        !isOpening && method === "COUNTED"
          ? { countedQuantity: amount }
          : { quantity: !isOpening && method === "OUT" ? negated(amount) : amount };
      return {
        ...values,
        ...quantity,
        batchId: product?.trackBatches === false ? null : values.batchId,
        // Goods leave at the average cost.
        unitCost: !isOpening && method === "OUT" ? null : values.unitCost,
        reason: isOpening ? null : values.reason,
      };
    });
