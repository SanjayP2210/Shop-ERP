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
