import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Option } from "./options";

export function SimpleSelect({
  label,
  value,
  onChange,
  options,
  size = "default",
  className,
  placeholder,
  ...trigger
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  size?: "sm" | "default";
  className?: string;
  /** Shown while the value is empty. */
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} size={size} className={className} {...trigger}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Not a value of any filter. The select itself has no empty value. */
const ALL = "__all__";

export function FilterDropdown({
  label,
  all,
  value,
  onChange,
  options,
}: {
  label: string;
  /** What the filter shows when it is off, for example "All statuses". */
  all: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  options: readonly Option[];
}) {
  return (
    <SimpleSelect
      label={label}
      value={value ?? ALL}
      onChange={(next) => onChange(next === ALL ? undefined : next)}
      options={[{ value: ALL, label: all }, ...options]}
      className="bg-card"
    />
  );
}
