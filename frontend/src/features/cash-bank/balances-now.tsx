import { Row } from "@/components/shared/amounts";
import { NO_VALUE, formatMoney } from "@/lib/format";
import { VIEW_ACCOUNTS, useAllowed } from "@/lib/permissions";
import { useAccounts } from "./api";

/** What is in accounts after something was recorded. The API is asked again, and nothing is worked out here. */
export function BalancesNow({ accounts }: { accounts: readonly { id: string; name: string }[] }) {
  const mayView = useAllowed(VIEW_ACCOUNTS);
  const { data, isFetching, isError } = useAccounts();
  if (!mayView) return null;
  const balanceOf = (id: string) => {
    if (isFetching) return "Loading…";
    const balance = data?.find((account) => account.id === id)?.balance;
    // Not the balance from before, if the new one could not be loaded.
    return isError || balance === undefined ? NO_VALUE : formatMoney(balance);
  };
  return (
    <dl aria-label="Balances now" className="mt-4 space-y-1.5 text-sm">
      {accounts.map(({ id, name }) => (
        <Row key={id} label={`Balance of ${name} now`} value={balanceOf(id)} />
      ))}
    </dl>
  );
}
