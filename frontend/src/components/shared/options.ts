import { isBusinessDate } from "@/lib/validation";

export interface Option {
  value: string;
  label: string;
  /** What tells apart records with similar names, for example a code. */
  detail?: string;
}

export const STATUS_OPTIONS: readonly Option[] = [
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

/** Of documents. The API also knows CANCELLED, but cannot cancel anything yet. */
export const DOCUMENT_STATUS_OPTIONS: readonly Option[] = [
  { value: "DRAFT", label: "Draft" },
  { value: "CONFIRMED", label: "Confirmed" },
];

/** Of what is recorded at once and never edited, such as payments. */
export const POSTING_STATUS_OPTIONS: readonly Option[] = [
  { value: "POSTED", label: "Recorded" },
  { value: "REVERSED", label: "Reversed" },
];

/** What `PostingFilters` offers. `order` is not a name of the API, which calls it `sortOrder`. */
export const POSTING_FILTERS = {
  status: POSTING_STATUS_OPTIONS.map(({ value }) => value),
  order: ["asc"],
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
};
