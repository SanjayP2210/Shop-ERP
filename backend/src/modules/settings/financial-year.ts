import type { BusinessDate } from "../../common/business-date.ts";

export interface FinancialYear {
  id: string;
  startDate: BusinessDate;
  endDate: BusinessDate;
}

/** The year from April to March that a date belongs to (OQ-09), named like `2026-27`. */
export function financialYearOf(date: BusinessDate): Omit<FinancialYear, "id"> & { name: string } {
  const start = Number(date.slice(0, 4)) - (date.slice(5) < "04-01" ? 1 : 0);
  return {
    name: `${start}-${String(start + 1).slice(2)}`,
    startDate: `${start}-04-01`,
    endDate: `${start + 1}-03-31`,
  };
}

/** Short enough for a document number: `26-27`, or `26` for a year within one calendar year. */
export const yearsOf = ({ startDate, endDate }: Pick<FinancialYear, "startDate" | "endDate">): string =>
  [...new Set([startDate, endDate].map((date) => date.slice(2, 4)))].join("-");
