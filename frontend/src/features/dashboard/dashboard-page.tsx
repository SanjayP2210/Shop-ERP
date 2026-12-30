import type { UseQueryResult } from "@tanstack/react-query";
import { Boxes, ClipboardList, HandCoins, Package, ShoppingCart, Truck, Users, Wallet, Warehouse } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import { type Column, DataTable } from "@/components/shared/data-table";
import { Panel, SURFACE } from "@/components/shared/panel";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RowLink } from "@/components/shared/row-link";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isPositive } from "@/lib/amounts";
import { useToday } from "@/lib/business";
import { NO_VALUE, formatCount, formatDate, formatLongDate, formatMoney, formatQuantity } from "@/lib/format";
import { financialYearName } from "@/lib/periods";
import { type Requirement, isAllowed, useAllowed, useMembership } from "@/lib/permissions";
import { type Page, useCount } from "@/lib/resource";
import { useSession } from "@/lib/session";
import { useQuickActions } from "@/navigation";
import {
  EXPIRY_DAYS,
  useExpiring,
  useLowStock,
  useOutstanding,
  useProductsInStock,
  useRecentPayments,
  useRecentPurchases,
  useRecentSales,
  useTodaysPurchases,
  useTodaysSales,
} from "./api";
import { Attention } from "./attention";
import { useHasAttention } from "./tasks";

const count = (value: number) => ({ value: formatCount(value) });
const plural = (value: number, noun: string) => `${formatCount(value)} ${noun}${value === 1 ? "" : "s"}`;

// Each card is a component, so that nothing is requested that the user may not see.

function TotalCard({ label, path, icon }: { label: string; path: string; icon: typeof Package }) {
  return <StatCard label={label} icon={icon} to={path} query={useCount(path)} show={count} />;
}

function InStockCard() {
  return (
    <StatCard
      label="Total stock items"
      icon={Boxes}
      to="/stock-overview"
      query={useProductsInStock()}
      show={(value) => ({ ...count(value), note: "Products with stock that can be sold" })}
    />
  );
}

type DayTotal = { count: number; amount?: string; isComplete: boolean };
function todaysTotal(noun: string) {
  return ({ count: number, amount, isComplete }: DayTotal) =>
    amount === undefined
      ? { value: plural(number, noun), note: "Your role does not show amounts" }
      : {
          value: `${isComplete ? "" : "At least "}${formatMoney(amount)}`,
          note: `${plural(number, `confirmed ${noun}`)}, with GST`,
        };
}

/** The bills behind the figure of today. */
const ofToday = (list: string, today: string | undefined) =>
  today ? `${list}?${new URLSearchParams({ status: "CONFIRMED", dateFrom: today, dateTo: today }).toString()}` : list;

function TodaysSalesCard() {
  return (
    <StatCard
      label="Today's sales"
      icon={ShoppingCart}
      to={ofToday("/sales-bills", useToday())}
      query={useTodaysSales()}
      show={todaysTotal("invoice")}
    />
  );
}

function TodaysPurchasesCard() {
  return (
    <StatCard
      label="Today's purchases"
      icon={ClipboardList}
      to={ofToday("/purchase-bills", useToday())}
      query={useTodaysPurchases()}
      show={todaysTotal("bill")}
    />
  );
}

/** What the pages behind the figures ask for, which is not always what the figures do. */
const OUTSTANDING_PAGES = {
  customers: "/customer-outstanding",
  suppliers: "/supplier-outstanding",
};

function OutstandingCard({ kind, label }: { kind: "customers" | "suppliers"; label: string }) {
  const canOpen = useAllowed(kind === "customers" ? [] : ["supplier-ledgers:view"]);
  return (
    <StatCard
      label={label}
      icon={kind === "customers" ? HandCoins : Wallet}
      to={canOpen ? OUTSTANDING_PAGES[kind] : undefined}
      query={useOutstanding(kind)}
      show={({ due, credit, isComplete }) => ({
        value: `${isComplete ? "" : "At least "}${formatMoney(due)}`,
        note: isPositive(credit) ? `Without unused advances and credits of ${formatMoney(credit)}` : undefined,
      })}
    />
  );
}

function RecordTable<Row>({
  label,
  query,
  columns,
  rowKey,
  empty,
}: {
  label: string;
  query: UseQueryResult<Page<Row>>;
  columns: readonly Column<Row>[];
  rowKey: (row: Row) => string;
  empty: string;
}) {
  return (
    <DataTable
      label={label}
      columns={columns}
      rows={query.data?.rows}
      rowKey={rowKey}
      error={query.error}
      onRetry={() => void query.refetch()}
      skeletonRows={3}
      empty={<p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>}
    />
  );
}

/** How much of a longer list is shown. */
function shownOf({ data }: UseQueryResult<Page<unknown>>) {
  if (!data || data.total <= data.rows.length) return undefined;
  return `${data.rows.length} of ${formatCount(data.total)}`;
}

/** What a row is about. The status is also here while the panel has no room for its column. */
function Subject({ name, detail, status }: { name: ReactNode; detail: string; status: string }) {
  return (
    <>
      <span className="block truncate font-medium">{name}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {detail}
        <span className="@md:hidden">
          {" "}
          · <StatusText status={status} />
        </span>
      </span>
    </>
  );
}
const amount = (value: string | undefined) => (value === undefined ? NO_VALUE : formatMoney(value));
const status = {
  id: "status",
  header: "Status",
  hideBelow: "md",
  cell: (row: { status: string }) => <StatusBadge status={row.status} />,
} as const;
/** For a draft, which gets its number when it is confirmed. */
const NO_NUMBER = "No number yet";

function RecentSales() {
  return (
    <RecordTable
      label="Recent sales"
      query={useRecentSales()}
      rowKey={({ id }) => id}
      empty="No sales yet."
      columns={[
        {
          id: "customer",
          header: "Customer",
          isFlexible: true,
          cell: ({ id, customerName, invoiceNumber, status }) => (
            <Subject
              name={<RowLink to={`/sales-bills/${id}`}>{customerName}</RowLink>}
              detail={invoiceNumber ?? NO_NUMBER}
              status={status}
            />
          ),
        },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ invoiceDate }) => formatDate(invoiceDate) },
        { id: "amount", header: "Amount", align: "right", cell: ({ grandTotal }) => amount(grandTotal) },
        status,
      ]}
    />
  );
}

function RecentPurchases() {
  return (
    <RecordTable
      label="Recent purchases"
      query={useRecentPurchases()}
      rowKey={({ id }) => id}
      empty="No purchases yet."
      columns={[
        {
          id: "supplier",
          header: "Supplier",
          isFlexible: true,
          cell: ({ id, supplierName, purchaseNumber, status }) => (
            <Subject
              name={<RowLink to={`/purchase-bills/${id}`}>{supplierName}</RowLink>}
              detail={purchaseNumber ?? NO_NUMBER}
              status={status}
            />
          ),
        },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ purchaseDate }) => formatDate(purchaseDate) },
        { id: "amount", header: "Amount", align: "right", cell: ({ grandTotal }) => amount(grandTotal) },
        status,
      ]}
    />
  );
}

/** Links to the product, for users who may open it. */
function ProductName({ id, name }: { id: string; name: string }) {
  return (
    <PermissionGuard require={["products:view"]} fallback={name}>
      <RowLink to={`/products/${id}`}>{name}</RowLink>
    </PermissionGuard>
  );
}

function LowStock() {
  const query = useLowStock();
  return (
    <Panel
      title={"Low stock products"}
      note={shownOf(query)}
      link={{ to: "/low-stock", label: "All low stock products" }}
    >
      <RecordTable
        label={"Low stock products"}
        query={query}
        rowKey={({ productId }) => productId}
        empty="No product is at or below its minimum stock level."
        columns={[
          {
            id: "product",
            header: "Product",
            isFlexible: true,
            cell: ({ productId, name, productCode, availability }) => (
              <Subject name={<ProductName id={productId} name={name} />} detail={productCode} status={availability} />
            ),
          },
          {
            id: "available",
            header: "Available",
            align: "right",
            cell: ({ availableQuantity, unit }) => `${formatQuantity(availableQuantity)} ${unit}`,
          },
          {
            id: "minimum",
            header: "Minimum",
            align: "right",
            hideBelow: "md",
            cell: ({ minimumStockLevel }) =>
              minimumStockLevel === null ? NO_VALUE : formatQuantity(minimumStockLevel),
          },
          { ...status, cell: ({ availability }) => <StatusBadge status={availability} /> },
        ]}
      />
    </Panel>
  );
}

function Expiring() {
  const query = useExpiring();
  return (
    <Panel
      title={`Expiring within ${EXPIRY_DAYS} days`}
      note={shownOf(query)}
      link={{ to: "/batches", label: "All batches by expiry date" }}
    >
      <RecordTable
        label={`Expiring within ${EXPIRY_DAYS} days`}
        query={query}
        rowKey={({ id }) => id}
        empty={`No stock has expired or expires within ${EXPIRY_DAYS} days.`}
        columns={[
          {
            id: "product",
            header: "Product",
            isFlexible: true,
            cell: ({ product, batchNumber, status }) => (
              <Subject name={<ProductName {...product} />} detail={`Batch ${batchNumber}`} status={status} />
            ),
          },
          {
            id: "quantity",
            header: "Quantity",
            align: "right",
            hideBelow: "sm",
            cell: ({ quantity, product }) => `${formatQuantity(quantity)} ${product.unit}`,
          },
          {
            id: "expiry",
            header: "Expires",
            cell: ({ expiryDate }) => (expiryDate ? formatDate(expiryDate) : NO_VALUE),
          },
          status,
        ]}
      />
    </Panel>
  );
}

function RecentPayments({
  type,
  title,
  party,
}: {
  type: "CUSTOMER_RECEIPT" | "SUPPLIER_PAYMENT";
  title: string;
  party: string;
}) {
  return (
    <RecordTable
      label={title}
      query={useRecentPayments(type)}
      rowKey={({ id }) => id}
      empty={type === "CUSTOMER_RECEIPT" ? "No receipts yet." : "No payments yet."}
      columns={[
        {
          id: "party",
          header: party,
          isFlexible: true,
          cell: ({ id, party, paymentNumber, status }) => (
            <Subject
              name={<RowLink to={`/payments/${id}`}>{party.name}</RowLink>}
              detail={paymentNumber}
              status={status}
            />
          ),
        },
        { id: "method", header: "Method", hideBelow: "3xl", cell: ({ paymentMethod }) => paymentMethod.name },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ paymentDate }) => formatDate(paymentDate) },
        { id: "amount", header: "Amount", align: "right", cell: (row) => amount(row.amount) },
        status,
      ]}
    />
  );
}

interface Activity {
  id: string;
  label: string;
  require: Requirement;
  /** The page with all of them. */
  to: string;
  content: () => ReactNode;
}

const ACTIVITIES: readonly Activity[] = [
  { id: "sales", label: "Sales", require: ["sales:view"], to: "/sales-bills", content: RecentSales },
  { id: "purchases", label: "Purchases", require: ["purchases:view"], to: "/purchase-bills", content: RecentPurchases },
  {
    id: "receipts",
    label: "Receipts",
    require: ["payments:view"],
    to: "/customer-receipts",
    content: () => <RecentPayments type="CUSTOMER_RECEIPT" title="Recent customer receipts" party="Customer" />,
  },
  {
    id: "payments",
    label: "Payments",
    require: ["payments:view"],
    to: "/supplier-payments",
    content: () => <RecentPayments type="SUPPLIER_PAYMENT" title="Recent supplier payments" party="Supplier" />,
  },
];

/** The latest records, one kind at a time. Only the kind that is open is loaded. */
function RecentActivity({ activities }: { activities: readonly Activity[] }) {
  const [first] = activities;
  const [chosen, setChosen] = useState(first?.id);
  const open = activities.find(({ id }) => id === chosen) ?? first;
  if (!open) return null;
  return (
    <section aria-label="Recent activity" className={cn(SURFACE, "overflow-hidden")}>
      <Tabs value={open.id} onValueChange={setChosen}>
        <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2">
          <h2 className="font-semibold">Recent activity</h2>
          <TabsList aria-label="Kind of activity">
            {activities.map(({ id, label }) => (
              <TabsTrigger key={id} value={id}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <Button asChild variant="link" size="sm" className="ml-auto px-0">
            <Link to={open.to} aria-label={`All ${open.label.toLowerCase()}`}>
              View all
            </Link>
          </Button>
        </div>
        {activities.map(({ id, content: Content }) => (
          <TabsContent key={id} value={id}>
            <Content />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}

/** Part of the page of the stock, for the quick actions. */
const VIEW_STOCK = {
  label: "View stock",
  about: "What can be sold now",
  icon: Warehouse,
  to: "/stock",
};

function QuickActions() {
  const actions = useQuickActions().filter(({ isDaily }) => isDaily);
  const canViewStock = useAllowed(["inventory:view"]);
  const tiles = [...actions, ...(canViewStock ? [VIEW_STOCK] : [])];
  if (tiles.length === 0) return null;
  return (
    <section aria-label="Quick actions" className="mb-6">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {tiles.map(({ label, about, icon: Icon, to }, index) => (
          <li key={to} className="flex">
            <Link
              to={to}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg border p-3 shadow-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                // One of them stands out: what the shop does all day.
                index === 0
                  ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-card hover:border-primary/40 hover:bg-accent",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-md",
                  index === 0 ? "bg-white/15" : "bg-accent text-primary",
                )}
              >
                <Icon className="size-4.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm leading-tight font-semibold">{label}</span>
                <span
                  className={cn("hidden text-xs sm:block", index === 0 ? "text-white/90" : "text-muted-foreground")}
                >
                  {about}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const greetingAt = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

function Welcome() {
  const state = useSession();
  const membership = useMembership();
  const today = useToday();
  const name = state.status === "signed-in" ? state.profile.user.name : "";
  useEffect(() => {
    document.title = "Dashboard · Shop ERP";
  }, []);
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-primary">Dashboard</p>
        <h1 className="text-2xl leading-8 font-semibold tracking-tight break-words">
          {greetingAt(new Date().getHours())}, {name}
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          This is {membership?.businessName} today, and what you can do next.
        </p>
      </div>
      {today && (
        <p className="text-sm text-muted-foreground sm:text-right">
          <span className="block font-medium text-foreground">{formatLongDate(today)}</span>
          Financial year {financialYearName(today)}
        </p>
      )}
    </header>
  );
}

/** Follows the permissions of the user, not the name of the role: what they may not see leaves no gap. */
export function DashboardPage() {
  const granted = useMembership()?.permissions ?? [];
  const hasAttention = useHasAttention();
  const activities = ACTIVITIES.filter(({ require }) => isAllowed(granted, require));
  return (
    <>
      <Welcome />
      <QuickActions />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <PermissionGuard require={["sales:view"]}>
          <TodaysSalesCard />
        </PermissionGuard>
        <PermissionGuard require={["purchases:view"]}>
          <TodaysPurchasesCard />
        </PermissionGuard>
        <PermissionGuard require={["reports:view-operational"]}>
          <OutstandingCard kind="customers" label="Customer outstanding" />
        </PermissionGuard>
        <PermissionGuard require={["reports:view-financial", "inventory:view-cost"]}>
          <OutstandingCard kind="suppliers" label="Supplier outstanding" />
        </PermissionGuard>
      </div>
      <div className={cn("mt-5 grid items-start gap-5", hasAttention && activities.length > 0 && "xl:grid-cols-3")}>
        {hasAttention && (
          <Panel title="Needs attention" className="xl:order-last">
            <Attention />
          </Panel>
        )}
        {activities.length > 0 && (
          <div className="min-w-0 xl:col-span-2">
            <RecentActivity activities={activities} />
          </div>
        )}
      </div>
      <PermissionGuard require={["inventory:view"]}>
        <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
          <LowStock />
          <Expiring />
        </div>
      </PermissionGuard>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <PermissionGuard require={["products:view"]}>
          <TotalCard label="Total products" path="/products" icon={Package} />
        </PermissionGuard>
        <PermissionGuard require={["inventory:view"]}>
          <InStockCard />
        </PermissionGuard>
        <PermissionGuard require={["customers:view"]}>
          <TotalCard label="Total customers" path="/customers" icon={Users} />
        </PermissionGuard>
        <PermissionGuard require={["suppliers:view"]}>
          <TotalCard label="Total suppliers" path="/suppliers" icon={Truck} />
        </PermissionGuard>
      </div>
    </>
  );
}
