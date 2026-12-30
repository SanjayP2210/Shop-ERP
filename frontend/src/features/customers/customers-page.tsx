import { PartyListPage } from "@/features/parties";
import { CUSTOMER_TYPES, customers } from "./api";

export function CustomersPage() {
  return (
    <PartyListPage
      noun="customer"
      title="Customer list"
      description="Hospitals, clinics, doctors and everybody else who buys from the business."
      resource={customers}
      codeField="customerCode"
      typeField="customerType"
      typeOptions={CUSTOMER_TYPES}
    />
  );
}
