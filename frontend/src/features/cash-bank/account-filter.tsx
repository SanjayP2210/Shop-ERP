import { FilterDropdown } from "@/components/shared/simple-select";
import { useAccounts } from "./api";

/** Filters a list by a cash or bank account, inactive ones included. */
export function AccountFilter({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}) {
  const accounts = useAccounts();
  return (
    <FilterDropdown
      label="Account"
      all="All accounts"
      value={value}
      onChange={onChange}
      options={(accounts.data ?? []).map(({ id, name, status }) => ({
        value: id,
        label: status === "INACTIVE" ? `${name} (inactive)` : name,
      }))}
    />
  );
}
