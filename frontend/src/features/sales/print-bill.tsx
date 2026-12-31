import type { PrintedBillProps } from "@/components/shared/printed-bill";
import { addDecimals, formatDate } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import type { SaleDetails, SupplyType } from "./api";
import { type Preview, priceOf } from "./calculation";
import type { SaleForm } from "./schemas";

type Party = { name: string; details: readonly (string | null | undefined | false)[] };

export const priceNote = (pricesIncludeTax: boolean) =>
  pricesIncludeTax ? "Prices include GST." : "Prices are without GST.";

/** A saved sale on paper, with the details that it was saved with. */
export const printedSale = (sale: SaleDetails): PrintedBillProps => ({
  title: "Sales bill",
  notice:
    sale.status === "DRAFT"
      ? "Draft. Not an invoice: it is not confirmed and has no number yet."
      : sale.status === "CANCELLED"
        ? "Cancelled. Nothing is owed for this bill."
        : undefined,
  issuer: {
    role: "Sold by",
    name: sale.sellerName ?? "",
    details: [sale.sellerAddress, sale.sellerGstin && `GSTIN ${sale.sellerGstin}`],
  },
  recipient: {
    role: "Bill to",
    name: sale.customerName,
    details: [
      sale.billingAddress,
      sale.customerPhone,
      sale.customerGstin && `GSTIN ${sale.customerGstin}`,
      sale.shippingAddress && `Deliver to: ${sale.shippingAddress}`,
    ],
  },
  facts: [
    { label: "Bill number", value: sale.invoiceNumber },
    { label: "Bill date", value: formatDate(sale.invoiceDate) },
    { label: "Place of supply", value: sale.placeOfSupply && stateLabel(sale.placeOfSupply) },
  ],
  priceNote: priceNote(sale.pricesIncludeTax),
  lines: sale.items.map((item) => ({
    name: item.productName,
    hsnCode: item.hsnCode,
    batchNumber: item.batchNumber,
    expiryDate: item.expiryDate,
    quantity: item.quantity,
    unit: item.unitSymbol,
    unitPrice: item.unitPrice,
    gstRate: item.gstRate,
    taxableAmount: item.taxableAmount,
    taxAmount: addDecimals([item.cgstAmount, item.sgstAmount, item.igstAmount]),
    total: item.lineTotal,
  })),
  amounts: { amounts: sale, splitsDiscount: true },
  notes: sale.notes,
});

/** What is in a form now on paper. It is no invoice, and says so. */
export const printedSaleForm = ({
  form,
  preview,
  pricesIncludeTax,
  supplyType,
  business,
  customer,
  placeOfSupply,
}: {
  form: SaleForm;
  /** With all amounts. */
  preview: Preview;
  pricesIncludeTax: boolean;
  supplyType: SupplyType | undefined;
  business: Party;
  customer: Party;
  placeOfSupply: string | undefined;
}): PrintedBillProps => ({
  title: "Sales bill",
  notice: "Not an invoice: this form is not confirmed and has no number yet.",
  issuer: { role: "Sold by", ...business },
  recipient: { role: "Bill to", ...customer },
  facts: [
    { label: "Bill date", value: formatDate(form.invoiceDate) },
    { label: "Place of supply", value: placeOfSupply && stateLabel(placeOfSupply) },
  ],
  priceNote: priceNote(pricesIncludeTax),
  lines: form.items.map((item, index) => ({
    name: item.product.name,
    hsnCode: item.product.hsnCode,
    batchNumber: item.product.batchNumber,
    expiryDate: item.product.expiryDate,
    quantity: item.quantity,
    unit: item.product.unit,
    unitPrice: priceOf(item),
    gstRate: item.gstRate,
    ...preview.lines?.[index],
  })),
  amounts: { amounts: preview, splitsDiscount: true, isTaxDivided: supplyType !== undefined },
  notes: form.notes || null,
});
