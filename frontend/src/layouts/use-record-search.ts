import { useQueries, useQuery } from "@tanstack/react-query";
import { ClipboardList, type LucideIcon, Package, ReceiptText, Truck, Users } from "lucide-react";
import * as z from "zod";
import { formatDate, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { type Requirement, isAllowed, useMembership } from "@/lib/permissions";
import { getPage } from "@/lib/resource";
import { useDebounced } from "@/lib/use-debounced";

// The API has no search across modules, so this asks the same lists as the pages do. Each list is limited to the
// selected business and refuses users without its permission; asking only the allowed ones avoids refusals.

export interface FoundRecord {
  id: string;
  title: string;
  detail: string;
  to: string;
}

interface Kind {
  heading: string;
  icon: LucideIcon;
  /** Of the list in the API. */
  path: string;
  /** Of the list in the application, which can show all that fit. */
  list: string;
  require: Requirement;
  find: (search: string, signal: AbortSignal) => Promise<FoundRecord[]>;
}

const ROWS = 4;
const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

function kind<Row extends { id: string }>(
  { path, list, ...rest }: Omit<Kind, "find">,
  row: z.ZodType<Row>,
  describe: (row: Row) => Pick<FoundRecord, "title" | "detail">,
): Kind {
  return {
    path,
    list,
    ...rest,
    find: async (search, signal) => {
      const { rows } = await getPage(path, row, { search, page: 1, pageSize: ROWS }, signal);
      return rows.map((each) => ({ id: each.id, to: `${list}/${each.id}`, ...describe(each) }));
    },
  };
}

const party = { id: z.string(), name: z.string(), phone: z.string().nullish(), city: z.string().nullish() };

const KINDS: readonly Kind[] = [
  kind(
    { heading: "Products", icon: Package, path: "/products", list: "/products", require: ["products:view"] },
    // The purchase price is not read here, so it cannot be shown to anybody.
    z.object({ id: z.string(), name: z.string(), productCode: z.string(), sellingPrice: z.string() }),
    ({ name, productCode, sellingPrice }) => ({
      title: name,
      detail: join(productCode, formatUnitPrice(sellingPrice)),
    }),
  ),
  kind(
    { heading: "Customers", icon: Users, path: "/customers", list: "/customers", require: ["customers:view"] },
    z.object({ ...party, customerCode: z.string() }),
    ({ name, customerCode, phone, city }) => ({ title: name, detail: join(customerCode, phone, city) }),
  ),
  kind(
    { heading: "Suppliers", icon: Truck, path: "/suppliers", list: "/suppliers", require: ["suppliers:view"] },
    z.object({ ...party, supplierCode: z.string() }),
    ({ name, supplierCode, phone, city }) => ({ title: name, detail: join(supplierCode, phone, city) }),
  ),
  kind(
    { heading: "Sales bills", icon: ReceiptText, path: "/sales", list: "/sales-bills", require: ["sales:view"] },
    z.object({
      id: z.string(),
      invoiceNumber: z.string().nullable(),
      invoiceDate: z.string(),
      customerName: z.string(),
      grandTotal: z.string(),
    }),
    ({ invoiceNumber, invoiceDate, customerName, grandTotal }) => ({
      title: invoiceNumber ?? "Draft sales bill",
      detail: join(customerName, formatDate(invoiceDate), formatMoney(grandTotal)),
    }),
  ),
  kind(
    {
      heading: "Purchase bills",
      icon: ClipboardList,
      path: "/purchase-bills",
      list: "/purchase-bills",
      require: ["purchases:view"],
    },
    z.object({
      id: z.string(),
      purchaseNumber: z.string().nullable(),
      purchaseDate: z.string(),
      supplierName: z.string(),
      /** Absent for users who may not see costs. */
      grandTotal: z.string().optional(),
    }),
    ({ purchaseNumber, purchaseDate, supplierName, grandTotal }) => ({
      title: purchaseNumber ?? "Draft purchase bill",
      detail: join(supplierName, formatDate(purchaseDate), grandTotal && formatMoney(grandTotal)),
    }),
  ),
];

const stockSchema = z.object({ productId: z.string(), availableQuantity: z.string(), unit: z.string() });

/** What can be sold of the products found, by their ID. */
function useStockOf(search: string, enabled: boolean) {
  const { data } = useQuery({
    queryKey: ["/inventory/stock-status", "search", search],
    queryFn: async ({ signal }) => {
      const query = { search, page: 1, pageSize: 25 };
      const { rows } = await getPage("/inventory/stock-status", stockSchema, query, signal);
      return new Map(
        rows.map((row) => [row.productId, `${formatQuantity(row.availableQuantity)} ${row.unit} available`]),
      );
    },
    enabled,
  });
  return data;
}

const MIN_LENGTH = 2;

/** Records with a text in them, while the search is open. */
export function useRecordSearch(text: string) {
  const granted = useMembership()?.permissions ?? [];
  const wanted = text.trim();
  const search = useDebounced(wanted);
  const isLongEnough = wanted.length >= MIN_LENGTH;
  const isAsked = isLongEnough && search.length >= MIN_LENGTH;
  const kinds = KINDS.filter(({ require }) => isAllowed(granted, require));
  const queries = useQueries({
    queries: kinds.map(({ path, find }) => ({
      queryKey: [path, "search", search],
      queryFn: ({ signal }: { signal: AbortSignal }) => find(search, signal),
      enabled: isAsked,
    })),
  });
  const stock = useStockOf(search, isAsked && isAllowed(granted, ["inventory:view", "products:view"]));
  const isSearching = isLongEnough && (search !== wanted || queries.some(({ isPending }) => isPending));
  return {
    kinds,
    isSearching,
    /** Lists that did not answer. What they have is unknown, which is not the same as nothing. */
    failed: isAsked ? kinds.filter((_, index) => queries[index]?.isError).map(({ heading }) => heading) : [],
    groups:
      isSearching || !isAsked
        ? []
        : kinds.flatMap(({ heading, icon, path }, index) => {
            const records = queries[index]?.data ?? [];
            if (records.length === 0) return [];
            const withStock =
              path === "/products" && stock
                ? records.map((each) => ({ ...each, detail: join(each.detail, stock.get(each.id)) }))
                : records;
            return [{ heading, icon, records: withStock }];
          }),
  };
}
