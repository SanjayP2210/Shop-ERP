import { FormField } from "@/components/shared/form-fields";
import { SimpleSelect } from "@/components/shared/simple-select";
import { formatMoney } from "@/lib/format";
import { type AccountOption, useAccounts } from "./api";

/** One of the active accounts. Users who may see balances also see what is in it now. */
export function AccountField({
  label,
  accounts,
  value,
  onChange,
  none = "There is no active account.",
  error,
  disabled,
}: {
  label: string;
  accounts: readonly AccountOption[];
  value: string;
  onChange: (id: string) => void;
  /** Says that there is nothing to choose from. */
  none?: string;
  error?: string;
  disabled?: boolean;
}) {
  const { data, isFetching, isError } = useAccounts();
  const account = accounts.find(({ id }) => id === value);
  const balance = isFetching || isError ? undefined : data?.find(({ id }) => id === account?.id)?.balance;
  return (
    <FormField
      label={label}
      required
      error={error}
      hint={accounts.length === 0 ? none : balance !== undefined && `Balance now: ${formatMoney(balance)}`}
    >
      {(control) => (
        <SimpleSelect
          {...control}
          label={label}
          placeholder="Choose an account…"
          className="w-full bg-card"
          disabled={disabled || accounts.length === 0}
          value={account?.id ?? ""}
          onChange={onChange}
          options={accounts.map(({ id, name }) => ({ value: id, label: name }))}
        />
      )}
    </FormField>
  );
}
