import * as z from "zod";
import {
  amountOrZero,
  hasMoreDecimals,
  isNumber,
  optionalDate,
  optionalDecimal,
  optionalLine,
  optionalText,
  percentage,
  positiveDecimal,
  requiredDate,
  requiredDecimal,
  requiredLine,
  requiredText,
  roundOff,
} from "@/lib/validation";
import { exceedsReturnable, lineAmount, returnable } from "./calculation";

/** What a line shows of its product and needs to check it. Not sent. */
export interface LineProduct {
  name: string;
  code: string;
  unit: string;
  /** Only to print it. */
  hsnCode?: string | null;
  /** Both are unknown for a line of a saved draft, whose product may have changed since. The API checks them. */
  decimalPlaces?: number;
  trackBatches?: boolean;
}

const line = z
  .object({
    productId: z.string(),
    product: z.custom<LineProduct>(),
    quantity: positiveDecimal(18, 3),
    unitPrice: requiredDecimal(18, 4),
    discountAmount: amountOrZero(18, 2),
    gstRate: percentage,
    batchNumber: optionalLine(100),
    expiryDate: optionalDate,
    mrp: optionalDecimal(18, 4),
  })
  .superRefine((value, context) => {
    const issue = (field: string, message: string) => context.addIssue({ code: "custom", path: [field], message });
    const { decimalPlaces = 3, unit, trackBatches } = value.product;
    if (hasMoreDecimals(value.quantity, decimalPlaces)) {
      issue("quantity", decimalPlaces === 0 ? `Whole ${unit} only` : `At most ${decimalPlaces} decimals`);
    }
    const isComplete = [value.quantity, value.unitPrice, value.discountAmount].every(isNumber);
    if (isComplete && lineAmount(value) === undefined) issue("unitPrice", "The line is below its earlier discount");
    if (trackBatches && value.batchNumber === null) issue("batchNumber", "Enter the batch number");
  })
  // Without what is only shown.
  .transform(({ productId, quantity, unitPrice, discountAmount, gstRate, batchNumber, expiryDate, mrp }) => ({
    productId,
    quantity,
    unitPrice,
    discountAmount,
    gstRate,
    batchNumber,
    expiryDate,
    mrp,
  }));
const lines = z.array(line).min(1, "Add at least one product").max(200, "A bill can have at most 200 lines");

const billFields = z.object({
  supplierId: z.string().min(1, "Choose a creditor"),
  supplierInvoiceNumber: requiredLine(50),
  invoiceDate: requiredDate,
  purchaseDate: requiredDate,
  invoiceDiscountAmount: amountOrZero(18, 2),
  roundOff,
  notes: optionalText(2000),
  items: lines,
});

/**
 * @param today No date may be after it.
 * @param areLinesLocked For users who may not see the prices of the saved lines, and so cannot save them again.
 */
export const billSchema = (today: string, areLinesLocked: boolean) =>
  billFields
    .extend({ items: areLinesLocked ? (z.any() as unknown as typeof lines) : lines })
    .superRefine(({ invoiceDate, purchaseDate, items }, context) => {
      const issue = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message });
      if (invoiceDate > today) issue(["invoiceDate"], "The date must not be in the future");
      if (purchaseDate > today) issue(["purchaseDate"], "The date must not be in the future");
      if (areLinesLocked) return;
      for (const [index, { expiryDate }] of items.entries()) {
        if (expiryDate !== null && expiryDate < purchaseDate) {
          issue(["items", index, "expiryDate"], "It had expired when it was purchased");
        }
      }
    });
export type BillForm = z.input<typeof billFields>;
export type LineForm = BillForm["items"][number];
export type BillInput = z.output<typeof billFields>;

const returnLine = z
  .object({
    purchaseItemId: z.string(),
    original: z.custom<{ quantity: string; returnedQuantity: string }>(),
    /** Empty for a line that does not go back. */
    quantity: optionalDecimal(18, 3),
  })
  .superRefine(({ original, quantity }, context) => {
    if (quantity === null || !exceedsReturnable(original, quantity)) return;
    const message = `At most ${returnable(original)} can go back`;
    context.addIssue({ code: "custom", path: ["quantity"], message });
  });

/** Lines of the bill without a quantity are left out. */
const goesBack = (quantity: string | null): quantity is string => quantity !== null && /[1-9]/.test(quantity);

const returnFields = z.object({
  returnDate: requiredDate,
  reason: requiredText(500),
  supplierCreditNoteNumber: optionalLine(50),
  roundOff,
  notes: optionalText(2000),
  items: z
    .array(returnLine)
    .refine((items) => items.some(({ quantity }) => goesBack(quantity)), "Enter the quantity of at least one product")
    .transform((items) =>
      items.flatMap(({ purchaseItemId, quantity }) => (goesBack(quantity) ? [{ purchaseItemId, quantity }] : [])),
    ),
});

export const returnSchema = (purchaseDate: string, today: string) =>
  returnFields.superRefine(({ returnDate }, context) => {
    const issue = (message: string) => context.addIssue({ code: "custom", path: ["returnDate"], message });
    if (returnDate > today) issue("The date must not be in the future");
    if (returnDate < purchaseDate) issue("The return cannot be dated before the purchase");
  });
export type ReturnForm = z.input<typeof returnFields>;
export type ReturnInput = z.output<typeof returnFields> & { purchaseId?: string };
/** Which line of the form each line of the request was, because errors of the API count those of the request. */
export const sentLines = (items: ReturnForm["items"]) =>
  items.flatMap(({ quantity }, index) => (goesBack(quantity) ? [index] : []));
