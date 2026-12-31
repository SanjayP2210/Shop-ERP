import { amountInWords } from "@/lib/amount-in-words";
import { type BillContent, isAmount } from "@/lib/bill-pdf";
import { SUBTOTAL_WITH_GST } from "@/lib/amount-rows";
import { addDecimals, formatDate } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import type { InvoiceBank, SaleDetails } from "./api";

const TITLES: Record<NonNullable<SaleDetails["documentType"]>, string> = {
  TAX_INVOICE: "Tax invoice",
  BILL_OF_SUPPLY: "Bill of supply",
  INVOICE_CUM_BILL_OF_SUPPLY: "Invoice-cum-bill of supply",
  INVOICE: "Invoice",
};

export const invoiceTitle = ({ documentType }: Pick<SaleDetails, "documentType">) => TITLES[documentType ?? "INVOICE"];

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
  const isTaxInvoice = sale.documentType === "TAX_INVOICE" || sale.documentType === "INVOICE_CUM_BILL_OF_SUPPLY";
  // A plain invoice has GST only on sales from before a GSTIN was needed for it.
  const hasTax = isTaxInvoice || (sale.documentType !== "BILL_OF_SUPPLY" && isAmount(sale.totalTax));
  return {
    title: invoiceTitle(sale),
    number: sale.invoiceNumber ?? "",
    // Word for word from rule 5(1)(f) of the CGST Rules, which asks for it at the top.
    statement: sale.sellerIsCompositionTaxpayer
      ? "Composition taxable person, not eligible to collect tax on supplies"
      : undefined,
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
      // A tax invoice has to say it (rule 46(p)). ShopLedgix always charges the GST to the customer itself.
      { label: "Reverse charge", value: isTaxInvoice && "No" },
    ],
    priceNote: !hasTax ? undefined : sale.pricesIncludeTax ? "Prices include GST." : "Prices are without GST.",
    lines: sale.items.map((item) => ({
      ...item,
      name: item.productName,
      unit: item.unitSymbol,
      discount: addDecimals([item.lineDiscountAmount, item.invoiceDiscountShare]),
      taxAmount: addDecimals([item.cgstAmount, item.sgstAmount, item.igstAmount]),
      total: item.lineTotal,
    })),
    amounts: {
      amounts: sale,
      splitsDiscount: true,
      isTaxShown: hasTax,
      subtotalLabel: hasTax && sale.pricesIncludeTax ? SUBTOTAL_WITH_GST : undefined,
    },
    totalInWords: amountInWords(sale.grandTotal),
    payment: paymentOf(bank),
    signatory: seller,
  };
}
