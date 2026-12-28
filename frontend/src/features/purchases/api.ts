import * as z from "zod";
import { createDocuments, documentFields, useDocumentAction } from "@/lib/documents";
import { addDecimals } from "@/lib/format";
import type { BillInput, ReturnInput } from "./schemas";

/** Absent for users who may not see costs, never null. */
const amount = z.string().optional();
const taxes = { taxableAmount: amount, cgstAmount: amount, sgstAmount: amount, igstAmount: amount };
const totals = { ...taxes, totalTax: amount, roundOff: amount, grandTotal: amount };
const supplyType = z.enum(["INTRA_STATE", "INTER_STATE"]);
export type SupplyType = z.infer<typeof supplyType>;
const financialYear = z.object({ name: z.string() }).nullable();

const billSchema = z.object({
  ...documentFields,
  ...totals,
  purchaseNumber: z.string().nullable(),
  supplierInvoiceNumber: z.string(),
  invoiceDate: z.string(),
  purchaseDate: z.string(),
  supplierId: z.string(),
  supplierName: z.string(),
  supplierGstin: z.string().nullable(),
  supplierStateCode: z.string().nullable(),
  supplyType,
  paymentStatus: z.enum(["UNPAID", "PARTIALLY_PAID", "PAID"]),
  financialYear,
  subtotal: amount,
  invoiceDiscountAmount: amount,
  discountAmount: amount,
  paidAmount: amount,
  creditedAmount: amount,
  outstandingAmount: amount,
});
const billItemSchema = z.object({
  ...taxes,
  id: z.string(),
  lineNumber: z.number(),
  productId: z.string(),
  productCode: z.string(),
  productName: z.string(),
  hsnCode: z.string().nullable(),
  unitSymbol: z.string(),
  batchId: z.string().nullable(),
  batchNumber: z.string().nullable(),
  expiryDate: z.string().nullable(),
  mrp: z.string().nullable(),
  quantity: z.string(),
  returnedQuantity: z.string(),
  gstRate: z.string(),
  unitPrice: amount,
  grossAmount: amount,
  lineDiscountAmount: amount,
  invoiceDiscountShare: amount,
  lineTotal: amount,
});
const billReference = z.object({ id: z.string(), purchaseNumber: z.string().nullable() }).nullable();
const billDetailsSchema = billSchema.extend({
  supplierAddress: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelledById: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  /** The bill that this one corrected, and the one that corrected this one. */
  amends: billReference,
  amendedBy: billReference,
  editableUntil: z.string(),
  /** Why the bill cannot be edited, or null if it can. The API decides. */
  editBlockedBy: z.enum(["CANCELLED", "WINDOW_CLOSED", "RETURNS", "PAYMENTS"]).nullable(),
  items: z.array(billItemSchema),
});
export type Bill = z.infer<typeof billSchema>;
export type BillItem = z.infer<typeof billItemSchema>;
export type BillDetails = z.infer<typeof billDetailsSchema>;

const returnSchema = z.object({
  ...documentFields,
  ...totals,
  returnNumber: z.string().nullable(),
  purchase: z.object({
    id: z.string(),
    purchaseNumber: z.string().nullable(),
    supplierInvoiceNumber: z.string(),
    supplierName: z.string(),
  }),
  supplierId: z.string(),
  returnDate: z.string(),
  reason: z.string(),
  supplierCreditNoteNumber: z.string().nullable(),
  supplyType,
  financialYear,
  appliedAmount: amount,
});
const returnItemSchema = z.object({
  ...taxes,
  id: z.string(),
  purchaseItemId: z.string(),
  quantity: z.string(),
  lineNumber: z.number(),
  productId: z.string(),
  productCode: z.string(),
  productName: z.string(),
  unitSymbol: z.string(),
  batchId: z.string().nullable(),
  batchNumber: z.string().nullable(),
  lineTotal: amount,
});
const returnDetailsSchema = returnSchema.extend({ items: z.array(returnItemSchema) });
export type Return = z.infer<typeof returnSchema>;
export type ReturnItem = z.infer<typeof returnItemSchema>;
export type ReturnDetails = z.infer<typeof returnDetailsSchema>;

const affected = ["/inventory", "/outstanding/suppliers", "/supplier-ledgers"];

export const bills = createDocuments<Bill, BillDetails, BillInput>({
  path: "/purchase-bills",
  row: billSchema,
  details: billDetailsSchema,
  affects: affected,
});
export const returns = createDocuments<Return, ReturnDetails, ReturnInput>({
  path: "/purchase-returns",
  row: returnSchema,
  details: returnDetailsSchema,
  affects: ["/purchase-bills", ...affected],
});

/** Corrects a confirmed bill. The answer is the bill that takes its place. */
export const useAmendBill = () =>
  useDocumentAction(
    "/purchase-bills",
    "amend",
    billDetailsSchema,
    affected,
    ({ bill, reason }: { id: string; bill: BillInput; reason: string }) => ({ ...bill, reason }),
  );

/** The GST of a line, or undefined for users who may not see it. */
export const taxOf = ({ cgstAmount, sgstAmount, igstAmount }: BillItem): string | undefined =>
  cgstAmount === undefined || sgstAmount === undefined || igstAmount === undefined
    ? undefined
    : addDecimals([cgstAmount, sgstAmount, igstAmount]);
