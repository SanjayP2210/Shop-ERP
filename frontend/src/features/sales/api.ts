import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import { createDocuments, documentFields, useDocumentAction, useRequestKey } from "@/lib/documents";
import { gstTreatment } from "@/lib/gst-treatment";
import { imageAddress, imageSchema } from "@/lib/image";
import { createResource, refresh, toSaved, withoutEmpty } from "@/lib/resource";
import { api } from "@/lib/session";
import type { CounterSaleInput, DispatchInput, ReturnInput, SaleInput } from "./schemas";

const supplyType = z.enum(["INTRA_STATE", "INTER_STATE"]);
export type SupplyType = z.infer<typeof supplyType>;
const financialYear = z.object({ name: z.string() }).nullable();
export const DISPOSITIONS = ["SELLABLE", "DAMAGED", "EXPIRED"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

const taxes = { taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string() };
const totals = { ...taxes, totalTax: z.string(), roundOff: z.string(), grandTotal: z.string() };

const saleSchema = z.object({
  ...documentFields,
  ...totals,
  invoiceNumber: z.string().nullable(),
  invoiceDate: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  customerGstin: z.string().nullable(),
  placeOfSupply: z.string().nullable(),
  supplyType,
  pricesIncludeTax: z.boolean(),
  /** Entered at the counter, where the name, mobile number and address of the customer are required. */
  isCounterSale: z.boolean(),
  subtotal: z.string(),
  invoiceDiscountAmount: z.string(),
  discountAmount: z.string(),
  effectiveDiscountPercent: z.string(),
  discountAuthorizedById: z.string().nullable(),
  paidAmount: z.string(),
  creditedAmount: z.string(),
  outstandingAmount: z.string(),
  paymentStatus: z.enum(["UNPAID", "PARTIALLY_PAID", "PAID"]),
  financialYear,
  cancelledAt: z.string().nullable(),
  cancelledById: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  /** Of a confirmed sale. */
  dispatchStatus: z.enum(["PENDING", "PARTIALLY_DISPATCHED", "FULLY_DISPATCHED"]).nullable(),
});
// Without `unitCost`, which the API sends to users who may see costs. Nothing of a sale shows it.
const saleItemSchema = z.object({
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
  listPrice: z.string(),
  unitPrice: z.string(),
  grossAmount: z.string(),
  lineDiscountAmount: z.string(),
  invoiceDiscountShare: z.string(),
  gstRate: z.string(),
  gstTreatment,
  /** That of the product when the line was saved. Null on older lines, which have the rate of their product. */
  listGstRate: z.string().nullable(),
  listGstTreatment: gstTreatment,
  lineTotal: z.string(),
  returnedQuantity: z.string(),
  dispatchableQuantity: z.string(),
  dispatchedQuantity: z.string(),
});
const saleDetailsSchema = saleSchema.extend({
  sellerName: z.string().nullable(),
  sellerGstin: z.string().nullable(),
  sellerStateCode: z.string().nullable(),
  sellerAddress: z.string().nullable(),
  /** Like the bank details, null on sales from before they were kept. */
  sellerPhone: z.string().nullable(),
  sellerEmail: z.string().nullable(),
  sellerPan: z.string().nullable(),
  sellerDrugLicenceNumbers: z.string().nullable(),
  /** What the invoice is called. Null for a draft, and on sales from before it was kept. */
  sellerIsCompositionTaxpayer: z.boolean(),
  documentType: z.enum(["TAX_INVOICE", "BILL_OF_SUPPLY", "INVOICE_CUM_BILL_OF_SUPPLY", "INVOICE"]).nullable(),
  billingAddress: z.string().nullable(),
  shippingAddress: z.string().nullable(),
  /** Of a draft that was loaded: what to know about its GST before it is confirmed. */
  gstWarnings: z.array(z.string()).optional(),
  items: z.array(saleItemSchema),
});
export type Sale = z.infer<typeof saleSchema>;
export type SaleItem = z.infer<typeof saleItemSchema>;
export type SaleDetails = z.infer<typeof saleDetailsSchema>;

/** What a confirmed or cancelled sale changes besides itself. */
const ISSUED = ["/inventory", "/outstanding/customers", "/customer-ledgers"];

export const sales = createDocuments<Sale, SaleDetails, SaleInput>({
  path: "/sales",
  row: saleSchema,
  details: saleDetailsSchema,
  affects: ISSUED,
  confirmsVersion: true,
});

/** A sale at the counter. Somebody who is not a debtor yet is added by the API together with the sale. */
export function useCreateCounterSale() {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    mutationFn: async (input: CounterSaleInput) => {
      const body = withoutEmpty(input);
      return toSaved(await api.post("/sales/counter", saleDetailsSchema, body, { idempotencyKey: key.of(body) }));
    },
    onSuccess: (saved) => {
      key.finish();
      client.setQueryData(["/sales", "details", saved.data.id], saved.data);
      refresh(client, ["/sales", "/customers"]);
    },
  });
}

const invoiceBankSchema = z
  .object({
    accountHolder: z.string().nullable(),
    bankName: z.string().nullable(),
    branch: z.string().nullable(),
    accountNumber: z.string().nullable(),
    ifsc: z.string().nullable(),
    qrImage: imageSchema.transform(imageAddress).nullable(),
  })
  .nullable();
export type InvoiceBank = z.infer<typeof invoiceBankSchema>;

/** Where the customer pays a confirmed sale. It never changes, and is not kept once no invoice shows it. */
export const invoiceBankQuery = (saleId: string) =>
  queryOptions({
    queryKey: ["/sales", "bank-details", saleId],
    queryFn: async ({ signal }) => (await api.get(`/sales/${saleId}/bank-details`, invoiceBankSchema, { signal })).data,
    gcTime: 0,
  });

export const useCancelSale = () =>
  useDocumentAction("/sales", "cancel", saleDetailsSchema, ISSUED, ({ reason }: { id: string; reason: string }) => ({
    reason,
  }));

const dispatchSchema = z.object({
  id: z.string(),
  dispatchNumber: z.string(),
  dispatchDate: z.string(),
  status: z.enum(["ACTIVE", "CANCELLED"]),
  remarks: z.string().nullable(),
  saleId: z.string(),
  sale: z.object({
    invoiceNumber: z.string().nullable(),
    customerId: z.string(),
    customerName: z.string(),
    shippingAddress: z.string().nullable(),
  }),
  cancelledAt: z.string().nullable(),
  cancelledById: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string(),
});
const dispatchDetailsSchema = dispatchSchema.extend({
  items: z.array(
    z.object({
      id: z.string(),
      saleItemId: z.string(),
      lineNumber: z.number(),
      productId: z.string(),
      productCode: z.string(),
      productName: z.string(),
      unitSymbol: z.string(),
      batchNumber: z.string().nullable(),
      quantity: z.string(),
      invoiceQuantity: z.string(),
      dispatchedQuantity: z.string(),
      returnedQuantity: z.string(),
      pendingQuantity: z.string(),
    }),
  ),
});
export type Dispatch = z.infer<typeof dispatchSchema>;
export type DispatchDetails = z.infer<typeof dispatchDetailsSchema>;

/** A dispatch moves no stock. It changes what of its invoice is still to be dispatched. */
export const { useList: useDispatches, useDetails: useDispatch } = createResource<
  Dispatch,
  DispatchDetails,
  DispatchInput
>({ path: "/dispatches", row: dispatchSchema, details: dispatchDetailsSchema });

export function useCreateDispatch() {
  const client = useQueryClient();
  const key = useRequestKey();
  return useMutation({
    mutationFn: async (input: DispatchInput & { saleId: string }) => {
      const body = withoutEmpty(input);
      return toSaved(await api.post("/dispatches", dispatchDetailsSchema, body, { idempotencyKey: key.of(body) }));
    },
    onSuccess: ({ data }) => {
      key.finish();
      client.setQueryData(["/dispatches", "details", data.id], data);
      refresh(client, ["/dispatches", "/sales"]);
    },
    // It may be recorded although no answer arrived, or somebody else may have dispatched meanwhile.
    onError: () => refresh(client, ["/dispatches", "/sales"]),
  });
}

export const useCancelDispatch = () =>
  useDocumentAction(
    "/dispatches",
    "cancel",
    dispatchDetailsSchema,
    ["/sales"],
    ({ reason }: { id: string; reason: string }) => ({ reason }),
  );

const returnSchema = z.object({
  ...documentFields,
  ...totals,
  /** The number of the credit note. A draft has none. */
  returnNumber: z.string().nullable(),
  returnDate: z.string(),
  reason: z.string(),
  saleId: z.string(),
  sale: z.object({
    invoiceNumber: z.string().nullable(),
    invoiceDate: z.string(),
    customerName: z.string(),
    customerGstin: z.string().nullable(),
  }),
  customerId: z.string(),
  supplyType,
  appliedAmount: z.string(),
  allocatedAmount: z.string(),
  creditBalance: z.string(),
  financialYear,
});
const returnItemSchema = z.object({
  ...taxes,
  id: z.string(),
  saleItemId: z.string(),
  quantity: z.string(),
  disposition: z.enum(DISPOSITIONS),
  lineTotal: z.string(),
  lineNumber: z.number(),
  productId: z.string(),
  productCode: z.string(),
  productName: z.string(),
  hsnCode: z.string().nullable(),
  unitSymbol: z.string(),
  batchNumber: z.string().nullable(),
  gstRate: z.string(),
});
const returnDetailsSchema = returnSchema.extend({ items: z.array(returnItemSchema) });
export type Return = z.infer<typeof returnSchema>;
export type ReturnItem = z.infer<typeof returnItemSchema>;
export type ReturnDetails = z.infer<typeof returnDetailsSchema>;

export const salesReturns = createDocuments<Return, ReturnDetails, ReturnInput>({
  path: "/sales-returns",
  row: returnSchema,
  details: returnDetailsSchema,
  affects: ["/sales", "/dispatches", ...ISSUED],
});
