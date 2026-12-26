import { HandCoins, IndianRupee, PiggyBank } from "lucide-react";
import { StatCard } from "@/components/shared/stat-card";
import { formatMoney } from "@/lib/format";
import { type PartyKind, usePartyBalance } from "./api";

/** What one customer or supplier owes or is owed now, as the API calculates it. */
export function PartyBalances({ kind, partyId }: { kind: PartyKind; partyId: string }) {
  const balances = usePartyBalance(kind, partyId);
  const isCustomer = kind === "customer";
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      <StatCard
        label="Balance"
        icon={IndianRupee}
        query={balances}
        show={({ balance }) => ({
          value: formatMoney(balance),
          note: balance.startsWith("-")
            ? isCustomer
              ? "The business holds an advance"
              : "The supplier holds an advance"
            : isCustomer
              ? "What the customer owes now"
              : "What is owed to the supplier now",
        })}
      />
      <StatCard
        label="Unpaid documents"
        icon={HandCoins}
        query={balances}
        show={({ dueAmount }) => ({ value: formatMoney(dueAmount) })}
      />
      <StatCard
        label="Unused advances and credits"
        icon={PiggyBank}
        query={balances}
        show={({ creditAmount }) => ({ value: formatMoney(creditAmount) })}
      />
    </div>
  );
}
