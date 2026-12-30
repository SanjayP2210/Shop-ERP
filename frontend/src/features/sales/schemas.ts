import * as z from "zod";
import { isMore, returnable } from "@/lib/amounts";
import {
  amountOrZero,
  hasMoreDecimals,
  isNumber,
  isSameNumber,
  optionalDecimal,
  optionalText,
  percentage,
  isMobileNumber,
  phone,
  positiveDecimal,
  requiredDate,
  requiredLine,
} from "@/lib/validation";
import { isZeroRate } from "@/lib/gst-treatment";
import { addQuantities, lineAmount, pendingDispatch, previewSale } from "./calculation";

const REQUIRED = "This field is required";

/** What a line shows of its product and needs to check it. Not sent. */
export interface LineProduct {
  name: string;
  code: string;
  unit: string;
  /** Unknown for a line of a saved draft, whose product may have changed since. The API checks it. */
  decimalPlaces?: number;
  trackBatches?: boolean;
  hsnCode?: string | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  /** Of the product, for a batch without its own. */
  mrp?: string;
  /** Of the product. The line can have another one. */
  gstRate?: string;
  /** Why the product has no GST, if it is recorded there. Then nothing else counts for the line. */
  noGstReason?: string;
  /** A line of a saved draft. Its list price can be older than the selling price of the product now. */
  isSaved?: boolean;
}

const saleLine = z
  .object({
    productId: z.string(),
    product: z.custom<LineProduct>(),
    /** Empty for a product without batch tracking. */
    batchId: z.string(),
    /** Of the batch, or else of the product. */
    mrp: z.string(),
    gstRate: percentage,
    /** Why this line has no GST. Empty if it has, or if nobody has said it. */
    gstTreatment: z.string(),
    /** On the price basis of the sale. Empty if unknown. */
    listPrice: z.string(),
    quantity: positiveDecimal(18, 3),
    unitPrice: optionalDecimal(18, 4),
    discountAmount: amountOrZero(18, 2),
  })
  .superRefine((value, context) => {
    const issue = (field: string, message: string) => context.addIssue({ code: "custom", path: [field], message });
    const { decimalPlaces = 3, unit, trackBatches } = value.product;
    if (hasMoreDecimals(value.quantity, decimalPlaces)) {
      issue("quantity", decimalPlaces === 0 ? `Whole ${unit} only` : `At most ${decimalPlaces} decimals`);
    }
    if (trackBatches && value.batchId === "") issue("batchId", "Choose the batch that is sold");
    // Without a price here, the API takes the selling price, which is then not known.
    if (value.unitPrice === null && (value.listPrice === "" || value.product.isSaved)) return;
    const line = { ...value, unitPrice: value.unitPrice ?? "" };
    const isComplete = isNumber(value.quantity) && isNumber(value.discountAmount);
    if (isComplete && lineAmount(line) === undefined) issue("discountAmount", "Higher than the line amount");
  })
  // Without what is only shown. A price that is left out is the selling price of the product.
  // Its GST rate is also left out, so that the API takes the one that the product has when the sale is confirmed.
  .transform(({ productId, product, batchId, quantity, unitPrice, discountAmount, gstRate, gstTreatment }) => ({
    productId,
    batchId: batchId || null,
    quantity,
    ...(unitPrice !== null && { unitPrice }),
    discountAmount,
    ...(!isSameNumber(gstRate, product.gstRate) && { gstRate }),
    ...(isZeroRate(gstRate) && gstTreatment !== "" && { gstTreatment }),
  }));

const saleFields = z.object({
  customerId: z.string(),
  /** Of a counter sale to somebody who is not chosen from the debtors. */
  customer: z.object({ name: z.string(), phone, billingAddress: optionalText(1000) }),
  invoiceDate: requiredDate,
  invoiceDiscountAmount: amountOrZero(18, 2),
  notes: optionalText(2000),
  items: z.array(saleLine).min(1, "Add at least one product").max(200, "A bill can have at most 200 lines"),
});
export type SaleForm = z.input<typeof saleFields>;
export type SaleLineForm = SaleForm["items"][number];
export type SaleValues = z.output<typeof saleFields>;
/** Of a chosen debtor. */
export type SaleInput = Omit<SaleValues, "customer">;
/** Either somebody who is entered, or a chosen debtor. */
export type CounterSaleInput = Omit<SaleValues, "customerId" | "customer"> &
  ({ customer: SaleValues["customer"] } | { customerId: string });

/**
 * @param today No date may be after it.
 * @param lines As they are in the form, to compare the discount on the whole bill with them.
 * @param isNewCustomer Whether the debtor is entered instead of chosen.
 */
export const saleSchema = (today: string, lines: () => readonly SaleLineForm[], isNewCustomer = () => false) =>
  saleFields.superRefine(({ customerId, customer, invoiceDate, invoiceDiscountAmount }, context) => {
    const issue = (field: string, message: string) =>
      context.addIssue({ code: "custom", path: field.split("."), message });
    if (isNewCustomer()) {
      const name = requiredLine(200).safeParse(customer.name);
      if (!name.success) issue("customer.name", name.error.issues[0]?.message ?? REQUIRED);
      // The shop asks every customer at the counter for these, whatever the amount.
      if (customer.phone === null) issue("customer.phone", REQUIRED);
      else if (!isMobileNumber(customer.phone)) issue("customer.phone", "Enter a 10-digit mobile number");
      if (customer.billingAddress === null) issue("customer.billingAddress", REQUIRED);
    } else if (customerId === "") issue("customerId", "Choose a debtor");
    if (invoiceDate > today) issue("invoiceDate", "The date must not be in the future");
    const amounts = previewSale(lines(), "", undefined, undefined);
    if (amounts && isMore(invoiceDiscountAmount, amounts.net)) {
      issue("invoiceDiscountAmount", "Higher than the amount of the bill");
    }
  });

const dispatchLine = z
  .object({
    saleItemId: z.string(),
    original: z.custom<{ dispatchableQuantity: string; dispatchedQuantity: string }>(),
    /** Empty for a line that stays. */
    quantity: optionalDecimal(18, 3),
  })
  .superRefine(({ original, quantity }, context) => {
    const pending = pendingDispatch(original);
    if (quantity === null || !isMore(quantity, pending)) return;
    context.addIssue({ code: "custom", path: ["quantity"], message: `At most ${pending} is still to be dispatched` });
  });

const isEntered = (quantity: string | null): quantity is string => quantity !== null && /[1-9]/.test(quantity);

const dispatchFields = z.object({
  dispatchDate: requiredDate,
  remarks: optionalText(2000),
  items: z
    .array(dispatchLine)
    .refine((items) => items.some(({ quantity }) => isEntered(quantity)), "Enter the quantity of at least one product")
    .transform((items) =>
      items.flatMap(({ saleItemId, quantity }) => (isEntered(quantity) ? [{ saleItemId, quantity }] : [])),
    ),
});
export type DispatchForm = z.input<typeof dispatchFields>;
export type DispatchInput = z.output<typeof dispatchFields>;

export const dispatchSchema = (invoiceDate: string, today: string) =>
  dispatchFields.superRefine(({ dispatchDate }, context) => {
    const issue = (message: string) => context.addIssue({ code: "custom", path: ["dispatchDate"], message });
    if (dispatchDate > today) issue("The date must not be in the future");
    if (dispatchDate < invoiceDate) issue("The dispatch cannot be dated before the bill");
  });

/** The fields of a return line for the conditions, in the order in which they are sent. */
export const CONDITIONS = [
  { field: "sellable", disposition: "SELLABLE", label: "Sellable" },
  { field: "damaged", disposition: "DAMAGED", label: "Damaged" },
  { field: "expired", disposition: "EXPIRED", label: "Expired" },
] as const;

const returnLine = z
  .object({
    saleItemId: z.string(),
    original: z.custom<{ quantity: string; returnedQuantity: string }>(),
    sellable: optionalDecimal(18, 3),
    damaged: optionalDecimal(18, 3),
    expired: optionalDecimal(18, 3),
  })
  .superRefine((line, context) => {
    const entered = CONDITIONS.filter(({ field }) => line[field] !== null);
    const total = addQuantities(entered.map(({ field }) => line[field] ?? ""));
    const { quantity, returnedQuantity } = line.original;
    const left = returnable({ quantity, returnedQuantity });
    const last = entered.at(-1);
    if (last && isMore(total, left)) {
      context.addIssue({ code: "custom", path: [last.field], message: `At most ${left} can come back in all` });
    }
  });

type ReturnLineValues = z.output<typeof returnLine>;

/** One entry for each line and condition that has a quantity. */
const comingBack = (items: readonly ReturnLineValues[]) =>
  items.flatMap((line, index) =>
    CONDITIONS.flatMap(({ field, disposition }) => {
      const quantity = line[field];
      return isEntered(quantity) ? [{ saleItemId: line.saleItemId, quantity, disposition, index, field }] : [];
    }),
  );

const returnFields = z.object({
  returnDate: requiredDate,
  reason: requiredLine(500),
  notes: optionalText(2000),
  items: z
    .array(returnLine)
    .refine((items) => comingBack(items).length > 0, "Enter the quantity of at least one product")
    .transform((items) =>
      comingBack(items).map(({ saleItemId, quantity, disposition }) => ({ saleItemId, quantity, disposition })),
    ),
});
export type ReturnForm = z.input<typeof returnFields>;
export type ReturnInput = z.output<typeof returnFields> & { saleId?: string };

export const returnSchema = (invoiceDate: string, today: string) =>
  returnFields.superRefine(({ returnDate }, context) => {
    const issue = (message: string) => context.addIssue({ code: "custom", path: ["returnDate"], message });
    if (returnDate > today) issue("The date must not be in the future");
    if (returnDate < invoiceDate) issue("The return cannot be dated before the bill");
  });

/** The field of the form for each line of the request, because errors of the API count those of the request. */
export const returnFieldsSent = (items: ReturnForm["items"]) =>
  comingBack(
    items.map((line) => ({
      ...line,
      sellable: line.sellable.trim() || null,
      damaged: line.damaged.trim() || null,
      expired: line.expired.trim() || null,
    })),
  ).map(({ index, field }) => `items.${index}.${field}`);
