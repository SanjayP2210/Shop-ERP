import { useState } from "react";
import { Combobox } from "@/components/shared/combobox";
import { formatDate, formatMoney } from "@/lib/format";
import { useDebounced } from "@/lib/use-debounced";
import { type Sale, sales } from "./api";

/**
 * Finds a confirmed sales bill.
 *
 * @param toDispatch Only bills with goods that are still in the shop.
 */
export function SaleSelect({
  id,
  onChange,
  toDispatch = false,
}: {
  id: string;
  onChange: (id: string) => void;
  toDispatch?: boolean;
}) {
  const [text, setText] = useState("");
  const search = useDebounced(text.trim());
  const query = { search, status: "CONFIRMED", page: 1, pageSize: 50, sortBy: "invoiceDate", sortOrder: "desc" };
  // The API filters by one dispatch status at a time.
  const first = sales.useList({ ...query, dispatchStatus: toDispatch ? "PARTIALLY_DISPATCHED" : undefined });
  const second = sales.useList({ ...query, dispatchStatus: "PENDING" }, { enabled: toDispatch });
  const lists = toDispatch ? [first, second] : [first];
  const error = lists.find((list) => list.error)?.error;
  const rows: Sale[] = lists.flatMap((list) => list.data?.rows ?? []);
  const isLoading = lists.some((list) => !list.data);
  const isSearching = text.trim() !== search || lists.some((list) => list.isPlaceholderData);
  return (
    <Combobox
      id={id}
      label="Sales bill"
      placeholder="Search by bill number or customer…"
      value=""
      onChange={onChange}
      search={{ text, onChange: setText }}
      message={error ? error.message : isLoading ? "Loading…" : isSearching ? "Searching…" : undefined}
      options={rows.map((sale) => ({
        value: sale.id,
        label: `${sale.invoiceNumber} · ${sale.customerName}`,
        detail: [
          formatDate(sale.invoiceDate),
          formatMoney(sale.grandTotal),
          sale.dispatchStatus === "PARTIALLY_DISPATCHED" && "Partly dispatched",
        ]
          .filter(Boolean)
          .join(" · "),
      }))}
    />
  );
}
