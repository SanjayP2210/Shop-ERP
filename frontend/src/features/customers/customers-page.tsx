import { PartyListPage } from "@/features/parties";
import { customers } from "./api";

export function CustomersPage() {
  return (
    <PartyListPage
      noun="customer"
      title="Debtor list"
      description="Hospitals, clinics, doctors and everybody else who buys from the business."
      resource={customers}
    />
  );
}
