import { useState } from "react";
import { Combobox } from "@/components/shared/combobox";
import { formatDate } from "@/lib/format";
import { useDebounced } from "@/lib/use-debounced";
import { bills } from "./api";

/** Finds the confirmed bill with which goods came. */
export function BillSelect({ id, onChange }: { id: string; onChange: (id: string) => void }) {
  const [text, setText] = useState("");
  const search = useDebounced(text.trim());
  const { data, error, isPlaceholderData } = bills.useList({
    search,
    status: "CONFIRMED",
    page: 1,
    pageSize: 50,
    sortBy: "purchaseDate",
    sortOrder: "desc",
  });
  return (
    <Combobox
      id={id}
      label="Purchase bill"
      placeholder="Search by bill number, invoice or supplier…"
      value=""
      onChange={onChange}
      search={{ text, onChange: setText }}
      message={
        error
          ? error.message
          : !data
            ? "Loading…"
            : text.trim() !== search || isPlaceholderData
              ? "Searching…"
              : undefined
      }
      options={
        data?.rows.map((bill) => ({
          value: bill.id,
          label: `${bill.purchaseNumber} · ${bill.supplierName}`,
          detail: `Invoice ${bill.supplierInvoiceNumber} · ${formatDate(bill.purchaseDate)}`,
        })) ?? []
      }
    />
  );
}
