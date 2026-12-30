import { REPORTS, type Requirement, VIEW_ACCOUNTS } from "@/lib/permissions";

export interface ReportLink {
  label: string;
  to: string;
  /** What the page answers. */
  about: string;
  require: Requirement;
}

export interface ReportArea {
  label: string;
  links: readonly ReportLink[];
}

/** The reports that add up records, with a page of their own here. */
export const REPORT_PAGES = {
  sales: {
    label: "Sales report",
    to: "/sales-report",
    about: "Bills, credit notes and net sales by day, month or customer.",
    require: REPORTS.sales,
  },
  purchases: {
    label: "Purchase report",
    to: "/purchase-report",
    about: "Bills, returns and net purchases by day, month or supplier.",
    require: REPORTS.purchases,
  },
  gst: {
    label: "GST summary",
    to: "/gst-summary",
    about: "Taxable amount, CGST, SGST and IGST of sales, purchases and expenses.",
    require: REPORTS.gst,
  },
  payments: {
    label: "Payment report",
    to: "/payment-report",
    about: "Receipts, supplier payments and refunds by payment method, account, day or month.",
    require: REPORTS.payments,
  },
  expenses: {
    label: "Expense report",
    to: "/expense-report",
    about: "What was spent, by category, payment method, day or month.",
    require: REPORTS.expenses,
  },
  stockValue: {
    label: "Stock value report",
    to: "/stock-value-report",
    about: "What the stock is worth now, by category.",
    require: REPORTS.stockValue,
  },
} as const satisfies Record<keyof typeof REPORTS, ReportLink>;

const CUSTOMER_BALANCES = { any: ["customer-ledgers:view", "reports:view-operational"] } as const;
const SUPPLIER_BALANCES = ["supplier-ledgers:view", "inventory:view-cost"] as const;

/** Every page that answers a question about the business. Those of the modules have their own totals and filters. */
export const REPORT_AREAS: readonly ReportArea[] = [
  {
    label: "Sales",
    links: [
      REPORT_PAGES.sales,
      {
        label: "Sales bills",
        to: "/sales-bills",
        about: "Every bill, with what is paid and dispatched.",
        require: ["sales:view"],
      },
      {
        label: "Sales returns",
        to: "/sales-returns",
        about: "Every return, which is also the credit note.",
        require: ["sales-returns:view"],
      },
      { label: "Dispatches", to: "/dispatches", about: "What was sent, and when.", require: ["dispatches:view"] },
    ],
  },
  {
    label: "Purchases",
    links: [
      REPORT_PAGES.purchases,
      {
        label: "Purchase bills",
        to: "/purchase-bills",
        about: "Every bill of a supplier, with what is paid.",
        require: ["purchases:view"],
      },
      {
        label: "Purchase returns",
        to: "/purchase-returns",
        about: "What went back to suppliers.",
        require: ["purchase-returns:view"],
      },
    ],
  },
  { label: "Tax", links: [REPORT_PAGES.gst] },
  {
    label: "Money",
    links: [
      REPORT_PAGES.payments,
      REPORT_PAGES.expenses,
      {
        label: "Account statements",
        to: "/account-statements",
        about: "Everything that moved money in a cash or bank account, with its balances.",
        require: VIEW_ACCOUNTS,
      },
      {
        label: "Account transfers",
        to: "/account-transfers",
        about: "Money moved between cash and bank accounts.",
        require: VIEW_ACCOUNTS,
      },
      {
        label: "Account adjustments",
        to: "/account-adjustments",
        about: "Opening balances, count differences and money of the owner.",
        require: VIEW_ACCOUNTS,
      },
    ],
  },
  {
    label: "Inventory",
    links: [
      REPORT_PAGES.stockValue,
      {
        label: "Stock valuation",
        to: "/stock-valuation",
        about: "Quantity, average cost and value of each product.",
        require: ["inventory:view", "inventory:view-cost"],
      },
      {
        label: "Available stock",
        to: "/stock",
        about: "How much there is of each product.",
        require: ["inventory:view"],
      },
      {
        label: "Low stock",
        to: "/low-stock",
        about: "Products at or below their minimum.",
        require: ["inventory:view"],
      },
      {
        label: "Batches and expiry",
        to: "/batches",
        about: "Batches that have expired or soon will.",
        require: ["inventory:view"],
      },
      {
        label: "Stock history",
        to: "/stock-movements",
        about: "Everything that changed the stock of one product.",
        require: ["inventory:view", "products:view"],
      },
      {
        label: "Stock adjustments",
        to: "/stock-adjustments",
        about: "Corrections, damage, expiry and opening stock.",
        require: ["inventory:view"],
      },
    ],
  },
  {
    label: "Customers",
    links: [
      {
        label: "Customer outstanding",
        to: "/customer-outstanding",
        about: "What each customer owes, with the age of unpaid bills.",
        require: CUSTOMER_BALANCES,
      },
      {
        label: "Customer advances",
        to: "/customer-advances",
        about: "Advances and credits that are not used yet.",
        require: CUSTOMER_BALANCES,
      },
      {
        label: "Customer ledger",
        to: "/customer-ledger",
        about: "Every entry of one customer, with its balances.",
        require: ["customer-ledgers:view"],
      },
      {
        label: "Customer receipts",
        to: "/customer-receipts",
        about: "Every receipt of a customer.",
        require: ["payments:view"],
      },
      {
        label: "Customer refunds",
        to: "/customer-refunds",
        about: "Money given back to customers.",
        require: ["payments:view"],
      },
    ],
  },
  {
    label: "Suppliers",
    links: [
      {
        label: "Supplier outstanding",
        to: "/supplier-outstanding",
        about: "What is owed to each supplier, with the age of unpaid bills.",
        require: SUPPLIER_BALANCES,
      },
      {
        label: "Supplier advances",
        to: "/supplier-advances",
        about: "Advances and credits that are not used yet.",
        require: SUPPLIER_BALANCES,
      },
      {
        label: "Supplier ledger",
        to: "/supplier-ledger",
        about: "Every entry of one supplier, with its balances.",
        require: ["supplier-ledgers:view"],
      },
      {
        label: "Supplier payments",
        to: "/supplier-payments",
        about: "Every payment to a supplier.",
        require: ["payments:view"],
      },
      {
        label: "Supplier refunds",
        to: "/supplier-refunds",
        about: "Money that suppliers gave back.",
        require: ["payments:view"],
      },
    ],
  },
];
