import type { PrintedBillProps } from "@/components/shared/printed-bill";
import { formatDate } from "@/lib/format";
import { type BillDetails, taxOf } from "./api";

type Business = { name: string; details: readonly (string | null | undefined | false)[] };

/** A saved bill on paper. */
export const printedBill = (bill: BillDetails, business: Business): PrintedBillProps => ({
  title: "Purchase bill",
  notice:
    bill.status === "DRAFT"
      ? "Draft. Not confirmed, and not in stock or accounts yet."
      : bill.status === "CANCELLED"
        ? "Cancelled."
        : undefined,
  issuer: {
    role: "Creditor",
    name: bill.supplierName,
    details: [bill.supplierAddress, bill.supplierGstin && `GSTIN ${bill.supplierGstin}`],
  },
  recipient: { role: "Purchased by", ...business },
  facts: [
    { label: "Bill number", value: bill.purchaseNumber },
    { label: "Creditor invoice number", value: bill.supplierInvoiceNumber },
    { label: "Bill date", value: formatDate(bill.invoiceDate) },
    { label: "Modified bill date", value: bill.modifiedBillDate && formatDate(bill.modifiedBillDate) },
    { label: "Purchase date", value: formatDate(bill.purchaseDate) },
  ],
  priceNote: "Prices are without GST.",
  lines: bill.items.map((item) => ({
    name: item.productName,
    hsnCode: item.hsnCode,
    batchNumber: item.batchNumber,
    expiryDate: item.expiryDate,
    quantity: item.quantity,
    unit: item.unitSymbol,
    unitPrice: item.unitPrice,
    gstRate: item.gstRate,
    taxableAmount: item.taxableAmount,
    taxAmount: taxOf(item),
    total: item.lineTotal,
  })),
  amounts: bill.grandTotal === undefined ? undefined : { amounts: bill },
  notes: bill.notes,
});
