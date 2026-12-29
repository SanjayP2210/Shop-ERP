import type { BillContent } from "@/lib/bill-pdf";
import { addDecimals, formatDate } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import type { InvoiceBank, SaleDetails } from "./api";

/** The payment part of an invoice, or undefined if the business had entered nothing. */
function paymentOf(bank: InvoiceBank): BillContent["payment"] {
  if (!bank) return undefined;
  const details = [
    { label: "Bank name", value: bank.bankName },
    { label: "Account holder", value: bank.accountHolder },
    { label: "Account number", value: bank.accountNumber },
    { label: "IFSC code", value: bank.ifsc },
    { label: "Branch name", value: bank.branch },
  ].flatMap(({ label, value }) => (value ? [{ label, value }] : []));
  return details.length > 0 || bank.qrImage ? { details, qrImage: bank.qrImage } : undefined;
}

/**
 * A confirmed sale as the customer receives it, on paper and as a PDF. Everything comes from what was saved with the
 * sale at its confirmation, and no amount is calculated again.
 *
 * @param businessName For sales from before the name was saved with them.
 */
export function invoiceOf(sale: SaleDetails, bank: InvoiceBank, businessName: string): BillContent {
  const seller = sale.sellerName ?? businessName;
  return {
    title: "Invoice",
    number: sale.invoiceNumber ?? "",
    issuer: {
      role: "Sold by",
      name: seller,
      details: [
        sale.sellerAddress,
        sale.sellerPhone && `Mobile: ${sale.sellerPhone}`,
        sale.sellerEmail && `Email: ${sale.sellerEmail}`,
        sale.sellerGstin && `GSTIN: ${sale.sellerGstin}`,
        sale.sellerPan && `PAN: ${sale.sellerPan}`,
        sale.sellerDrugLicenceNumbers && `D.L. No.: ${sale.sellerDrugLicenceNumbers.replaceAll(",", ", ")}`,
      ],
    },
    recipient: {
      role: "Bill to",
      name: sale.customerName,
      details: [
        sale.billingAddress,
        sale.customerPhone && `Mobile: ${sale.customerPhone}`,
        sale.customerGstin && `GSTIN: ${sale.customerGstin}`,
        sale.shippingAddress && `Deliver to: ${sale.shippingAddress}`,
      ],
    },
    facts: [
      { label: "Invoice number", value: sale.invoiceNumber },
      { label: "Invoice date", value: formatDate(sale.invoiceDate) },
      { label: "Place of supply", value: sale.placeOfSupply && stateLabel(sale.placeOfSupply) },
    ],
    priceNote: sale.pricesIncludeTax ? "Prices include GST." : "Prices are without GST.",
    lines: sale.items.map((item) => ({
      ...item,
      name: item.productName,
      unit: item.unitSymbol,
      discount: addDecimals([item.lineDiscountAmount, item.invoiceDiscountShare]),
      taxAmount: addDecimals([item.cgstAmount, item.sgstAmount, item.igstAmount]),
      total: item.lineTotal,
    })),
    amounts: { amounts: sale, splitsDiscount: true },
    payment: paymentOf(bank),
    signatory: seller,
  };
}
