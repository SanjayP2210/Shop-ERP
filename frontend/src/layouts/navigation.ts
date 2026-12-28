import {
  ArrowLeftRight,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  CalendarClock,
  ChartColumn,
  ChartPie,
  ClipboardList,
  Coins,
  CreditCard,
  FileText,
  HandCoins,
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
import { matchPath } from "react-router";
import {
  REPORTS,
  type Requirement,
  VIEW_ACCOUNTS,
  VIEW_ADMINISTRATION,
  VIEW_REPORTS,
  isAllowed,
} from "@/lib/permissions";

export interface NavigationItem {
  label: string;
  icon: LucideIcon;
  /** Missing while the module has no screens. The item is then shown as coming soon and leads nowhere. */
  to?: string;
  /** Missing if every member may see it. */
  require?: Requirement;
  /** What the page calls itself, if the menu calls it something else. The search finds it by both. */
  pageName?: string;
  /** The place in the main menu. It is the same for everybody, also for users who do not see every item. */
  number?: number;
}

export interface NavigationSection {
  label: string;
  items: readonly NavigationItem[];
}

/** What is used every day, in the order that the shop asked for. These items are not repeated in the other sections. */
const MAIN_MENU: readonly NavigationItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, to: "/" },
  // A sale at the counter is a sales bill like any other, for a customer who may be named Walk-in (OQ-22).
  {
    label: "Counter Sell",
    pageName: "New Sales Bill",
    icon: ShoppingCart,
    to: "/sales-bills/new",
    require: ["sales:create", "customers:view", "products:view"],
  },
  { label: "Sale Bill", pageName: "Sales Bills", icon: ReceiptText, to: "/sales-bills", require: ["sales:view"] },
  {
    label: "Purchase Bill",
    pageName: "Purchase Bills",
    icon: ClipboardList,
    to: "/purchase-bills",
    require: ["purchases:view"],
  },
  {
    label: "Customer Outstanding",
    icon: Hourglass,
    to: "/customer-outstanding",
    require: { any: ["customer-ledgers:view", "reports:view-operational"] },
  },
  {
    label: "Supplier Outstanding",
    icon: Hourglass,
    to: "/supplier-outstanding",
    require: ["supplier-ledgers:view", "inventory:view-cost"],
  },
  {
    label: "Customer Receipts",
    icon: HandCoins,
    to: "/customer-receipts",
    require: { any: ["payments:view", "customer-receipts:create"] },
  },
  {
    label: "Supplier Payments",
    icon: CreditCard,
    to: "/supplier-payments",
    require: { any: ["payments:view", "supplier-payments:create"] },
  },
  { label: "Stock", pageName: "Stock List", icon: Warehouse, to: "/stock", require: ["inventory:view"] },
  { label: "Reports Menu", pageName: "All Reports", icon: ChartColumn, to: "/reports", require: VIEW_REPORTS },
  { label: "Product Master", pageName: "Products", icon: Package, to: "/products", require: ["products:view"] },
];

const NAVIGATION: readonly NavigationSection[] = [
  { label: "Main Menu", items: MAIN_MENU.map((item, index) => ({ ...item, number: index + 1 })) },
  {
    label: "Masters",
    items: [
      { label: "Categories", icon: Tags, to: "/categories", require: ["categories:view"] },
      { label: "Brands", icon: Tag, to: "/brands", require: ["categories:view"] },
      { label: "Units", icon: Ruler, to: "/units", require: ["categories:view"] },
      { label: "Suppliers", icon: Truck, to: "/suppliers", require: ["suppliers:view"] },
      { label: "Customers", icon: Users, to: "/customers", require: ["customers:view"] },
    ],
  },
  {
    label: "Inventory",
    items: [
      { label: "Stock Overview", icon: Boxes, to: "/stock-overview", require: ["inventory:view"] },
      { label: "Low Stock", icon: TriangleAlert, to: "/low-stock", require: ["inventory:view"] },
      { label: "Batch & Expiry", icon: CalendarClock, to: "/batches", require: ["inventory:view"] },
      {
        label: "Stock Movements",
        icon: ArrowLeftRight,
        to: "/stock-movements",
        require: ["inventory:view", "products:view"],
      },
      { label: "Stock Adjustments", icon: SlidersHorizontal, to: "/stock-adjustments", require: ["inventory:view"] },
      {
        label: "Stock Valuation",
        icon: IndianRupee,
        to: "/stock-valuation",
        require: ["inventory:view", "inventory:view-cost"],
      },
    ],
  },
  {
    label: "Purchase",
    items: [{ label: "Purchase Returns", icon: Undo2, to: "/purchase-returns", require: ["purchase-returns:view"] }],
  },
  {
    label: "Sales",
    items: [
      { label: "Sales Returns", icon: Undo2, to: "/sales-returns", require: ["sales-returns:view"] },
      { label: "Dispatches", icon: PackageCheck, to: "/dispatches", require: ["dispatches:view"] },
    ],
  },
  {
    label: "Accounts",
    items: [
      {
        label: "Accounting",
        icon: Calculator,
        to: "/accounting",
        require: { any: ["payments:view", "reports:view-operational", "reports:view-financial"] },
      },
      {
        label: "Customer Refunds",
        icon: Undo2,
        to: "/customer-refunds",
        require: { any: ["payments:view", "refunds:create"] },
      },
      {
        label: "Supplier Refunds",
        icon: Undo2,
        to: "/supplier-refunds",
        require: { any: ["payments:view", "refunds:create"] },
      },
      {
        label: "Customer Advances",
        icon: PiggyBank,
        to: "/customer-advances",
        require: { any: ["customer-ledgers:view", "reports:view-operational"] },
      },
      {
        label: "Supplier Advances",
        icon: PiggyBank,
        to: "/supplier-advances",
        require: ["supplier-ledgers:view", "inventory:view-cost"],
      },
      { label: "Customer Ledger", icon: BookOpen, to: "/customer-ledger", require: ["customer-ledgers:view"] },
      { label: "Supplier Ledger", icon: BookOpen, to: "/supplier-ledger", require: ["supplier-ledgers:view"] },
      {
        label: "Opening Balances",
        icon: Scale,
        to: "/opening-balances",
        require: { any: ["opening-balances:create", "opening-balances:reverse"] },
      },
    ],
  },
  {
    label: "Cash & Bank",
    items: [
      { label: "Financial Accounts", icon: Landmark, to: "/financial-accounts", require: VIEW_ACCOUNTS },
      { label: "Account Statements", icon: FileText, to: "/account-statements", require: VIEW_ACCOUNTS },
      {
        label: "Default Accounts",
        icon: Waypoints,
        to: "/default-accounts",
        require: ["financial-accounts:manage"],
      },
      {
        label: "Transfers",
        icon: ArrowLeftRight,
        to: "/account-transfers",
        require: { any: [VIEW_ACCOUNTS, "account-transactions:create"] },
      },
      {
        label: "Adjustments",
        icon: PencilRuler,
        to: "/account-adjustments",
        require: { any: [VIEW_ACCOUNTS, "account-transactions:create"] },
      },
      { label: "Expenses", icon: Wallet, to: "/expenses", require: { any: ["expenses:view", "expenses:create"] } },
      {
        label: "Expense Categories",
        icon: Tags,
        to: "/expense-categories",
        require: { any: ["expenses:view", "expenses:create", "expense-categories:manage"] },
      },
    ],
  },
  {
    label: "Reports",
    items: [
      { label: "Sales Report", icon: TrendingUp, to: "/sales-report", require: REPORTS.sales },
      { label: "Purchase Report", icon: ShoppingCart, to: "/purchase-report", require: REPORTS.purchases },
      { label: "GST Summary", icon: Percent, to: "/gst-summary", require: REPORTS.gst },
      { label: "Payment Report", icon: Coins, to: "/payment-report", require: REPORTS.payments },
      { label: "Expense Report", icon: Wallet, to: "/expense-report", require: REPORTS.expenses },
      { label: "Stock Value Report", icon: ChartPie, to: "/stock-value-report", require: REPORTS.stockValue },
    ],
  },
  {
    label: "Administration",
    items: [
      { label: "Admin Overview", icon: LayoutGrid, to: "/administration", require: VIEW_ADMINISTRATION },
      { label: "Business Profile", icon: Building2, to: "/business-profile", require: ["business:view"] },
      { label: "Business Settings", icon: Settings, to: "/business-settings", require: ["settings:view"] },
      { label: "Payment Methods", icon: WalletCards, to: "/payment-methods", require: ["settings:view"] },
      { label: "Users & Members", icon: UserCog, to: "/members", require: ["users:view"] },
      { label: "Roles & Permissions", icon: ShieldCheck, to: "/roles", require: ["roles:view"] },
      { label: "Audit Logs", icon: ScrollText, to: "/audit-logs", require: ["audit-logs:view"] },
    ],
  },
];

/**
 * The path of the item whose page is open, if it has one. The longest match counts: a new sales bill is under
 * "Counter Sell", and not also under "Sale Bill".
 */
export const currentPath = (sections: readonly NavigationSection[], pathname: string): string | undefined =>
  sections
    .flatMap(({ items }) => items.flatMap(({ to }) => to ?? []))
    .filter((to) => matchPath({ path: to, end: to === "/" }, pathname) !== null)
    .reduce<string | undefined>((best, to) => (best && best.length >= to.length ? best : to), undefined);

/** The sections and items that a user with these permissions may see. */
export const visibleNavigation = (granted: readonly string[]): NavigationSection[] =>
  NAVIGATION.map((section) => ({
    ...section,
    items: section.items.filter(({ require }) => !require || isAllowed(granted, require)),
  })).filter(({ items }) => items.length > 0);
