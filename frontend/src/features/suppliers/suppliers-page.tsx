import { PartyListPage } from "@/features/parties";
import { suppliers } from "./api";

export function SuppliersPage() {
  return (
    <PartyListPage
      noun="supplier"
      title="Creditor list"
      description="Companies and people that the business buys from."
      resource={suppliers}
    />
  );
}
