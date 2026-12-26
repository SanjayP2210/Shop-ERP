import { FormField } from "@/components/shared/form-fields";
import type { Option } from "@/components/shared/options";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** The type of a supplier or customer. */
export function TypeField({
  value,
  onChange,
  options,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  error?: string;
}) {
  return (
    <FormField label="Type" required error={error}>
      {(control) => (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger {...control} aria-required className="w-full bg-card">
            <SelectValue placeholder="Choose a type" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FormField>
  );
}
