import {
  ArrowLeftRight,
  BookOpen,
  BookUser,
  Boxes,
  Building2,
  Calculator,
  CalendarClock,
  ChartColumn,
  ChartPie,
  ClipboardList,
  Coins,
  FilePlus,
  FileText,
  HandCoins,
  History,
  Hourglass,
  IndianRupee,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  type LucideIcon,
  Package,
  PackageCheck,
  PencilRuler,
  Percent,
  PiggyBank,
  ReceiptText,
  Ruler,
  Scale,
  ScrollText,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Tag,
  Tags,
  TrendingUp,
  TriangleAlert,
  Truck,
  Undo2,
  UserCog,
  Users,
  Wallet,
  WalletCards,
  Warehouse,
  Waypoints,
} from "lucide-react";
import {
  REPORTS,
  type Requirement,
  VIEW_ACCOUNTS,
  VIEW_ADMINISTRATION,
  VIEW_REPORTS,
  isAllowed,
} from "@/lib/permissions";

/** A page of the application. Its name is the same in the menu, as its heading, in breadcrumbs and in the search. */
export interface NavigationPage {
  label: string;
  to: string;
  icon: LucideIcon;
  /** What the user finds or does there, in a few words. */
  about: string;
  /** Missing if every member may see it. */
  require?: Requirement;
  /** Other words that people use for it. Only the search knows them. */
  keywords?: string;
}

/** Pages about the same thing, which the menu shows when the group is open. */
export interface NavigationGroup {
  label: string;
  icon: LucideIcon;
  pages: readonly NavigationPage[];
}

export interface NavigationSection {
  label: string;
  /** A page on its own has no group around it. */
  entries: readonly (NavigationGroup | NavigationPage)[];
}

export const isGroup = (entry: NavigationGroup | NavigationPage): entry is NavigationGroup => "pages" in entry;

const DUES = "dues debt balance pending unpaid baki udhar";

/**
 * Every page that the menu leads to. Paths and permissions are those of `app/routes.tsx`; a test compares them. The
 * reasons for the groups and names are in docs/ux-redesign/NAVIGATION-ARCHITECTURE.md.
 */
export const NAVIGATION: readonly NavigationSection[] = [
  {
    label: "Overview",
    entries: [
      {
        label: "Dashboard",
        icon: LayoutDashboard,
        to: "/",
        about: "Today, and what needs attention",
        keywords: "home",
      },
    ],
  },
  {
    label: "Business operations",
    entries: [
      {
        label: "Sales",
        icon: ReceiptText,
        pages: [
          {
            label: "Counter sale",
            icon: ShoppingCart,
            to: "/counter-sale",
            about: "Sell to a customer in the shop",
            require: ["sales:create", "customers:view", "products:view", "customers:create"],
            keywords: "counter sell walk-in pos billing",
          },
          {
            label: "New sales bill",
            icon: FilePlus,
            to: "/sales-bills/new",
            about: "Bill a debtor from the list",
            require: ["sales:create", "customers:view", "products:view"],
            keywords: "create invoice credit sale",
          },
          {
            label: "Sales bills",
            icon: ReceiptText,
            to: "/sales-bills",
            about: "Every bill, with its payment and dispatch",
            require: ["sales:view"],
            keywords: "sale bill sales invoices tax invoice",
          },
          {
            label: "Sales returns",
            icon: Undo2,
            to: "/sales-returns",
            about: "Goods that debtors brought back",
            require: ["sales-returns:view"],
            keywords: "credit note",
          },
          {
            label: "Dispatches",
            icon: PackageCheck,
            to: "/dispatches",
            about: "Sold goods that left the shop",
            require: ["dispatches:view"],
            keywords: "delivery deliveries",
          },
        ],
      },
      {
        label: "Purchases",
        icon: ClipboardList,
        pages: [
          {
            label: "Purchase bills",
            icon: ClipboardList,
            to: "/purchase-bills",
            about: "What the business bought",
            require: ["purchases:view"],
            keywords: "purchase invoices buying",
          },
          {
            label: "Purchase returns",
            icon: Undo2,
            to: "/purchase-returns",
            about: "Goods sent back to creditors",
            require: ["purchase-returns:view"],
            keywords: "debit note",
          },
        ],
      },
      {
        label: "Debtors",
        icon: Users,
        pages: [
          {
            label: "Debtor list",
            icon: Users,
            to: "/customers",
            about: "Contacts, GSTIN and addresses",
            require: ["customers:view"],
            keywords: "customers parties",
          },
          {
            label: "Debtor receipts",
            icon: HandCoins,
            to: "/customer-receipts",
            about: "Money received from debtors",
            require: { any: ["payments:view", "customer-receipts:create"] },
            keywords: "customer payment received collection",
          },
          {
            label: "Debtor outstanding",
            icon: Hourglass,
            to: "/customer-outstanding",
            about: "What debtors still have to pay",
            require: { any: ["customer-ledgers:view", "reports:view-operational"] },
            keywords: `${DUES} receivable customers`,
          },
          {
            label: "Debtor advances",
            icon: PiggyBank,
            to: "/customer-advances",
            about: "Money and credits not used yet",
            keywords: "customer",
            require: { any: ["customer-ledgers:view", "reports:view-operational"] },
          },
          {
            label: "Debtor refunds",
            icon: Undo2,
            to: "/customer-refunds",
            about: "Money paid back to debtors",
            keywords: "customer",
            require: { any: ["payments:view", "refunds:create"] },
          },
          {
            label: "Debtor ledger",
            icon: BookUser,
            to: "/customer-ledger",
            about: "The account of one debtor",
            require: ["customer-ledgers:view"],
            keywords: "customer statement khata",
          },
        ],
      },
      {
        label: "Creditors",
        icon: Truck,
        pages: [
          {
            label: "Creditor list",
            icon: Truck,
            to: "/suppliers",
            about: "Contacts, GSTIN and addresses",
            require: ["suppliers:view"],
            keywords: "suppliers vendors parties",
          },
          {
            label: "Creditor payments",
            icon: Wallet,
            to: "/supplier-payments",
            about: "Money paid to creditors",
            keywords: "supplier",
            require: { any: ["payments:view", "supplier-payments:create"] },
          },
          {
            label: "Creditor outstanding",
            icon: Hourglass,
            to: "/supplier-outstanding",
            about: "What the business still has to pay",
            require: ["supplier-ledgers:view", "inventory:view-cost"],
            keywords: `${DUES} payable suppliers`,
          },
          {
            label: "Creditor advances",
            icon: PiggyBank,
            to: "/supplier-advances",
            about: "Money and credits not used yet",
            keywords: "supplier",
            require: ["supplier-ledgers:view", "inventory:view-cost"],
          },
          {
            label: "Creditor refunds",
            icon: Undo2,
            to: "/supplier-refunds",
            about: "Money that creditors paid back",
            keywords: "supplier",
            require: { any: ["payments:view", "refunds:create"] },
          },
          {
            label: "Creditor ledger",
            icon: BookUser,
            to: "/supplier-ledger",
            about: "The account of one creditor",
            require: ["supplier-ledgers:view"],
            keywords: "supplier statement khata",
          },
        ],
      },
    ],
  },
  {
    label: "Products and inventory",
    entries: [
      {
        label: "Products & catalogue",
        icon: Package,
        pages: [
          {
            label: "Products",
            icon: Package,
            to: "/products",
            about: "Names, prices, GST and barcodes",
            require: ["products:view"],
            keywords: "product master items price list",
          },
          {
            label: "Categories",
            icon: Tags,
            to: "/categories",
            about: "Kinds of products",
            require: ["categories:view"],
            keywords: "masters",
          },
          {
            label: "Brands",
            icon: Tag,
            to: "/brands",
            about: "Makers of products",
            require: ["categories:view"],
            keywords: "masters company",
          },
          {
            label: "Units",
            icon: Ruler,
            to: "/units",
            about: "Pieces, boxes and other measures",
            require: ["categories:view"],
            keywords: "masters measurement",
          },
        ],
      },
      {
        label: "Inventory",
        icon: Boxes,
        pages: [
          {
            label: "Stock overview",
            icon: Boxes,
            to: "/stock-overview",
            about: "The stock in a few figures",
            require: ["inventory:view"],
          },
          {
            label: "Available stock",
            icon: Warehouse,
            to: "/stock",
            about: "How much of each product can be sold",
            require: ["inventory:view"],
            keywords: "stock list quantity",
          },
          {
            label: "Low stock",
            icon: TriangleAlert,
            to: "/low-stock",
            about: "Products to order again",
            require: ["inventory:view"],
            keywords: "reorder minimum",
          },
          {
            label: "Batches and expiry",
            icon: CalendarClock,
            to: "/batches",
            about: "What expires, and when",
            require: ["inventory:view"],
            keywords: "batch expired",
          },
          {
            label: "Stock history",
            icon: History,
            to: "/stock-movements",
            about: "What came in and went out",
            require: ["inventory:view", "products:view"],
            keywords: "stock movements",
          },
          {
            label: "Stock adjustments",
            icon: SlidersHorizontal,
            to: "/stock-adjustments",
            about: "Opening stock, counts, damage and loss",
            require: ["inventory:view"],
            keywords: "stock corrections opening stock",
          },
          {
            label: "Stock valuation",
            icon: IndianRupee,
            to: "/stock-valuation",
            about: "What the stock has cost",
            require: ["inventory:view", "inventory:view-cost"],
          },
        ],
      },
    ],
  },
  {
    label: "Financial management",
    entries: [
      {
        label: "Accounting",
        icon: Calculator,
        pages: [
          {
            label: "Accounting overview",
            icon: Calculator,
            to: "/accounting",
            about: "What is owed, and recent money",
            require: { any: ["payments:view", "reports:view-operational", "reports:view-financial"] },
          },
          {
            label: "Opening balances",
            icon: Scale,
            to: "/opening-balances",
            about: "What was owed before ShopLedgix",
            require: { any: ["opening-balances:create", "opening-balances:reverse"] },
          },
        ],
      },
      {
        label: "Cash & bank",
        icon: Landmark,
        pages: [
          {
            label: "Cash and bank accounts",
            icon: Landmark,
            to: "/financial-accounts",
            about: "What is in each drawer and account",
            require: VIEW_ACCOUNTS,
            keywords: "financial accounts",
          },
          {
            label: "Account statements",
            icon: BookOpen,
            to: "/account-statements",
            about: "Money in and out of one account",
            require: VIEW_ACCOUNTS,
            keywords: "cash book bank book passbook",
          },
          {
            label: "Account transfers",
            icon: ArrowLeftRight,
            to: "/account-transfers",
            about: "Money moved between own accounts",
            require: { any: [VIEW_ACCOUNTS, "account-transactions:create"] },
            keywords: "deposit withdrawal contra",
          },
          {
            label: "Account adjustments",
            icon: PencilRuler,
            to: "/account-adjustments",
            about: "Opening balances and differences",
            require: { any: [VIEW_ACCOUNTS, "account-transactions:create"] },
          },
          {
            label: "Default accounts",
            icon: Waypoints,
            to: "/default-accounts",
            about: "Where each payment method goes",
            require: ["financial-accounts:manage"],
          },
        ],
      },
      {
        label: "Expenses",
        icon: Wallet,
        pages: [
          {
            label: "Expenses",
            icon: Wallet,
            to: "/expenses",
            about: "Rent, electricity and other costs",
            require: { any: ["expenses:view", "expenses:create"] },
            keywords: "spending",
          },
          {
            label: "Expense categories",
            icon: Tags,
            to: "/expense-categories",
            about: "Kinds of expenses",
            require: { any: ["expenses:view", "expenses:create", "expense-categories:manage"] },
          },
        ],
      },
    ],
  },
  {
    label: "Reporting",
    entries: [
      {
        label: "Reports",
        icon: ChartColumn,
        pages: [
          {
            label: "All reports",
            icon: ChartColumn,
            to: "/reports",
            about: "Every report in one place",
            require: VIEW_REPORTS,
            keywords: "reports menu business reports",
          },
          {
            label: "Sales report",
            icon: TrendingUp,
            to: "/sales-report",
            about: "By day, month or debtor",
            require: REPORTS.sales,
          },
          {
            label: "Purchase report",
            icon: ShoppingCart,
            to: "/purchase-report",
            about: "By day, month or creditor",
            require: REPORTS.purchases,
          },
          {
            label: "GST summary",
            icon: Percent,
            to: "/gst-summary",
            about: "CGST, SGST and IGST of a period",
            require: REPORTS.gst,
            keywords: "tax report",
          },
          {
            label: "Payment report",
            icon: Coins,
            to: "/payment-report",
            about: "Money received and paid",
            require: REPORTS.payments,
            keywords: "financial report",
          },
          {
            label: "Expense report",
            icon: FileText,
            to: "/expense-report",
            about: "What was spent, and on what",
            require: REPORTS.expenses,
            keywords: "financial report",
          },
          {
            label: "Stock value report",
            icon: ChartPie,
            to: "/stock-value-report",
            about: "What the stock is worth, by category",
            require: REPORTS.stockValue,
            keywords: "inventory report",
          },
        ],
      },
    ],
  },
  {
    label: "Administration",
    entries: [
      {
        label: "Business setup",
        icon: Store,
        pages: [
          {
            label: "Admin overview",
            icon: LayoutGrid,
            to: "/administration",
            about: "The set-up at a glance",
            require: VIEW_ADMINISTRATION,
          },
          {
            label: "Business profile",
            icon: Building2,
            to: "/business-profile",
            about: "Name, GSTIN, licences and bank details",
            require: ["business:view"],
          },
          {
            label: "Business settings",
            icon: Settings,
            to: "/business-settings",
            about: "Time zone and price settings",
            require: ["settings:view"],
          },
          {
            label: "Payment methods",
            icon: WalletCards,
            to: "/payment-methods",
            about: "Cash, UPI, card and others",
            require: ["settings:view"],
          },
        ],
      },
      {
        label: "Team & permissions",
        icon: UserCog,
        pages: [
          {
            label: "Users and members",
            icon: UserCog,
            to: "/members",
            about: "Who can open this business",
            require: ["users:view"],
            keywords: "team staff employees",
          },
          {
            label: "Roles and permissions",
            icon: ShieldCheck,
            to: "/roles",
            about: "What each role may do",
            require: ["roles:view"],
            keywords: "access rights",
          },
        ],
      },
      {
        label: "Audit log",
        icon: ScrollText,
        to: "/audit-logs",
        about: "Who changed what, and when",
        require: ["audit-logs:view"],
        keywords: "history activity",
      },
    ],
  },
];

/** The menu of a user with these permissions. Groups and sections without a page are left out. */
export const visibleNavigation = (granted: readonly string[]): NavigationSection[] => {
  const isVisible = ({ require }: NavigationPage) => !require || isAllowed(granted, require);
  return NAVIGATION.map(({ label, entries }) => ({
    label,
    entries: entries
      .map((entry) => (isGroup(entry) ? { ...entry, pages: entry.pages.filter(isVisible) } : entry))
      .filter((entry) => (isGroup(entry) ? entry.pages.length > 0 : isVisible(entry))),
  })).filter(({ entries }) => entries.length > 0);
};

export const pagesOf = (sections: readonly NavigationSection[]): NavigationPage[] =>
  sections.flatMap(({ entries }) => entries.flatMap((entry) => (isGroup(entry) ? entry.pages : [entry])));
