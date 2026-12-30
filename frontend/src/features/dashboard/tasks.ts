import {
  CalendarClock,
  CalendarX2,
  FilePen,
  HandCoins,
  type LucideIcon,
  PackageCheck,
  TriangleAlert,
} from "lucide-react";
import type { QueryValues } from "@/lib/api-client";
import { type Requirement, isAllowed, useMembership } from "@/lib/permissions";
import { EXPIRY_DAYS } from "./api";

interface Task {
  /** For one record, and for several. */
  names: readonly [string, string];
  about: string;
  icon: LucideIcon;
  tone: "bad" | "warning" | "info";
  require: Requirement;
  /** What the API counts. */
  path: string;
  query: QueryValues;
  /** The page with exactly these records. */
  to: string;
}

// Documents have no due date, so nothing here says "overdue".
const TASKS: readonly Task[] = [
  {
    names: ["expired batch", "expired batches"],
    about: "Still in stock, but not for sale",
    icon: CalendarX2,
    tone: "bad",
    require: ["inventory:view"],
    path: "/inventory/batches",
    query: { status: "EXPIRED" },
    to: "/batches?status=EXPIRED",
  },
  {
    names: ["product low on stock", "products low on stock"],
    about: "At or below the minimum",
    icon: TriangleAlert,
    tone: "warning",
    require: ["inventory:view"],
    path: "/inventory/low-stock",
    query: {},
    to: "/low-stock",
  },
  {
    names: ["batch expiring soon", "batches expiring soon"],
    about: `Within ${EXPIRY_DAYS} days`,
    icon: CalendarClock,
    tone: "warning",
    require: ["inventory:view"],
    path: "/inventory/batches",
    query: { status: "NEAR_EXPIRY", withinDays: EXPIRY_DAYS },
    to: "/batches?status=NEAR_EXPIRY",
  },
  {
    names: ["draft sales bill", "draft sales bills"],
    about: "Their goods are still in stock",
    icon: FilePen,
    tone: "info",
    require: ["sales:view"],
    path: "/sales",
    query: { status: "DRAFT" },
    to: "/sales-bills?status=DRAFT",
  },
  {
    names: ["draft purchase bill", "draft purchase bills"],
    about: "Their goods are not in stock yet",
    icon: FilePen,
    tone: "info",
    require: ["purchases:view"],
    path: "/purchase-bills",
    query: { status: "DRAFT" },
    to: "/purchase-bills?status=DRAFT",
  },
  {
    names: ["bill not dispatched", "bills not dispatched"],
    about: "Confirmed, and nothing has left the shop",
    icon: PackageCheck,
    tone: "info",
    require: ["sales:view", "dispatches:view"],
    path: "/sales",
    query: { status: "CONFIRMED", dispatchStatus: "PENDING" },
    to: "/sales-bills?status=CONFIRMED&dispatchStatus=PENDING",
  },
  {
    names: ["bill partly dispatched", "bills partly dispatched"],
    about: "Some goods are still in the shop",
    icon: PackageCheck,
    tone: "info",
    require: ["sales:view", "dispatches:view"],
    path: "/sales",
    query: { status: "CONFIRMED", dispatchStatus: "PARTIALLY_DISPATCHED" },
    to: "/sales-bills?status=CONFIRMED&dispatchStatus=PARTIALLY_DISPATCHED",
  },
  {
    names: ["unpaid sales bill", "unpaid sales bills"],
    about: "Nothing has been received for them",
    icon: HandCoins,
    tone: "info",
    require: ["sales:view"],
    path: "/sales",
    query: { status: "CONFIRMED", paymentStatus: "UNPAID" },
    to: "/sales-bills?status=CONFIRMED&paymentStatus=UNPAID",
  },
];

/** The tasks that this user could be told about. */
export const tasksOf = (granted: readonly string[]) => TASKS.filter(({ require }) => isAllowed(granted, require));

/** Whether there is anything that this user could be told. */
export const useHasAttention = () => tasksOf(useMembership()?.permissions ?? []).length > 0;
