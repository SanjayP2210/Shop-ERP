import {
  ArrowLeftRight,
  ClipboardList,
  HandCoins,
  type LucideIcon,
  Package,
  PackageCheck,
  ShoppingCart,
  SlidersHorizontal,
  Truck,
  Undo2,
  UserPlus,
  Wallet,
} from "lucide-react";
import type { NavigationPage } from "./pages";

/** Something to do, on a page of its own. */
export interface QuickAction extends NavigationPage {
  icon: LucideIcon;
  /** Part of everyday work, so it is on the dashboard and first in the search. */
  isDaily?: boolean;
}

/** What users start most, in the order of a day in the shop. Paths and permissions are those of `app/routes.tsx`. */
export const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    label: "New sales bill",
    icon: ShoppingCart,
    to: "/sales-bills/new",
    about: "Sell at the counter or on credit",
    require: ["sales:create", "customers:view", "products:view"],
    keywords: "counter sell counter sale create invoice pos billing",
    isDaily: true,
  },
  {
    label: "New purchase bill",
    icon: ClipboardList,
    to: "/purchase-bills/new",
    about: "Enter the bill of a supplier",
    require: ["purchases:create", "suppliers:view", "products:view"],
    keywords: "create purchase invoice buy",
    isDaily: true,
  },
  {
    label: "Receive customer payment",
    icon: HandCoins,
    to: "/customer-receipts/new",
    about: "Record money from a customer",
    require: ["customer-receipts:create", "customers:view"],
    keywords: "new customer receipt create collection",
    isDaily: true,
  },
  {
    label: "Make supplier payment",
    icon: Wallet,
    to: "/supplier-payments/new",
    about: "Record money paid to a supplier",
    require: ["supplier-payments:create", "inventory:view-cost", "suppliers:view"],
    keywords: "new supplier payment create pay",
    isDaily: true,
  },
  {
    label: "Add product",
    icon: Package,
    to: "/products/new",
    about: "With prices, GST and stock rules",
    require: ["products:create"],
    keywords: "new item create",
    isDaily: true,
  },
  {
    label: "Add customer",
    icon: UserPlus,
    to: "/customers/new",
    about: "Contact, GSTIN and addresses",
    require: ["customers:create"],
    keywords: "new create debtor",
  },
  {
    label: "Add supplier",
    icon: Truck,
    to: "/suppliers/new",
    about: "Contact, GSTIN and address",
    require: ["suppliers:create"],
    keywords: "new create vendor creditor",
  },
  {
    label: "New dispatch",
    icon: PackageCheck,
    to: "/dispatches/new",
    about: "Send out the goods of a bill",
    require: ["dispatches:create", "sales:view"],
    keywords: "create delivery",
  },
  {
    label: "New sales return",
    icon: Undo2,
    to: "/sales-returns/new",
    about: "Take goods back from a customer",
    require: ["sales-returns:create", "sales:view"],
    keywords: "create credit note",
  },
  {
    label: "New purchase return",
    icon: Undo2,
    to: "/purchase-returns/new",
    about: "Send goods back to a supplier",
    require: ["purchase-returns:create", "purchases:view"],
    keywords: "create debit note",
  },
  {
    label: "New stock adjustment",
    icon: SlidersHorizontal,
    to: "/stock-adjustments/new",
    about: "Opening stock, count, damage or loss",
    require: ["inventory:view", "inventory:adjust", "products:view"],
    keywords: "create stock correction",
  },
  {
    label: "New expense",
    icon: Wallet,
    to: "/expenses/new",
    about: "Rent, electricity and other costs",
    require: ["expenses:create"],
    keywords: "create spending",
  },
  {
    label: "New account transfer",
    icon: ArrowLeftRight,
    to: "/account-transfers/new",
    about: "Move money between own accounts",
    require: ["account-transactions:create"],
    keywords: "create deposit withdrawal",
  },
];
