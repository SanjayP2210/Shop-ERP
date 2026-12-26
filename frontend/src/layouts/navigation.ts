import {
  ArrowLeftRight,
  BookOpen,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  CreditCard,
  FileText,
  HandCoins,
  IndianRupee,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  Package,
  PackageCheck,
  ReceiptText,
  Ruler,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Tags,
  TriangleAlert,
  Truck,
  Undo2,
  UserCog,
  Users,
  Wallet,
  Warehouse,
} from "lucide-react";
import { type Requirement, isAllowed } from "@/lib/permissions";

export interface NavigationItem {
  label: string;
  icon: LucideIcon;
  /** Missing while the module has no screens. The item is then shown as coming soon and leads nowhere. */
  to?: string;
  /** Missing if every member may see it. */
  require?: Requirement;
}

export interface NavigationSection {
  label: string;
  items: readonly NavigationItem[];
}

/** The API asks for both, because the entries of an account show what was paid to suppliers. */
const VIEW_ACCOUNTS: Requirement = ["financial-accounts:view", "inventory:view-cost"];

const NAVIGATION: readonly NavigationSection[] = [
  { label: "Overview", items: [{ label: "Dashboard", icon: LayoutDashboard, to: "/" }] },
  {
    label: "Masters",
    items: [
      { label: "Products", icon: Package, to: "/products", require: ["products:view"] },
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
      { label: "Stock List", icon: Warehouse, to: "/stock", require: ["inventory:view"] },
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
    items: [
      { label: "Purchase Bills", icon: ClipboardList, to: "/purchase-bills", require: ["purchases:view"] },
      { label: "Purchase Returns", icon: Undo2, to: "/purchase-returns", require: ["purchase-returns:view"] },
    ],
  },
  {
    label: "Sales",
    items: [
      { label: "Sales Bills", icon: ReceiptText, to: "/sales-bills", require: ["sales:view"] },
      { label: "Sales Returns", icon: Undo2, to: "/sales-returns", require: ["sales-returns:view"] },
      { label: "Dispatches", icon: PackageCheck, to: "/dispatches", require: ["dispatches:view"] },
    ],
  },
  {
    label: "Accounts",
    items: [
      {
        label: "Customer Receipts",
        icon: HandCoins,
        require: { any: ["payments:view", "customer-receipts:create"] },
      },
      {
        label: "Supplier Payments",
        icon: CreditCard,
        require: { any: ["payments:view", "supplier-payments:create"] },
      },
      { label: "Customer Ledger", icon: BookOpen, to: "/customer-ledger", require: ["customer-ledgers:view"] },
      { label: "Supplier Ledger", icon: BookOpen, require: ["supplier-ledgers:view"] },
    ],
  },
  {
    label: "Cash & Bank",
    items: [
      { label: "Financial Accounts", icon: Landmark, require: VIEW_ACCOUNTS },
      { label: "Account Statements", icon: FileText, require: VIEW_ACCOUNTS },
      { label: "Transfers", icon: ArrowLeftRight, require: VIEW_ACCOUNTS },
      { label: "Expenses", icon: Wallet, require: ["expenses:view"] },
    ],
  },
  {
    label: "Administration",
    items: [
      { label: "Business Profile", icon: Building2, require: ["business:view"] },
      { label: "Business Settings", icon: Settings, require: ["settings:view"] },
      { label: "Users & Members", icon: UserCog, require: ["users:view"] },
      { label: "Roles & Permissions", icon: ShieldCheck, require: ["roles:view"] },
      { label: "Audit Logs", icon: ScrollText, require: ["audit-logs:view"] },
    ],
  },
];

/** The sections and items that a user with these permissions may see. */
export const visibleNavigation = (granted: readonly string[]): NavigationSection[] =>
  NAVIGATION.map((section) => ({
    ...section,
    items: section.items.filter(({ require }) => !require || isAllowed(granted, require)),
  })).filter(({ items }) => items.length > 0);
