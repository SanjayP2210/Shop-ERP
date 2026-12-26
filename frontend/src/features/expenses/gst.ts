import type { Decimal } from "decimal.js";
import { isPositive, parse, sum } from "@/lib/amounts";

/** Which GST is on a bill. It never has both. */
export type Gst = "NONE" | "CENTRAL" | "INTEGRATED";

export const GST_OPTIONS: readonly { value: Gst; label: string }[] = [
  { value: "NONE", label: "No GST" },
  { value: "CENTRAL", label: "CGST and SGST" },
  { value: "INTEGRATED", label: "IGST" },
];

/** The amounts of a bill as they are typed. The names are those of the API. */
export interface GstAmounts {
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  roundOff: string;
}

export const NO_AMOUNTS: GstAmounts = {
  taxableAmount: "",
  cgstAmount: "",
  sgstAmount: "",
  igstAmount: "",
  roundOff: "",
};

/** The taxes that each kind of bill has. */
export const TAXES: Record<Gst, readonly { name: "cgstAmount" | "sgstAmount" | "igstAmount"; label: string }[]> = {
  NONE: [],
  CENTRAL: [
    { name: "cgstAmount", label: "CGST" },
    { name: "sgstAmount", label: "SGST" },
  ],
  INTEGRATED: [{ name: "igstAmount", label: "IGST" }],
};

/**
 * What the amounts on a bill add up to, or undefined while one is missing or no number. The API compares the same sum
 * with the amount paid. Neither of them corrects anything.
 */
export function billTotal(gst: Gst | "", amounts: GstAmounts): Decimal | undefined {
  if (gst === "" || gst === "NONE") return undefined;
  const parts = [
    parse(amounts.taxableAmount),
    ...TAXES[gst].map(({ name }) => parse(amounts[name])),
    parse(amounts.roundOff, { empty: true, signed: true }),
  ];
  return parts.every((part) => part !== undefined) ? sum(parts) : undefined;
}

type Checked = Record<keyof GstAmounts | "billNumber" | "billDate" | "payeeGstin", string | null> & {
  gst: Gst | "";
  amount: string;
};

/** What the API refuses about a bill (backend/src/modules/expenses/expense-rules.ts), next to the field it is about. */
export function billProblems(bill: Checked): { field: keyof Checked; message: string }[] {
  const { gst, amount, billNumber, billDate, payeeGstin } = bill;
  // Other fields may still be wrong, so nothing here relies on them.
  const text = (field: keyof GstAmounts) => bill[field] ?? "";
  const isMissing = (field: keyof GstAmounts) => !parse(text(field))?.greaterThan(0);

  const problems: { field: keyof Checked; message: string; isWrong: boolean }[] = [
    { field: "gst", message: "Choose which GST is on the bill", isWrong: gst === "" },
  ];
  if (gst === "" || gst === "NONE") {
    problems.push({
      field: "billDate",
      message: "Enter the date on the bill",
      isWrong: billNumber !== null && billDate === null,
    });
  } else {
    const cgst = parse(text("cgstAmount"));
    const sgst = parse(text("sgstAmount"));
    const paid = parse(amount ?? "");
    const total = billTotal(gst, {
      taxableAmount: text("taxableAmount"),
      cgstAmount: text("cgstAmount"),
      sgstAmount: text("sgstAmount"),
      igstAmount: text("igstAmount"),
      roundOff: text("roundOff"),
    });
    problems.push(
      { field: "payeeGstin", message: "A bill with GST needs the GSTIN of the payee", isWrong: payeeGstin === null },
      { field: "billNumber", message: "A bill with GST needs its number", isWrong: billNumber === null },
      { field: "billDate", message: "A bill with GST needs its date", isWrong: billDate === null },
      { field: "taxableAmount", message: "Enter the taxable amount", isWrong: isMissing("taxableAmount") },
      ...TAXES[gst].map(({ name, label }) => ({
        field: name,
        message: `Enter the ${label}`,
        isWrong: isMissing(name),
      })),
      {
        field: "sgstAmount",
        message: "CGST and SGST must be equal",
        isWrong: gst === "CENTRAL" && cgst !== undefined && sgst !== undefined && !cgst.equals(sgst),
      },
      {
        field: "amount",
        message: `The bill adds up to ${total?.toFixed(2)}, and not to this amount`,
        isWrong: total !== undefined && paid !== undefined && !total.equals(paid),
      },
    );
  }
  return problems.filter(({ isWrong }) => isWrong).map(({ field, message }) => ({ field, message }));
}

/** The amounts as the API wants them: 0 for a tax that is not on the bill, and none at all without GST. */
export function gstRequest(
  gst: Gst | "",
  { taxableAmount, cgstAmount, sgstAmount, igstAmount, roundOff }: Pick<Checked, keyof GstAmounts>,
) {
  if (gst === "" || gst === "NONE") {
    return { taxableAmount: null, cgstAmount: null, sgstAmount: null, igstAmount: null, roundOff: null };
  }
  const taxes =
    gst === "CENTRAL" ? { cgstAmount, sgstAmount, igstAmount: "0" } : { cgstAmount: "0", sgstAmount: "0", igstAmount };
  return { taxableAmount, ...taxes, roundOff };
}

/** Which GST a recorded expense has. */
export function gstOf({ taxableAmount, igstAmount }: { taxableAmount: string | null; igstAmount: string | null }): Gst {
  if (taxableAmount === null) return "NONE";
  return igstAmount !== null && isPositive(igstAmount) ? "INTEGRATED" : "CENTRAL";
}
