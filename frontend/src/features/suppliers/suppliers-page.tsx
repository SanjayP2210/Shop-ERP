import { PartyListPage } from "@/features/parties";
import { suppliers } from "./api";

export function SuppliersPage() {
  return (
    <PartyListPage
      noun="supplier"
      title="Creditors"
      description="Companies and people that the business buys from."
      resource={suppliers}
    />
  );
}
