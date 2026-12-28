import { useState } from "react";
import { useToday } from "@/lib/business";
import { PRESETS } from "@/lib/periods";
import { DateRangeFilter } from "./date-range-filter";
import { SimpleSelect } from "./simple-select";
import { EmptyState } from "./states";

const ALL = { value: "all", label: "All dates" };
const CUSTOM = { value: "custom", label: "Custom date range" };

interface Dates {
  dateFrom?: string;
  dateTo?: string;
}

/** The days of a report: a usual period with one click, or any two dates. */
export function PeriodFilter({
  from,
  to,
  onChange,
  isOptional = false,
}: {
  from: string | undefined;
  to: string | undefined;
  /** Gets only the dates that change. Without a value, a date is taken away, which happens only if they are optional. */
  onChange: (dates: Dates) => void;
  /** Whether the report can be about all dates. */
  isOptional?: boolean;
}) {
  const today = useToday();
  const [choice, setChoice] = useState<{ value: string } & Dates>();
  const matching = PRESETS.filter(({ periodOf }) => {
    const period = today && periodOf(today);
    return period && period.from === from && period.to === to;
  }).map(({ value }) => value);
  // On the seventh of a month, "Last 7 days" and "This month" are the same days. What was clicked decides, or else the
  // last one, which says more.
  const isChosen =
    choice?.dateFrom === from &&
    choice?.dateTo === to &&
    (choice?.value === CUSTOM.value || matching.includes(choice?.value ?? ""));
  const isAll = from === undefined && to === undefined;
  const value = isChosen && choice ? choice.value : isAll ? ALL.value : (matching.at(-1) ?? CUSTOM.value);

  const choose = (next: string) => {
    if (next === CUSTOM.value) return setChoice({ value: next, dateFrom: from, dateTo: to });
    const period = today && PRESETS.find((preset) => preset.value === next)?.periodOf(today);
    const dates = period ? { dateFrom: period.from, dateTo: period.to } : { dateFrom: undefined, dateTo: undefined };
    setChoice({ value: next, ...dates });
    onChange(dates);
  };
  return (
    <>
      <SimpleSelect
        label="Period"
        className="bg-card"
        disabled={today === undefined}
        value={value}
        onChange={choose}
        options={[...(isOptional ? [ALL] : []), ...PRESETS, CUSTOM]}
      />
      {/* A date is empty while it is typed. A report that needs dates keeps the last complete one. */}
      <DateRangeFilter
        from={from}
        to={to}
        onChange={(name, date) => (isOptional || date !== undefined) && onChange({ [name]: date })}
      />
    </>
  );
}

/** Instead of a report whose first day is after the last one. Nothing is requested for such dates. */
export const ReversedDates = () => (
  <EmptyState title="These dates are the wrong way round">
    Choose a first day that is not after the last one.
  </EmptyState>
);
