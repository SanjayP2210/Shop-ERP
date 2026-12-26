import { useQuery } from "@tanstack/react-query";
import * as z from "zod";
import type { QueryValues } from "@/lib/api-client";
import { addDecimals, today } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { getPage } from "@/lib/resource";
import { api } from "@/lib/session";

// The API has no endpoint for a dashboard. Every figure here comes from the lists that the modules use.

const saleSchema = z.object({
  id: z.string(),
  /** Null for a draft. */
  invoiceNumber: z.string().nullable(),
  invoiceDate: z.string(),
  customerName: z.string(),
  grandTotal: z.string(),
  status: z.string(),
});
const purchaseSchema = z.object({
  id: z.string(),
  purchaseNumber: z.string().nullable(),
  purchaseDate: z.string(),
  supplierName: z.string(),
  /** Absent for users who may not see costs. */
  grandTotal: z.string().optional(),
  status: z.string(),
});
const paymentSchema = z.object({
  id: z.string(),
  paymentNumber: z.string(),
  paymentDate: z.string(),
  party: z.object({ name: z.string() }),
  paymentMethod: z.object({ name: z.string() }),
  /** Absent for payments of suppliers, for users who may not see costs. */
  amount: z.string().optional(),
  status: z.string(),
});
const stockSchema = z.object({
  productId: z.string(),
  productCode: z.string(),
  name: z.string(),
  unit: z.string(),
  availableQuantity: z.string(),
  minimumStockLevel: z.string().nullable(),
  availability: z.string(),
});
const batchSchema = z.object({
  id: z.string(),
  batchNumber: z.string(),
  expiryDate: z.string().nullable(),
  quantity: z.string(),
  status: z.string(),
  product: z.object({ id: z.string(), name: z.string(), unit: z.string() }),
});
const outstandingSchema = z.object({ dueAmount: z.string(), creditAmount: z.string() });

const ROWS = 5;
export const EXPIRY_DAYS = 90;

function useLatest<Row>(path: string, row: z.ZodType<Row>, query: QueryValues = {}) {
  return useQuery({
    queryKey: [path, "latest", query],
    queryFn: ({ signal }) => getPage(path, row, { ...query, page: 1, pageSize: ROWS }, signal),
  });
}

export const useRecentSales = () => useLatest("/sales", saleSchema);
export const useRecentPurchases = () => useLatest("/purchase-bills", purchaseSchema);
export const useRecentPayments = (paymentType: "CUSTOMER_RECEIPT" | "SUPPLIER_PAYMENT") =>
  useLatest("/payments", paymentSchema, { paymentType });
export const useLowStock = () => useLatest("/inventory/low-stock", stockSchema);
export const useExpiring = () => useLatest("/inventory/expiry", batchSchema, { withinDays: EXPIRY_DAYS });

const count = async (path: string, query: QueryValues, signal: AbortSignal) =>
  (await getPage(path, z.unknown(), { ...query, page: 1, pageSize: 1 }, signal)).total;

export const useCount = (path: string) =>
  useQuery({ queryKey: [path, "count"], queryFn: ({ signal }) => count(path, {}, signal) });

/** How many products have stock that can be sold. */
export const useProductsInStock = () =>
  useQuery({
    queryKey: ["/inventory", "in-stock"],
    queryFn: async ({ signal }) => {
      const [enough, low] = await Promise.all(
        ["IN_STOCK", "LOW_STOCK"].map((availability) => count("/inventory/stock-status", { availability }, signal)),
      );
      return (enough ?? 0) + (low ?? 0);
    },
  });

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/** Every record of a list, for a sum that the API does not offer. */
async function getAll<Row>(path: string, row: z.ZodType<Row>, query: QueryValues, signal: AbortSignal) {
  const rows: Row[] = [];
  for (let page = 1; ; page++) {
    const next = await getPage(path, row, { ...query, page, pageSize: PAGE_SIZE }, signal);
    rows.push(...next.rows);
    if (page * PAGE_SIZE >= next.total) return { rows, total: next.total, isComplete: true };
    if (page === MAX_PAGES) return { rows, total: next.total, isComplete: false };
  }
}

/** What customers owe, or what is owed to suppliers. */
export const useOutstanding = (kind: "customers" | "suppliers") => {
  const path = `/outstanding/${kind}`;
  return useQuery({
    queryKey: [path, "sum"],
    queryFn: async ({ signal }) => {
      const { rows, isComplete } = await getAll(path, outstandingSchema, {}, signal);
      return {
        due: addDecimals(rows.map(({ dueAmount }) => dueAmount)),
        credit: addDecimals(rows.map(({ creditAmount }) => creditAmount)),
        isComplete,
      };
    },
  });
};

/** Today in the time zone of the business, or in that of the device for users who may not see the settings. */
function useToday(): string | undefined {
  const canViewSettings = useCan()("settings:view");
  const { data, isPending } = useQuery({
    queryKey: ["/business/settings", "timezone"],
    queryFn: async ({ signal }) =>
      (await api.get("/business/settings", z.object({ timezone: z.string() }), { signal })).data.timezone,
    enabled: canViewSettings,
  });
  return canViewSettings && isPending ? undefined : today(data);
}

function useTodaysTotal<Row extends { grandTotal?: string }>(path: string, row: z.ZodType<Row>) {
  const date = useToday();
  return useQuery({
    queryKey: [path, "total", date],
    queryFn: async ({ signal }) => {
      const query = { status: "CONFIRMED", dateFrom: date, dateTo: date };
      const { rows, total, isComplete } = await getAll(path, row, query, signal);
      const amounts = rows.flatMap(({ grandTotal }) => grandTotal ?? []);
      // Without the permission for costs there are no amounts, which is not a sum of zero.
      const amount = amounts.length === rows.length ? addDecimals(amounts) : undefined;
      return { count: total, amount, isComplete };
    },
    enabled: date !== undefined,
  });
}

export const useTodaysSales = () => useTodaysTotal("/sales", saleSchema);
export const useTodaysPurchases = () => useTodaysTotal("/purchase-bills", purchaseSchema);
