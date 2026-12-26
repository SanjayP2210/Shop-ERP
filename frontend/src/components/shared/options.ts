export interface Option {
  value: string;
  label: string;
}

export const STATUS_OPTIONS: readonly Option[] = [
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];
