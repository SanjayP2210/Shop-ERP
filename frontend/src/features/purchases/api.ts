import { useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { createDocuments, documentFields, useDocumentAction } from "@/lib/documents";
import { addDecimals } from "@/lib/format";
import { api } from "@/lib/session";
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
  /** The date of the bill, which no correction changes. */
  invoiceDate: z.string(),
  purchaseDate: z.string(),
  /** How often the confirmed bill was corrected, and the day of the last correction. */
  revision: z.number(),
  modifiedBillDate: z.string().nullable(),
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
const billDetailsSchema = billSchema.extend({
  supplierAddress: z.string().nullable(),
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

/**
 * Corrects a confirmed bill, which stays the same bill. Its creditor and dates cannot change, so they are not sent.
 * The API refuses it if the bill was corrected after the user opened it.
 */
export const useAmendBill = () =>
  useDocumentAction(
    "/purchase-bills",
    "amend",
    billDetailsSchema,
    affected,
    ({
      bill: { supplierInvoiceNumber, invoiceDiscountAmount, roundOff, notes, items },
      ...request
    }: {
      id: string;
      bill: BillInput;
      reason: string;
      revision: number;
    }) => ({
      ...{ supplierInvoiceNumber, invoiceDiscountAmount, roundOff, notes, items },
      ...{ reason: request.reason, revision: request.revision },
    }),
  );

/** The whole bill as the history keeps it. */
const versionSchema = z.object({
  supplierInvoiceNumber: z.string(),
  supplierName: z.string(),
  supplierGstin: z.string().nullable(),
  supplierAddress: z.string().nullable(),
  supplierStateCode: z.string(),
  notes: z.string().nullable(),
  discountAmount: z.string(),
  taxableAmount: z.string(),
  cgstAmount: z.string(),
  sgstAmount: z.string(),
  igstAmount: z.string(),
  roundOff: z.string(),
  grandTotal: z.string(),
  items: z.array(
    z.object({
      productId: z.string(),
      productName: z.string(),
      productCode: z.string(),
      hsnCode: z.string().nullable(),
      unitSymbol: z.string(),
      batchNumber: z.string().nullable(),
      expiryDate: z.string().nullable(),
      mrp: z.string().nullable(),
      quantity: z.string(),
      unitPrice: z.string(),
      lineDiscountAmount: z.string(),
      gstRate: z.string(),
    }),
  ),
});
export type BillVersion = z.infer<typeof versionSchema>;

const correctionSchema = z.object({
  id: z.string(),
  revision: z.number(),
  billDate: z.string(),
  modifiedBillDate: z.string(),
  reason: z.string(),
  createdAt: z.string(),
  createdById: z.string(),
  /** Like all amounts and costs here, absent for users who may not see costs. */
  before: versionSchema.optional(),
  after: versionSchema.optional(),
  totalDifference: amount,
  costDifference: amount,
  /** What of it went to goods that were still in stock. The rest is posted nowhere. */
  stockAdjustment: amount,
  /** Null if nothing was owed more or less. */
  ledgerEntryId: z.string().nullable(),
  lines: z.array(
    z.object({
      purchaseItemId: z.string(),
      productId: z.string(),
      productName: z.string(),
      batchNumber: z.string().nullable(),
      previousQuantity: z.string(),
      newQuantity: z.string(),
      remainingQuantity: z.string(),
      costDifference: amount,
      stockAdjustment: amount,
      /** Null if the stock was left as it was. */
      stockMovementId: z.string().nullable(),
    }),
  ),
});
export type Correction = z.infer<typeof correctionSchema>;

/** @param revision Of the bill. Another correction makes the history longer. */
export const useCorrections = (billId: string, revision: number) =>
  useQuery({
    queryKey: ["/purchase-bills", "corrections", billId, revision],
    queryFn: async ({ signal }) =>
      (await api.get(`/purchase-bills/${billId}/corrections`, z.array(correctionSchema), { signal })).data,
  });

/** The GST of a line, or undefined for users who may not see it. */
export const taxOf = ({ cgstAmount, sgstAmount, igstAmount }: BillItem): string | undefined =>
  cgstAmount === undefined || sgstAmount === undefined || igstAmount === undefined
    ? undefined
    : addDecimals([cgstAmount, sgstAmount, igstAmount]);
