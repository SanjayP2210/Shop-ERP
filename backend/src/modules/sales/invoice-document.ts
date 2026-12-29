import { type Decimal, exact } from "../../common/decimal.ts";
import type { GstTreatment, InvoiceDocumentType } from "../../generated/prisma/enums.ts";

/** What decides the title of an invoice, and which details it needs. */
export interface InvoiceFacts {
  seller: { gstin: string | null; address: string | null; isCompositionTaxpayer: boolean };
  customer: { gstin: string | null; address: string | null };
  taxableAmount: Decimal;
  /** `gstTreatment` is null if the rate is 0 and nobody has said why. */
  lines: readonly {
    gstRate: Decimal;
    gstTreatment: GstTreatment | null;
    hsnCode: string | null;
    productName: string;
  }[];
}

/**
 * Nil-rated, exempt and non-GST goods are all "exempt supplies" in section 2(47) of the CGST Act, so all of them get a
 * bill of supply. What they are is known from the treatment, and not guessed from the rate.
 */
const isExempt = ({ gstTreatment }: Pick<InvoiceFacts["lines"][number], "gstTreatment">): boolean =>
  gstTreatment === "NIL_RATED" || gstTreatment === "EXEMPT" || gstTreatment === "NON_GST";

/** Rule 46(e): from this taxable value, the address of an unregistered customer is needed too. */
const ADDRESS_NEEDED_FROM = exact("50000");

/**
 * The title under the CGST Act and Rules, once {@link classificationRefusal} has no objection.
 *
 * - Without a GSTIN: a plain invoice.
 * - A composition taxpayer, or only exempt goods: a bill of supply (rule 49).
 * - Taxable and exempt goods for an unregistered customer: both in one document (rule 46A).
 * - Otherwise: a tax invoice (rule 46). That includes taxable and exempt goods for a registered customer.
 */
export function documentTypeOf({ seller, customer, lines }: InvoiceFacts): InvoiceDocumentType {
  if (seller.gstin === null) return "INVOICE";
  const exempt = lines.filter(isExempt).length;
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
    ...(needsAddress && !customer.address ? ["the billing address of the debtor"] : []),
    ...withoutHsn.map((name) => `the HSN code of ${name}`),
  ];
}

/**
 * Why the title cannot be decided: goods without GST for which nobody has said whether they are nil-rated, exempt or
 * outside GST. Undefined if nothing is missing, or if the title does not depend on it.
 */
export function classificationRefusal({
  seller,
  lines,
}: Pick<InvoiceFacts, "seller" | "lines">): { code: string; message: string } | undefined {
  if (seller.gstin === null || seller.isCompositionTaxpayer) return undefined;
  const open = lines.filter((line) => line.gstRate.isZero() && !isExempt(line)).map(({ productName }) => productName);
  if (open.length === 0) return undefined;
  const message =
    `Say why ${[...new Set(open)].join(", ")} has no GST: nil-rated, exempt or outside GST. ` +
    "Choose it on the line of the bill, or in the product";
  return { code: "GST_TREATMENT_REQUIRED", message };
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
