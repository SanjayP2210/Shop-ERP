import { useState } from "react";
import { Combobox } from "@/components/shared/combobox";
import { ApiError } from "@/lib/api-client";
import type { RecordStatus, Resource } from "@/lib/resource";
import { useDebounced } from "@/lib/use-debounced";

interface Named {
  id: string;
  name: string;
}

/** Chooses a category, brand or unit. The server searches, because a list can be longer than one page. */
export function RecordSelect<Row extends Named>({
  resource,
  value,
  selectedLabel,
  status,
  ...combobox
}: {
  resource: Pick<Resource<Row, Row, object>, "useList" | "useDetails">;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The name of the current value, if the caller knows it. */
  selectedLabel?: string;
  /** Leaves out others. New references must be active. */
  status?: RecordStatus;
  noneLabel?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Named>();
  const search = useDebounced(text.trim());
  const { data, error } = resource.useList({
    search,
    status,
    page: 1,
    pageSize: 100,
    sortBy: "name",
    sortOrder: "asc",
  });
  const known = selectedLabel ?? (chosen?.id === value ? chosen.name : undefined);
  const isMissing = value !== "" && !known && data !== undefined && !data.rows.some(({ id }) => id === value);
  const { data: missing } = resource.useDetails(value, { enabled: isMissing });

  return (
    <Combobox
      {...combobox}
      value={value}
      onChange={(id, option) => {
        setChosen(option && { id, name: option.label });
        combobox.onChange(id);
      }}
      selectedLabel={known ?? missing?.name}
      options={data?.rows.map(({ id, name }) => ({ value: id, label: name })) ?? []}
      search={{ text, onChange: setText }}
      message={
        error
          ? error instanceof ApiError
            ? error.message
            : "This could not be loaded."
          : data
            ? undefined
            : "Loading…"
      }
    />
  );
}
