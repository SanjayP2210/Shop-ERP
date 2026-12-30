import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import { ApiError, type QueryValues } from "@/lib/api-client";
import { createDocuments, documentFields } from "@/lib/documents";
import { type Page, getCount, getPage, recordStatus, refresh, withoutEmpty } from "@/lib/resource";
import { api } from "@/lib/session";
import type { AdjustmentInput, BatchInput } from "./schemas";

/** The API has no setting for near expiry, so every request says how many days count. */
export const EXPIRY_DAYS = 90;

/** Rows of lists of products are named by the product. */
const byProduct = <Row extends { productId: string }>(row: Row) => ({ ...row, id: row.productId });
const productFields = { productId: z.string(), productCode: z.string(), name: z.string(), unit: z.string() };

const stockSchema = z
  .object({
    ...productFields,
    status: recordStatus,
    trackBatches: z.boolean(),
    quantity: z.string(),
    expiredQuantity: z.string(),
    availableQuantity: z.string(),
    nearExpiryQuantity: z.string().nullable(),
    minimumStockLevel: z.string().nullable(),
    availability: z.enum(["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]),
    batches: z.array(
      z.object({ id: z.string(), batchNumber: z.string(), expiryDate: z.string().nullable(), quantity: z.string() }),
    ),
  })
  .transform(byProduct);
const reorderSchema = z
  .object({
    ...productFields,
    availableQuantity: z.string(),
    minimumStockLevel: z.string(),
    shortageQuantity: z.string(),
  })
  .transform(byProduct);
const valueSchema = z
  .object({ ...productFields, quantity: z.string(), averageCost: z.string(), stockValue: z.string() })
  .transform(byProduct);
const batchSchema = z.object({
  id: z.string(),
  batchNumber: z.string(),
  expiryDate: z.string().nullable(),
  quantity: z.string(),
  mrp: z.string().nullable(),
  status: z.enum(["AVAILABLE", "NEAR_EXPIRY", "EXPIRED", "DEPLETED"]),
  daysToExpiry: z.number().nullable(),
  product: z.object({ id: z.string(), productCode: z.string(), name: z.string(), unit: z.string() }),
});
const movementSchema = z.object({
  id: z.string(),
  movementType: z.enum([
    "OPENING_STOCK",
    "PURCHASE",
    "PURCHASE_CORRECTION",
    "SALE",
    "PURCHASE_RETURN",
    "SALES_RETURN",
    "ADJUSTMENT",
    "REVERSAL",
  ]),
  movementDate: z.string(),
  quantity: z.string(),
  newQuantity: z.string(),
  batch: z.object({ id: z.string(), batchNumber: z.string() }).nullable(),
  source: z.object({ type: z.string(), id: z.string(), number: z.string().nullable() }).nullable(),
  /** Whom the document names. Null if it names nobody, or if the user may not see it. */
  party: z.object({ kind: z.enum(["customer", "supplier"]), name: z.string() }).nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
  /** Absent for users who may not see costs. */
  unitCost: z.string().optional(),
  averageCost: z.string().optional(),
});

const stockDetailsSchema = z.object({
  productId: z.string(),
  productCode: z.string(),
  name: z.string(),
  unit: z.string(),
  manufacturer: z.string().nullable(),
  hsnCode: z.string().nullable(),
  gstRate: z.string(),
  trackBatches: z.boolean(),
  lots: z.array(
    z.object({
      batchId: z.string().nullable(),
      batchNumber: z.string().nullable(),
      expiryDate: z.string().nullable(),
      quantity: z.string(),
      mrp: z.string().nullable(),
      /** Absent for users who may not see costs. */
      purchaseRate: z.string().nullable().optional(),
    }),
  ),
  totalLots: z.number(),
});
export type StockDetails = z.infer<typeof stockDetailsSchema>;

export type Stock = z.infer<typeof stockSchema>;
export type ReorderLine = z.infer<typeof reorderSchema>;
export type StockValue = z.infer<typeof valueSchema>;
export type Batch = z.infer<typeof batchSchema>;
export type Movement = z.infer<typeof movementSchema>;

function useStockList<Row>(path: string, row: z.ZodType<Row>, query: QueryValues, enabled = true) {
  return useQuery({
    queryKey: [path, "list", query],
    queryFn: ({ signal }) => getPage(path, row, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export const STOCK = "/inventory/stock-status";
const VALUATION = "/inventory/valuation";
const BATCHES = "/inventory/batches";

export const useStock = (query: QueryValues) => useStockList(STOCK, stockSchema, query);
export const useReorder = (query: QueryValues) => useStockList("/inventory/reorder", reorderSchema, query);
export const useValuation = (query: QueryValues) => useStockList(VALUATION, valueSchema, query);
export const useBatches = (query: QueryValues, enabled = true) => useStockList(BATCHES, batchSchema, query, enabled);

/** The value of everything that a page of the valuation belongs to, which the API adds up. */
export function totalValue(page: Page<StockValue> | undefined): string | undefined {
  return z.object({ totalValue: z.string() }).safeParse(page?.meta).data?.totalValue;
}

export const useBatch = (id: string) =>
  useQuery({
    queryKey: [BATCHES, "details", id],
    queryFn: async ({ signal }) => (await api.get(`${BATCHES}/${id}`, batchSchema, { signal })).data,
    enabled: id !== "",
  });

/** @param batchId Only this batch. All batches with stock if left out. */
export const useStockDetails = (productId: string, batchId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ["/inventory/details", productId, batchId],
    queryFn: async ({ signal }) => {
      const path = `/inventory/products/${productId}/details`;
      return (await api.get(path, stockDetailsSchema, { query: { batchId }, signal })).data;
    },
    enabled,
  });

export const useMovements = (productId: string, query: QueryValues) =>
  useQuery({
    queryKey: ["/inventory/movements", productId, query],
    queryFn: ({ signal }) => getPage(`/inventory/products/${productId}/movements`, movementSchema, query, signal),
    // Never those of another product.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === productId ? keepPreviousData(previous) : undefined,
  });

/** How many active products can be sold. */
export const useProductsInStock = () =>
  useQuery({
    queryKey: [STOCK, "in-stock"],
    queryFn: async ({ signal }) => {
      const [enough = 0, low = 0] = await Promise.all(
        ["IN_STOCK", "LOW_STOCK"].map((availability) => getCount(STOCK, { status: "ACTIVE", availability }, signal)),
      );
      return enough + low;
    },
  });

interface ProductName {
  id: string;
  name: string;
  code: string;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/**
 * The row of one product in a list. The API has no endpoint for it, only a search for part of the name or code.
 * Null if the list does not have the product.
 */
async function findProduct<Row extends { productId: string }>(
  path: string,
  row: z.ZodType<Row>,
  { id, name, code }: ProductName,
  signal: AbortSignal,
): Promise<Row | null> {
  // The longer text is part of fewer names.
  const query = { search: name.length < code.length ? code : name, pageSize: PAGE_SIZE };
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { rows, total } = await getPage(path, row, { ...query, page }, signal);
    const found = rows.find(({ productId }) => productId === id);
    if (found) return found;
    if (page * PAGE_SIZE >= total) return null;
  }
  throw new ApiError(0, "TOO_MANY_MATCHES", "Too many products have a similar name. Find it under Available stock.");
}

export const useProductStock = (product: ProductName | undefined) =>
  useQuery({
    queryKey: [STOCK, "product", product],
    queryFn: ({ signal }) => (product ? findProduct(STOCK, stockSchema, product, signal) : null),
    enabled: product !== undefined,
  });

export const useProductValue = (product: ProductName) =>
  useQuery({
    queryKey: [VALUATION, "product", product],
    queryFn: ({ signal }) => findProduct(VALUATION, valueSchema, product, signal),
  });

export function useCreateBatch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: BatchInput & { productId: string }) => api.post(BATCHES, batchSchema, withoutEmpty(input)),
    onSuccess: () => refresh(client, [BATCHES]),
  });
}

const adjustmentSchema = z.object({
  ...documentFields,
  adjustmentNumber: z.string().nullable(),
  adjustmentType: z.enum(["ADJUSTMENT", "OPENING_STOCK"]),
  adjustmentDate: z.string(),
  product: z.object({
    id: z.string(),
    productCode: z.string(),
    name: z.string(),
    unit: z.object({ symbol: z.string() }),
  }),
  batch: z.object({ id: z.string(), batchNumber: z.string(), expiryDate: z.string().nullable() }).nullable(),
  /** The change of stock, negative for stock out. */
  quantity: z.string(),
  countedQuantity: z.string().nullable(),
  reason: z.enum(["COUNT_DIFFERENCE", "DAMAGED", "EXPIRED", "LOST", "OTHER"]).nullable(),
  /** Absent for users who may not see costs. */
  unitCost: z.string().nullable().optional(),
});
export type Adjustment = z.infer<typeof adjustmentSchema>;

export const adjustments = createDocuments<Adjustment, Adjustment, AdjustmentInput>({
  path: "/stock-adjustments",
  row: adjustmentSchema,
  details: adjustmentSchema,
  affects: ["/inventory"],
});
