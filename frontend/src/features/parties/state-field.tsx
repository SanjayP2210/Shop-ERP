import { Combobox } from "@/components/shared/combobox";
import { FormField } from "@/components/shared/form-fields";
import { STATE_OPTIONS, stateLabel } from "@/lib/gst-states";

export function StateField({
  value,
  onChange,
  error,
  hint,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
}) {
  return (
    <FormField label="State" required error={error} hint={hint}>
      {(control) => (
        <Combobox
          {...control}
          label="State"
          placeholder="Choose a state"
          value={value}
          selectedLabel={value ? stateLabel(value) : undefined}
          onChange={onChange}
          options={STATE_OPTIONS}
        />
      )}
    </FormField>
  );
}
