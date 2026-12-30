import type { LucideIcon } from "lucide-react";
import { type Ref, useState } from "react";
import { Combobox } from "./combobox";
import { ApiError } from "@/lib/api-client";
import type { RecordStatus, Resource } from "@/lib/resource";
import { useDebounced } from "@/lib/use-debounced";

interface Named {
  id: string;
  name: string;
}

/** Chooses a record of master data. The server searches, because a list can be longer than one page. */
export function RecordSelect<Row extends Named>({
  resource,
  value,
  selectedLabel,
  status,
  describe,
  onChange,
  ...combobox
}: {
  resource: Pick<Resource<Row, Row, object>, "useList" | "useDetails">;
  label: string;
  value: string;
  onChange: (value: string, row?: Row) => void;
  /** The name of the current value, if the caller knows it. */
  selectedLabel?: string;
  /** Leaves out others. New references must be active. */
  status?: RecordStatus;
  /** What tells apart records with similar names. */
  describe?: (row: Row) => string;
  triggerRef?: Ref<HTMLButtonElement>;
  keepFocus?: boolean;
  noneLabel?: string;
  placeholder?: string;
  onAdd?: { label: string; onSelect: (text: string) => void };
  className?: string;
  icon?: LucideIcon;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Named>();
  const search = useDebounced(text.trim());
  const { data, error, isPlaceholderData } = resource.useList({
    search,
    status,
    page: 1,
    pageSize: 100,
    sortBy: "name",
    sortOrder: "asc",
  });
  // The rows still belong to the text before. Enter would choose the wrong one, for example after a barcode scan.
  const isSearching = text.trim() !== search || isPlaceholderData;
  const known = selectedLabel ?? (chosen?.id === value ? chosen.name : undefined);
  const isMissing = value !== "" && !known && data !== undefined && !data.rows.some(({ id }) => id === value);
  const { data: missing } = resource.useDetails(value, { enabled: isMissing });

  return (
    <Combobox
      {...combobox}
      value={value}
      onChange={(id, option) => {
        setChosen(option && { id, name: option.label });
        onChange(
          id,
          data?.rows.find((row) => row.id === id),
        );
      }}
      selectedLabel={known ?? missing?.name}
      options={data?.rows.map((row) => ({ value: row.id, label: row.name, detail: describe?.(row) })) ?? []}
      search={{ text, onChange: setText }}
      message={
        error
          ? error instanceof ApiError
            ? error.message
            : "This could not be loaded."
          : !data
            ? "Loading…"
            : isSearching
              ? "Searching…"
              : undefined
      }
    />
  );
}
