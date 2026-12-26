import { ok, page } from "./api";
import { customer, supplier } from "./records";

export const METHODS = [
  { id: "cash", name: "Cash", kind: "CASH", status: "ACTIVE" },
  { id: "upi", name: "UPI", kind: "UPI", status: "ACTIVE" },
  { id: "cheque", name: "Cheque", kind: "CHEQUE", status: "ACTIVE" },
  { id: "old", name: "Old wallet", kind: "OTHER", status: "INACTIVE" },
];
export const ACCOUNTS = [
  { id: "till", name: "Shop cash", kind: "CASH", defaultForMethodIds: ["cash"] },
  { id: "bank", name: "Current account", kind: "BANK", defaultForMethodIds: ["upi", "cheque"] },
];

export const customerParty = { kind: "customer", id: "customer-1", code: "CUS-0001", name: "Example Hospital" };
export const supplierParty = { kind: "supplier", id: "supplier-1", code: "SUP-0001", name: "Sample Distributors" };

export const invoice = (values: object = {}) => ({
  type: "SALE",
  id: "sale-1",
  number: "INV/26-27/00001",
  date: "2026-12-01",
  totalAmount: "2890",
  outstandingAmount: "2890",
  ageDays: 25,
  ...values,
});
export const credit = (values: object = {}) => ({
  type: "PAYMENT",
  id: "receipt-9",
  number: "RCT/26-27/00009",
  date: "2026-12-02",
  totalAmount: "500",
  availableAmount: "500",
  ...values,
});

export const payment = (values: object = {}) => ({
  id: "receipt-1",
  paymentNumber: "RCT/26-27/00001",
  paymentType: "CUSTOMER_RECEIPT",
  paymentDate: "2026-12-20",
  party: customerParty,
  amount: "1000",
  allocatedAmount: "700",
  unallocatedAmount: "300",
  paymentMethod: { id: "upi", name: "UPI", kind: "UPI" },
  financialAccount: { id: "bank", name: "Current account", kind: "BANK" },
  referenceNumber: "UTR1",
  chequeDate: null,
  notes: null,
  status: "POSTED",
  reversedAt: null,
  reversedById: null,
  reversalReason: null,
  createdAt: "2026-12-20T10:00:00.000Z",
  createdById: "user-1",
  allocations: [],
  ...values,
});

export const allocation = (values: object = {}) => ({
  id: "allocation-1",
  source: { type: "PAYMENT", id: "receipt-1", number: "RCT/26-27/00001", date: "2026-12-20" },
  target: { type: "SALE", id: "sale-1", number: "INV/26-27/00001", date: "2026-12-01" },
  amount: "700",
  allocationDate: "2026-12-20",
  releasedAt: null,
  releaseReason: null,
  ...values,
});

export const outstanding = (values: { documents?: object[]; credits?: object[] } = {}) =>
  ok(
    { balance: "2390", dueAmount: "2890", creditAmount: "500", documents: [invoice()], credits: [], ...values },
    { meta: { page: 1, pageSize: 25, total: (values.documents ?? [invoice()]).length } },
  );

/** What the screens of money read besides their own records. */
export const moneyRoutes = {
  "GET /payment-methods": () => ok(METHODS),
  "GET /financial-accounts/options": () => ok(ACCOUNTS),
  "GET /business/settings": () => ok({ timezone: "Asia/Kolkata" }),
  "GET /business/members": () => page([]),
  "GET /customers": () => page([customer]),
  "GET /customers/:id": () => ok(customer),
  "GET /suppliers": () => page([supplier]),
  "GET /suppliers/:id": () => ok(supplier),
  "GET /outstanding/customers/:id": () => outstanding(),
};
