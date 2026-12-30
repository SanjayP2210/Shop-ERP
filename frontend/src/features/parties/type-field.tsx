import { FormField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import { TRADE_TYPES } from "./schemas";

/** Not a value of the API. The select itself has no empty value. */
const NONE = "NONE";

/** What a debtor or creditor trades as, which may stay open. */
export function TradeTypeField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  /** Empty if it is not chosen. */
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <FormField label={label} error={error}>
      {(control) => (
        <SimpleSelect
          {...control}
          label={label}
          value={value || NONE}
          onChange={(next) => onChange(next === NONE ? "" : next)}
          options={[{ value: NONE, label: "Not chosen" }, ...TRADE_TYPES]}
          className="w-full bg-card"
        />
      )}
    </FormField>
  );
}
