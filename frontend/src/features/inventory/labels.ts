import type { Option } from "@/components/shared/options";
import type { Adjustment, Movement } from "./api";

const options = (labels: Readonly<Record<string, string>>): readonly Option[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const MOVEMENT_TYPES: Record<Movement["movementType"], string> = {
  OPENING_STOCK: "Opening stock",
  PURCHASE: "Purchase",
  PURCHASE_CORRECTION: "Purchase correction",
  SALE: "Sale",
  PURCHASE_RETURN: "Purchase return",
  SALES_RETURN: "Sales return",
  ADJUSTMENT: "Adjustment",
  REVERSAL: "Reversal",
};
export const MOVEMENT_TYPE_OPTIONS = options(MOVEMENT_TYPES);

export const REASONS: Record<NonNullable<Adjustment["reason"]>, string> = {
  COUNT_DIFFERENCE: "Count difference",
  DAMAGED: "Damaged",
  EXPIRED: "Expired",
  LOST: "Lost",
  OTHER: "Other",
};
export const REASON_OPTIONS = options(REASONS);

export const ADJUSTMENT_TYPES: Record<Adjustment["adjustmentType"], string> = {
  ADJUSTMENT: "Correction",
  OPENING_STOCK: "Opening stock",
};
export const ADJUSTMENT_TYPE_OPTIONS = options(ADJUSTMENT_TYPES);

export const AVAILABILITY_OPTIONS = options({
  IN_STOCK: "In stock",
  LOW_STOCK: "Low stock",
  OUT_OF_STOCK: "Out of stock",
});
export const BATCH_STATUS_OPTIONS = options({
  EXPIRED: "Expired",
  NEAR_EXPIRY: "Near expiry",
  AVAILABLE: "Valid",
  DEPLETED: "No stock left",
});
