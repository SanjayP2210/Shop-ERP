import { PartyListPage } from "@/features/parties";
import { SUPPLIER_TYPES, suppliers } from "./api";

export function SuppliersPage() {
  return (
    <PartyListPage
      noun="supplier"
      title="Supplier list"
      description="Companies and people that the business buys from."
      resource={suppliers}
      codeField="supplierCode"
      typeField="supplierType"
      typeOptions={SUPPLIER_TYPES}
    />
  );
}
