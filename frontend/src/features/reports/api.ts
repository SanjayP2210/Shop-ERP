import { type UseQueryResult, useQueries, useQuery } from "@tanstack/react-query";
import * as z from "zod";
import { PAYMENT_TYPES } from "@/features/accounting";
import { ApiError, type QueryValues } from "@/lib/api-client";
import { getPage } from "@/lib/resource";
import { type WholeList, forEachOf, getWholeList, readTogether } from "@/lib/whole-list";
import type { Period } from "./period";
import { totalOf } from "./totals";

// The API has no endpoint for reports. It adds up expenses and the value of stock itself. For everything else, all
// records of the period are read, and their exact amounts are added up here.

/** What a page shows once it is complete. */
export interface Report<Data> {
  /** Undefined while it is read, and if there is too much to read. */
  data: Data | undefined;
  /** How many records there are, if they are too many to read. */
  tooMany?: number;
  error: unknown;
  /** When it was read. */
  readAt: number;
  isReading: boolean;
  readAgain: () => void;
}

interface Row {
  id: string;
}
interface Source<Item extends Row> {
  path: string;
  row: z.ZodType<Item>;
  /** Without a page. */
  query: QueryValues;
}
type RowsOf<Wanted> = Wanted extends Source<infer Item> ? Item[] : undefined;

const listQuery = <Item extends Row>({ path, row, query }: Source<Item>) => ({
  queryKey: [path, "report", query],
  queryFn: ({ signal }: { signal: AbortSignal }) => getWholeList(path, row, query, signal),
  // That can be many requests, too many for every time the user comes back to the window.
  refetchOnWindowFocus: false,
});

/**
 * Whole lists, or nothing: a report without some of its records would look right and be wrong.
 *
 * @param sources What to read, or undefined for what the user may not see.
 */
export function useReport<Sources extends Record<string, Source<Row> | undefined>>(
  sources: Sources,
): Report<{ [Name in keyof Sources]: RowsOf<Sources[Name]> }> {
  const wanted = Object.entries(sources).flatMap(([name, source]) => (source ? [{ name, source }] : []));
  const results = useQueries({ queries: wanted.map(({ source }) => listQuery(source)) });
  const lists = results.map(({ data }) => data?.rows);
  const isComplete = lists.every((rows) => rows !== undefined);
  const tooLong = results.flatMap(({ data }) => (data && !data.rows ? [data.total] : []));
  return {
    data: isComplete
      ? (Object.fromEntries(wanted.map(({ name }, index) => [name, lists[index]])) as {
          [Name in keyof Sources]: RowsOf<Sources[Name]>;
        })
      : undefined,
    tooMany: tooLong.length > 0 ? tooLong.reduce((count, total) => count + total) : undefined,
    error: results.find(({ error }) => error)?.error,
    readAt: Math.min(...results.map(({ dataUpdatedAt }) => dataUpdatedAt)),
    isReading: results.some(({ isFetching }) => isFetching),
    readAgain: () => results.forEach(({ refetch }) => void refetch()),
  };
}

const amounts = {
  taxableAmount: z.string(),
  cgstAmount: z.string(),
  sgstAmount: z.string(),
  igstAmount: z.string(),
  totalTax: z.string(),
  roundOff: z.string(),
  grandTotal: z.string(),
};

/** A confirmed bill, or what takes a part of one back. The amounts of both are positive. */
export interface Entry extends Record<keyof typeof amounts, string> {
  id: string;
  number: string;
  date: string;
  partyId: string;
  /** As it was on the day of the document. */
  partyName: string;
  /** Undefined if the API does not send it, and null if the party has none. */
  gstin?: string | null;
  /** On the bill of a supplier. */
  supplierNumber?: string;
  /** Of the bill that a return takes back. */
  againstBill?: string | null;
  /** The day on which a purchase bill was last corrected. It still counts on its own date. */
  modifiedDate?: string | null;
}

const saleRow = z
  .object({
    ...amounts,
    id: z.string(),
    invoiceNumber: z.string(),
    invoiceDate: z.string(),
    customerId: z.string(),
    customerName: z.string(),
    customerGstin: z.string().nullable(),
  })
  .transform(({ invoiceNumber, invoiceDate, customerId, customerName, customerGstin, ...rest }): Entry => ({
    ...rest,
    number: invoiceNumber,
    date: invoiceDate,
    partyId: customerId,
    partyName: customerName,
    gstin: customerGstin,
  }));
const salesReturnRow = z
  .object({
    ...amounts,
    id: z.string(),
    returnNumber: z.string(),
    returnDate: z.string(),
    customerId: z.string(),
    sale: z.object({
      invoiceNumber: z.string().nullable(),
      customerName: z.string(),
      customerGstin: z.string().nullable(),
    }),
  })
  .transform(({ returnNumber, returnDate, customerId, sale, ...rest }): Entry => ({
    ...rest,
    number: returnNumber,
    date: returnDate,
    partyId: customerId,
    partyName: sale.customerName,
    gstin: sale.customerGstin,
    againstBill: sale.invoiceNumber,
  }));
const purchaseRow = z
  .object({
    ...amounts,
    id: z.string(),
    purchaseNumber: z.string(),
    purchaseDate: z.string(),
    supplierInvoiceNumber: z.string(),
    modifiedBillDate: z.string().nullable(),
    supplierId: z.string(),
    supplierName: z.string(),
    supplierGstin: z.string().nullable(),
  })
  .transform(({ purchaseNumber, purchaseDate, supplierInvoiceNumber, modifiedBillDate, ...bill }): Entry => ({
    ...bill,
    number: purchaseNumber,
    date: purchaseDate,
    partyId: bill.supplierId,
    partyName: bill.supplierName,
    gstin: bill.supplierGstin,
    supplierNumber: supplierInvoiceNumber,
    modifiedDate: modifiedBillDate,
  }));
const purchaseReturnRow = z
  .object({
    ...amounts,
    id: z.string(),
    returnNumber: z.string(),
    returnDate: z.string(),
    supplierId: z.string(),
    purchase: z.object({ purchaseNumber: z.string().nullable(), supplierName: z.string() }),
  })
  .transform(({ returnNumber, returnDate, supplierId, purchase, ...rest }): Entry => ({
    ...rest,
    number: returnNumber,
    date: returnDate,
    partyId: supplierId,
    partyName: purchase.supplierName,
    againstBill: purchase.purchaseNumber,
  }));

// The order in which documents were entered does not change, so that no record moves to another page meanwhile.
const documents = ({ from, to }: Period): QueryValues => ({
  status: "CONFIRMED",
  dateFrom: from,
  dateTo: to,
  sortBy: "createdAt",
  sortOrder: "asc",
});

export const salesBills = (period: Period, customerId?: string): Source<Entry> => ({
  path: "/sales",
  row: saleRow,
  query: { ...documents(period), customerId },
});
export const salesReturns = (period: Period, customerId?: string): Source<Entry> => ({
  path: "/sales-returns",
  row: salesReturnRow,
  query: { ...documents(period), customerId },
});
export const purchaseBills = (period: Period, supplierId?: string): Source<Entry> => ({
  path: "/purchase-bills",
  row: purchaseRow,
  query: { ...documents(period), supplierId },
});
export const purchaseReturns = (period: Period, supplierId?: string): Source<Entry> => ({
  path: "/purchase-returns",
  row: purchaseReturnRow,
  query: { ...documents(period), supplierId },
});

const named = z.object({ id: z.string(), name: z.string() });

const paymentRow = z.object({
  id: z.string(),
  paymentType: z.enum(PAYMENT_TYPES),
  paymentDate: z.string(),
  /** Absent for money of suppliers, for users who may not see costs. */
  amount: z.string().optional(),
  paymentMethod: named,
  financialAccount: named.nullable(),
});
export type PaymentRow = z.infer<typeof paymentRow>;

export const payments = ({ from, to }: Period): Source<PaymentRow> => ({
  path: "/payments",
  row: paymentRow,
  query: { status: "POSTED", dateFrom: from, dateTo: to, sortOrder: "asc" },
});

const expenseRow = z.object({
  id: z.string(),
  /** The day of payment. */
  expenseDate: z.string(),
  category: named,
  paymentMethod: named,
  amount: z.string(),
  /** This and the taxes are null without GST. */
  taxableAmount: z.string().nullable(),
  cgstAmount: z.string().nullable(),
  sgstAmount: z.string().nullable(),
  igstAmount: z.string().nullable(),
});
export type ExpenseRow = z.infer<typeof expenseRow>;

const expenses = (query: QueryValues): Source<ExpenseRow> => ({
  path: "/expenses",
  row: expenseRow,
  query: { status: "POSTED", ...query, sortOrder: "asc" },
});
const paidExpenses = ({ from, to }: Period) =>
  expenses({ expenseDateFrom: from, expenseDateTo: to, sortBy: "expenseDate" });
/** Those with a bill of these dates, on which the GST depends. */
export const billedExpenses = ({ from, to }: Period) =>
  expenses({ billDateFrom: from, billDateTo: to, sortBy: "billDate" });

const reportOf = <Data>({ data, error, dataUpdatedAt, isFetching, refetch }: UseQueryResult<Data>): Report<Data> => ({
  data,
  error,
  readAt: dataUpdatedAt,
  isReading: isFetching,
  readAgain: () => void refetch(),
});

/** Reads what the API says about a list besides its length. */
function metaOf<T>(meta: unknown, schema: z.ZodType<T>): T {
  const { data } = schema.safeParse(meta);
  if (data === undefined) throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent a list without its total.");
  return data;
}

export interface Expenses {
  /** Undefined if there are too many to divide the total. */
  rows: ExpenseRow[] | undefined;
  count: number;
  /** As the API adds it up, over all of them. */
  amount: string;
}

function toExpenses({ rows, total, meta }: WholeList<ExpenseRow>): Expenses {
  const { amount } = metaOf(meta, z.object({ amount: z.string() }));
  if (rows && !totalOf(rows, (row) => row.amount).equals(amount)) {
    throw new ApiError(0, "UNEXPECTED_RESPONSE", "The expenses do not add up to the total of the server. Try again.");
  }
  return { rows, count: total, amount };
}

export const useExpenses = (period: Period): Report<Expenses> =>
  reportOf(useQuery({ ...listQuery(paidExpenses(period)), select: toExpenses }));

export interface StockValue {
  /** Of everything in stock, as the API adds it up. */
  value: string;
  products: number;
  /** Undefined if there are too many to ask for the value of each. */
  categories: { id: string; name: string; value: string; products: number }[] | undefined;
}

/** Each takes one request, because the list of values does not name the categories. */
const MOST_CATEGORIES = 200;

export const useStockValue = () =>
  reportOf(
    useQuery({
      queryKey: ["/inventory", "report"],
      queryFn: ({ signal }) => {
        const valueOf = async (categoryId?: string) => {
          const query = { categoryId, page: 1, pageSize: 1 };
          const { total, meta } = await getPage("/inventory/valuation", z.unknown(), query, signal);
          return { value: metaOf(meta, z.object({ totalValue: z.string() })).totalValue, products: total };
        };
        return readTogether(async (): Promise<StockValue | undefined> => {
          const [all, { rows }] = await Promise.all([
            valueOf(),
            getWholeList("/product-categories", named, { sortBy: "name", sortOrder: "asc" }, signal),
          ]);
          if (!rows || rows.length > MOST_CATEGORIES) return { ...all, categories: undefined };
          const categories = await forEachOf(rows, async ({ id, name }) => ({ id, name, ...(await valueOf(id)) }));
          const isWhole =
            totalOf(categories, ({ value }) => value).equals(all.value) &&
            categories.reduce((count, { products }) => count + products, 0) === all.products;
          return isWhole ? { ...all, categories } : undefined;
        });
      },
      // What the stock is worth changes with every sale.
      staleTime: 0,
      refetchOnWindowFocus: false,
    }),
  );
