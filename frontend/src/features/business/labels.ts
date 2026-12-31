import type { METHOD_KINDS } from "./api";

export const METHOD_KIND_LABELS: Record<(typeof METHOD_KINDS)[number], string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

/** How the business is registered for GST. */
export const gstScheme = (isCompositionTaxpayer: boolean) => (isCompositionTaxpayer ? "Composition scheme" : "Regular");

export const priceBasis = (includesTax: boolean) => (includesTax ? "Prices include GST" : "GST is added to the prices");

/** The date and time in a time zone now. */
export const timeIn = (timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date());
