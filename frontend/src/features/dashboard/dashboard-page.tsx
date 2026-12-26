import type { UseQueryResult } from "@tanstack/react-query";
import { Boxes, ClipboardList, HandCoins, Package, ShoppingCart, Truck, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { NO_VALUE, formatCount, formatDate, formatMoney, formatQuantity } from "@/lib/format";
import { useMembership } from "@/lib/permissions";
import { type Page, useCount } from "@/lib/resource";
import { useSession } from "@/lib/session";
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

function TodaysSalesCard() {
  return (
    <StatCard
      label="Today's sales"
      icon={ShoppingCart}
      to="/sales-bills"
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
      to="/purchase-bills"
      query={useTodaysPurchases()}
      show={todaysTotal("bill")}
    />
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
    <Panel
      title="Recent sales"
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
              name={
                <Link to={`/sales-bills/${id}`} className="hover:underline">
                  {customerName}
                </Link>
              }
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
    <Panel
      title="Recent purchases"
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
              name={
                <Link to={`/purchase-bills/${id}`} className="hover:underline">
                  {supplierName}
                </Link>
              }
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
      <Link to={`/products/${id}`} className="hover:underline">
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
        { id: "expiry", header: "Expires", cell: ({ expiryDate }) => (expiryDate ? formatDate(expiryDate) : NO_VALUE) },
        status,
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
        {
          id: "party",
          header: party,
          isFlexible: true,
          cell: (row) => <Subject name={row.party.name} detail={row.paymentNumber} status={row.status} />,
        },
        { id: "method", header: "Method", hideBelow: "3xl", cell: ({ paymentMethod }) => paymentMethod.name },
        { id: "date", header: "Date", hideBelow: "2xl", cell: ({ paymentDate }) => formatDate(paymentDate) },
        { id: "amount", header: "Amount", align: "right", cell: (row) => amount(row.amount) },
        status,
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
