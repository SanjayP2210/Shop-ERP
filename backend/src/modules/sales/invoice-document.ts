import { type Decimal, exact } from "../../common/decimal.ts";
import type { InvoiceDocumentType } from "../../generated/prisma/enums.ts";

/** What decides the title of an invoice, and which details it needs. */
export interface InvoiceFacts {
  seller: { gstin: string | null; address: string | null; isCompositionTaxpayer: boolean };
  customer: { gstin: string | null; address: string | null };
  taxableAmount: Decimal;
  lines: readonly { gstRate: Decimal; hsnCode: string | null; productName: string }[];
}

/** Rule 46(e): from this taxable value, the address of an unregistered customer is needed too. */
const ADDRESS_NEEDED_FROM = exact("50000");

/**
 * The title under the CGST Rules. Goods with a GST rate of 0 count as exempt supplies.
 *
 * - Without a GSTIN: a plain invoice.
 * - A composition taxpayer, or only exempt goods: a bill of supply (rule 49).
 * - Taxable and exempt goods for an unregistered customer: both in one document (rule 46A).
 * - Otherwise: a tax invoice (rule 46). That includes taxable and exempt goods for a registered customer.
 */
export function documentTypeOf({ seller, customer, lines }: InvoiceFacts): InvoiceDocumentType {
  if (seller.gstin === null) return "INVOICE";
  const exempt = lines.filter(({ gstRate }) => gstRate.isZero()).length;
  if (seller.isCompositionTaxpayer || exempt === lines.length) return "BILL_OF_SUPPLY";
  return exempt > 0 && customer.gstin === null ? "INVOICE_CUM_BILL_OF_SUPPLY" : "TAX_INVOICE";
}

/** What the rules ask for and this sale lacks, in words. Empty for a business without a GSTIN. */
export function missingDetails(facts: InvoiceFacts): string[] {
  const { seller, customer, taxableAmount, lines } = facts;
  const type = documentTypeOf(facts);
  if (type === "INVOICE") return [];
  const needsAddress =
    customer.gstin !== null || (type !== "BILL_OF_SUPPLY" && taxableAmount.greaterThanOrEqualTo(ADDRESS_NEEDED_FROM));
  const withoutHsn = [...new Set(lines.filter(({ hsnCode }) => !hsnCode).map(({ productName }) => productName))];
  return [
    ...(seller.address ? [] : ["the address of the business"]),
    ...(needsAddress && !customer.address ? ["the billing address of the customer"] : []),
    ...withoutHsn.map((name) => `the HSN code of ${name}`),
  ];
}

/** Why this business may not collect the GST of a sale from its customer. Undefined if it may, or if there is none. */
export function gstRefusal(
  seller: Pick<InvoiceFacts["seller"], "gstin" | "isCompositionTaxpayer">,
  totalTax: Decimal,
): { code: string; message: string } | undefined {
  if (totalTax.isZero()) return undefined;
  if (seller.gstin === null) {
    const message =
      "A business without a GSTIN may not charge GST. Enter the GSTIN in the business profile, or set the GST rate of these products to 0";
    return { code: "GST_WITHOUT_GSTIN", message };
  }
  if (seller.isCompositionTaxpayer) {
    const message =
      "A business under the composition scheme may not charge GST. Set the GST rate of these products to 0, or change the GST scheme in the business profile";
    return { code: "COMPOSITION_WITH_GST", message };
  }
  return undefined;
}
