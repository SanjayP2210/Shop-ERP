import type { PermissionCode, Requirement } from "@/lib/permissions";
import type { PartyKind, PaymentType, RecordType } from "./api";

interface Kind {
  label: string;
  noun: string;
  view: PermissionCode;
  /** To read the ledger and what one of them has open. */
  ledger: readonly PermissionCode[];
  /** To read the list of who has something open. */
  outstandingList: readonly PermissionCode[];
  /** What the API asks for besides the permission of a change. It hides what suppliers are paid. */
  amounts: readonly PermissionCode[];
}

export const PARTIES: Record<PartyKind, Kind> = {
  customer: {
    label: "Debtor",
    noun: "debtor",
    view: "customers:view",
    ledger: ["customer-ledgers:view"],
    outstandingList: ["reports:view-operational"],
    amounts: [],
  },
  supplier: {
    label: "Creditor",
    noun: "creditor",
    view: "suppliers:view",
    ledger: ["supplier-ledgers:view", "inventory:view-cost"],
    outstandingList: ["reports:view-financial", "inventory:view-cost"],
    amounts: ["inventory:view-cost"],
  },
};

interface Money {
  kind: PartyKind;
  isRefund: boolean;
  title: string;
  noun: string;
  plural: string;
  list: string;
  /** Where one is recorded, and the path of the API with the same name. */
  create: string;
  createNeeds: readonly PermissionCode[];
}

const money = (
  kind: PartyKind,
  isRefund: boolean,
  noun: string,
  plural: string,
  path: string,
  code: PermissionCode,
) => ({
  kind,
  isRefund,
  noun,
  plural,
  title: plural.charAt(0).toUpperCase() + plural.slice(1),
  list: `/${path}`,
  create: `/${path}/new`,
  createNeeds: [
    code,
    ...PARTIES[kind].amounts,
    PARTIES[kind].view,
    // A refund names the credits that it pays out, which are read from what the party has open.
    ...(isRefund ? PARTIES[kind].ledger : []),
  ],
});

export const MONEY: Record<PaymentType, Money> = {
  CUSTOMER_RECEIPT: money(
    "customer",
    false,
    "receipt",
    "debtor receipts",
    "customer-receipts",
    "customer-receipts:create",
  ),
  SUPPLIER_PAYMENT: money(
    "supplier",
    false,
    "payment",
    "creditor payments",
    "supplier-payments",
    "supplier-payments:create",
  ),
  CUSTOMER_REFUND: money("customer", true, "refund", "debtor refunds", "customer-refunds", "refunds:create"),
  SUPPLIER_REFUND: money("supplier", true, "refund", "creditor refunds", "supplier-refunds", "refunds:create"),
};

/** Either permission opens the opening balances. */
export const OPENING_BALANCES = {
  any: ["opening-balances:create", "opening-balances:reverse"],
} as const satisfies Requirement;

export const requirementOf = (codes: readonly PermissionCode[]): Requirement => codes;

export const RECORDS: Record<RecordType, { name: string; path: string; view: Requirement }> = {
  SALE: { name: "Sales bill", path: "/sales-bills", view: ["sales:view"] },
  PURCHASE: { name: "Purchase bill", path: "/purchase-bills", view: ["purchases:view"] },
  SALES_RETURN: { name: "Credit note", path: "/sales-returns", view: ["sales-returns:view"] },
  PURCHASE_RETURN: { name: "Purchase return", path: "/purchase-returns", view: ["purchase-returns:view"] },
  PAYMENT: { name: "Money", path: "/payments", view: ["payments:view"] },
  OPENING_BALANCE: {
    name: "Opening balance",
    path: "/opening-balances",
    view: OPENING_BALANCES,
  },
};

/** What a record is called where it has no number of its own, and what a payment in a list of them is. */
export function recordName(type: RecordType, number: string | null, asTarget = false): string {
  const name = type === "PAYMENT" ? (asTarget ? "Refund" : "Advance") : RECORDS[type].name;
  return number === null ? name : `${name} ${number}`;
}

/** What tells apart parties with the same name. */
export const partyDetail = ({
  phone,
  city,
  gstin,
}: {
  phone: string | null;
  city: string | null;
  gstin: string | null;
}) => [phone, city, gstin].filter(Boolean).join(" · ");
