import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isBusinessDate } from "@/lib/validation";

/** Applies a date once it is complete. While it is typed, the browser reports years like 0002. */
function DateFilter({
  label,
  value = "",
  onChange,
}: {
  label: string;
  value?: string;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="min-w-9 font-normal text-muted-foreground sm:min-w-0">
        {label}
      </Label>
      <Input
        id={id}
        type="date"
        className="w-40 bg-card md:w-36"
        value={text}
        onChange={({ target }) => {
          setText(target.value);
          if (target.value === "" || isBusinessDate(target.value)) onChange(target.value || undefined);
        }}
      />
    </div>
  );
}

/** The dates of documents, both included. */
export function DateRangeFilter({
  from,
  to,
  onChange,
}: {
  from: string | undefined;
  to: string | undefined;
  onChange: (name: "dateFrom" | "dateTo", value: string | undefined) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DateFilter label="From" value={from} onChange={(value) => onChange("dateFrom", value)} />
      <DateFilter label="To" value={to} onChange={(value) => onChange("dateTo", value)} />
    </div>
  );
}
