import * as z from "zod";

/** Why goods have no GST. A rate of 0 alone does not say it, so it is asked for and never guessed. */
export const NO_GST_REASONS = [
  { value: "NIL_RATED", label: "Nil-rated" },
  { value: "EXEMPT", label: "Exempt" },
  { value: "NON_GST", label: "Outside GST" },
] as const;

/** Null if the rate is 0 and nobody has said why. */
export const gstTreatment = z.enum(["TAXABLE", ...NO_GST_REASONS.map(({ value }) => value)]).nullable();
export type GstTreatment = z.infer<typeof gstTreatment>;

/** Whether a rate that is typed is 0. An empty one is not known yet. */
export const isZeroRate = (rate: string) => /^\s*0+(?:\.0*)?\s*$/.test(rate);

/** As a field of a form has it, where goods with GST and unknown ones are empty. */
export const reasonOf = (treatment: GstTreatment | undefined): string =>
  treatment && treatment !== "TAXABLE" ? treatment : "";

export const reasonLabel = (reason: string | null | undefined): string | undefined =>
  NO_GST_REASONS.find(({ value }) => value === reason)?.label;
