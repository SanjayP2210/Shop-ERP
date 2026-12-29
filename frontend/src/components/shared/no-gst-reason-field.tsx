import type { ReactNode } from "react";
import { FormField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import { NO_GST_REASONS } from "@/lib/gst-treatment";

/** Not a value of the API. The select itself has no empty value. */
const NONE = "NONE";

/** Asked for goods with a GST rate of 0. The title of the invoice depends on it. */
export function NoGstReasonField({
  value,
  onChange,
  error,
  hint,
  disabled,
}: {
  /** Empty if it is not chosen. */
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const label = "Reason for no GST";
  return (
    <FormField label={label} error={error} hint={hint}>
      {(control) => (
        <SimpleSelect
          {...control}
          label={label}
          disabled={disabled}
          value={value || NONE}
          onChange={(next) => onChange(next === NONE ? "" : next)}
          options={[{ value: NONE, label: "Not known yet" }, ...NO_GST_REASONS]}
          className="w-full bg-card"
        />
      )}
    </FormField>
  );
}
