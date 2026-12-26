import type { UseQueryResult } from "@tanstack/react-query";
import { Boxes, ClipboardList, HandCoins, Package, ShoppingCart, Truck, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { StatusBadge } from "@/components/shared/status-badge";
import { NO_VALUE, formatCount, formatDate, formatMoney, formatQuantity } from "@/lib/format";
import { useMembership } from "@/lib/permissions";
import type { Page } from "@/lib/resource";
import { useSession } from "@/lib/session";
import {
  EXPIRY_DAYS,
  useCount,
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
import { StatCard } from "./stat-card";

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

function TodaysSalesCard() {
  return <StatCard label="Today's sales" icon={ShoppingCart} query={useTodaysSales()} show={todaysTotal("invoice")} />;
}

function TodaysPurchasesCard() {
  return (
    <StatCard label="Today's purchases" icon={ClipboardList} query={useTodaysPurchases()} show={todaysTotal("bill")} />
  );
}

function OutstandingCard({ kind, label }: { kind: "customers" | "suppliers"; label: string }) {
  return (
    <StatCard
      label={label}
      icon={kind === "customers" ? HandCoins : Wallet}
      query={useOutstanding(kind)}
      show={({ due, credit, isComplete }) => ({
        value: `${isComplete ? "" : "At least "}${formatMoney(due)}`,
        note: Number(credit) === 0 ? undefined : `Without unused advances and credits of ${formatMoney(credit)}`,
      })}
    />
  );
}

function Panel<Row>({
  title,
  query,
  columns,
  rowKey,
  empty,
}: {
  title: string;
  query: UseQueryResult<Page<Row>>;
  columns: readonly Column<Row>[];
  rowKey: (row: Row) => string;
  empty: string;
}) {
  const total = query.data?.total ?? 0;
  const shown = query.data?.rows.length ?? 0;
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex items-baseline justify-between gap-2 border-b px-4 py-3">
        <h2 className="font-semibold">{title}</h2>
        {total > shown && (
          <span className="text-xs text-muted-foreground">
            {shown} of {formatCount(total)}
          </span>
        )}
      </div>
      <DataTable
        label={title}
        columns={columns}
        rows={query.data?.rows}
        rowKey={rowKey}
        error={query.error}
        onRetry={() => void query.refetch()}
        skeletonRows={3}
        empty={<p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>}
      />
    </section>
  );
}

const truncated = (text: string): ReactNode => <span className="block max-w-36 truncate 2xl:max-w-64">{text}</span>;
const amount = (value: string | undefined) => (value === undefined ? NO_VALUE : formatMoney(value));
const status = {
  id: "status",
  header: "Status",
  cell: (row: { status: string }) => <StatusBadge status={row.status} />,
};
const hiddenStatus = { ...status, hideBelow: "md" } as const;

function RecentSales() {
  return (
    <Panel
      title="Recent sales"
      query={useRecentSales()}
      rowKey={({ id }) => id}
      empty="No sales yet."
      columns={[
        { id: "number", header: "Invoice", cell: ({ invoiceNumber }) => invoiceNumber ?? NO_VALUE },
        { id: "customer", header: "Customer", cell: ({ customerName }) => truncated(customerName) },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ invoiceDate }) => formatDate(invoiceDate) },
        { id: "amount", header: "Amount", align: "right", cell: ({ grandTotal }) => amount(grandTotal) },
        hiddenStatus,
      ]}
    />
  );
}

function RecentPurchases() {
  return (
    <Panel
      title="Recent purchases"
      query={useRecentPurchases()}
      rowKey={({ id }) => id}
      empty="No purchases yet."
      columns={[
        { id: "number", header: "Bill", cell: ({ purchaseNumber }) => purchaseNumber ?? NO_VALUE },
        { id: "supplier", header: "Supplier", cell: ({ supplierName }) => truncated(supplierName) },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ purchaseDate }) => formatDate(purchaseDate) },
        { id: "amount", header: "Amount", align: "right", cell: ({ grandTotal }) => amount(grandTotal) },
        hiddenStatus,
      ]}
    />
  );
}

/** Links to the product, for users who may open it. */
function ProductName({ id, name }: { id: string; name: string }) {
  return (
    <PermissionGuard require={["products:view"]} fallback={truncated(name)}>
      <Link to={`/products/${id}`} className="block max-w-36 truncate font-medium hover:underline 2xl:max-w-64">
        {name}
      </Link>
    </PermissionGuard>
  );
}

function LowStock() {
  return (
    <Panel
      title="Low stock products"
      query={useLowStock()}
      rowKey={({ productId }) => productId}
      empty="No product is at or below its minimum stock level."
      columns={[
        { id: "product", header: "Product", cell: ({ productId, name }) => <ProductName id={productId} name={name} /> },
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
          cell: ({ minimumStockLevel }) => (minimumStockLevel === null ? NO_VALUE : formatQuantity(minimumStockLevel)),
        },
        { ...status, cell: ({ availability }) => <StatusBadge status={availability} /> },
      ]}
    />
  );
}

function Expiring() {
  return (
    <Panel
      title={`Expiring within ${EXPIRY_DAYS} days`}
      query={useExpiring()}
      rowKey={({ id }) => id}
      empty={`No stock has expired or expires within ${EXPIRY_DAYS} days.`}
      columns={[
        { id: "product", header: "Product", cell: ({ product }) => <ProductName {...product} /> },
        { id: "batch", header: "Batch", hideBelow: "2xl", cell: ({ batchNumber }) => batchNumber },
        {
          id: "quantity",
          header: "Quantity",
          align: "right",
          cell: ({ quantity, product }) => `${formatQuantity(quantity)} ${product.unit}`,
        },
        { id: "expiry", header: "Expires", cell: ({ expiryDate }) => (expiryDate ? formatDate(expiryDate) : NO_VALUE) },
        hiddenStatus,
      ]}
    />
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
    <Panel
      title={title}
      query={useRecentPayments(type)}
      rowKey={({ id }) => id}
      empty={type === "CUSTOMER_RECEIPT" ? "No receipts yet." : "No payments yet."}
      columns={[
        { id: "number", header: "Number", cell: ({ paymentNumber }) => paymentNumber },
        { id: "party", header: party, cell: (row) => truncated(row.party.name) },
        { id: "method", header: "Method", hideBelow: "2xl", cell: ({ paymentMethod }) => paymentMethod.name },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ paymentDate }) => formatDate(paymentDate) },
        { id: "amount", header: "Amount", align: "right", cell: (row) => amount(row.amount) },
        hiddenStatus,
      ]}
    />
  );
}

export function DashboardPage() {
  const state = useSession();
  const membership = useMembership();
  const name = state.status === "signed-in" ? state.profile.user.name : "";
  return (
    <>
      <PageHeader title="Dashboard" description={`Welcome, ${name}. This is ${membership?.businessName} today.`} />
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
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
        <PermissionGuard require={["sales:view"]}>
          <RecentSales />
        </PermissionGuard>
        <PermissionGuard require={["purchases:view"]}>
          <RecentPurchases />
        </PermissionGuard>
        <PermissionGuard require={["inventory:view"]}>
          <LowStock />
          <Expiring />
        </PermissionGuard>
        <PermissionGuard require={["payments:view"]}>
          <RecentPayments type="CUSTOMER_RECEIPT" title="Recent customer receipts" party="Customer" />
          <RecentPayments type="SUPPLIER_PAYMENT" title="Recent supplier payments" party="Supplier" />
        </PermissionGuard>
      </div>
    </>
  );
}
