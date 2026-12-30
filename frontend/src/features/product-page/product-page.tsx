import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { DataTable } from "@/components/shared/data-table";
import { Panel } from "@/components/shared/panel";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { RowLink } from "@/components/shared/row-link";
import { type Product, ProductDetails } from "@/features/catalog";
import { CurrentStock } from "@/features/inventory";
import { formatAmount, formatDate } from "@/lib/format";
import { type Page, getPage } from "@/lib/resource";

interface Bill {
  id: string;
  number: string | null;
  date: string;
  party: string;
  /** Absent for users who may not see costs. */
  total?: string;
}

const saleSchema = z
  .object({
    id: z.string(),
    invoiceNumber: z.string().nullable(),
    invoiceDate: z.string(),
    customerName: z.string(),
    grandTotal: z.string(),
  })
  .transform((row): Bill => ({
    id: row.id,
    number: row.invoiceNumber,
    date: row.invoiceDate,
    party: row.customerName,
    total: row.grandTotal,
  }));
const purchaseSchema = z
  .object({
    id: z.string(),
    purchaseNumber: z.string().nullable(),
    purchaseDate: z.string(),
    supplierName: z.string(),
    grandTotal: z.string().optional(),
  })
  .transform((row): Bill => ({
    id: row.id,
    number: row.purchaseNumber,
    date: row.purchaseDate,
    party: row.supplierName,
    total: row.grandTotal,
  }));

function useBillsWith(path: string, row: z.ZodType<Bill>, productId: string, sortBy: string) {
  const query = { productId, status: "CONFIRMED", page: 1, pageSize: 5, sortBy, sortOrder: "desc" };
  return useQuery({
    queryKey: [path, "with-product", query],
    queryFn: ({ signal }) => getPage(path, row, query, signal),
  });
}

function Bills({
  title,
  party,
  list,
  empty,
  query: { data, error, refetch },
}: {
  title: string;
  party: string;
  list: string;
  empty: string;
  query: UseQueryResult<Page<Bill>>;
}) {
  return (
    <Panel
      title={title}
      note={data && data.total > data.rows.length ? `${data.rows.length} of ${data.total}` : undefined}
    >
      <DataTable
        label={title}
        rows={data?.rows}
        rowKey={({ id }) => id}
        error={error}
        onRetry={() => void refetch()}
        skeletonRows={3}
        empty={<p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>}
        columns={[
          {
            id: "party",
            header: party,
            isFlexible: true,
            cell: ({ id, party: name, number }) => (
              <>
                <RowLink to={`${list}/${id}`}>{name}</RowLink>
                <span className="block truncate text-xs text-muted-foreground">{number}</span>
              </>
            ),
          },
          { id: "date", header: "Date", cell: ({ date }) => formatDate(date) },
          // Of the whole bill: the list does not say what this product came to.
          {
            id: "total",
            header: "Whole bill",
            align: "right",
            hideBelow: "sm",
            cell: ({ total }) => formatAmount(total),
          },
        ]}
      />
    </Panel>
  );
}

const Sales = ({ productId }: { productId: string }) => (
  <Bills
    title="Recent sales"
    party="Customer"
    list="/sales-bills"
    empty="Not sold yet."
    query={useBillsWith("/sales", saleSchema, productId, "invoiceDate")}
  />
);
const Purchases = ({ productId }: { productId: string }) => (
  <Bills
    title="Recent purchases"
    party="Supplier"
    list="/purchase-bills"
    empty="Not purchased yet."
    query={useBillsWith("/purchase-bills", purchaseSchema, productId, "purchaseDate")}
  />
);

function More({ product }: { product: Product }) {
  return (
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
      <PermissionGuard require={["inventory:view"]}>
        <Panel
          title="Stock now"
          link={{ to: `/stock/${product.id}`, label: "Batches and stock history" }}
          className="lg:col-span-2"
        >
          <div className="p-4">
            <CurrentStock product={product} />
          </div>
        </Panel>
      </PermissionGuard>
      <PermissionGuard require={["sales:view"]}>
        <Sales productId={product.id} />
      </PermissionGuard>
      <PermissionGuard require={["purchases:view"]}>
        <Purchases productId={product.id} />
      </PermissionGuard>
    </div>
  );
}

/** Everything about one product: its record, its stock, and the latest bills that have it. */
export const ProductPage = () => <ProductDetails more={(product) => <More key={product.id} product={product} />} />;
