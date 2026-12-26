import { type Ref, useState } from "react";
import { Combobox } from "@/components/shared/combobox";
import { formatDate, formatQuantity } from "@/lib/format";
import { useDebounced } from "@/lib/use-debounced";
import { type Batch, EXPIRY_DAYS, useBatch, useBatches } from "./api";
import { BATCH_STATUS_OPTIONS } from "./labels";

/**
 * Chooses a batch of one product.
 *
 * @param sellable Offers only batches with stock that have not expired. Nothing is picked automatically.
 */
export function BatchSelect({
  productId,
  value,
  sellable = false,
  onChange,
  ...combobox
}: {
  productId: string;
  value: string;
  onChange: (id: string, batch?: Batch) => void;
  sellable?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  noneLabel?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [text, setText] = useState("");
  const search = useDebounced(text.trim());
  const inStock = sellable || undefined;
  const query = { productId, search, inStock, withinDays: EXPIRY_DAYS, page: 1, pageSize: 100 };
  const { data, error, isPlaceholderData } = useBatches(query, productId !== "");
  const { data: chosen } = useBatch(value);
  return (
    <Combobox
      {...combobox}
      label="Batch"
      value={value}
      selectedLabel={chosen?.batchNumber}
      onChange={(id) =>
        onChange(
          id,
          data?.rows.find((batch) => batch.id === id),
        )
      }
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
        data?.rows
          .filter(({ status }) => !sellable || status !== "EXPIRED")
          .map(({ id, batchNumber, quantity, product, expiryDate, status }) => ({
            value: id,
            label: batchNumber,
            detail: [
              `${formatQuantity(quantity)} ${product.unit}`,
              expiryDate && `expires ${formatDate(expiryDate)}`,
              BATCH_STATUS_OPTIONS.find((option) => option.value === status)?.label,
            ]
              .filter(Boolean)
              .join(" · "),
          })) ?? []
      }
    />
  );
}
