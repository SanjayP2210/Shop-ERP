import { type ReactNode, useMemo } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { PeriodFilter, ReversedDates } from "@/components/shared/period-filter";
import { SimpleSelect } from "@/components/shared/simple-select";
import { LoadingSkeleton } from "@/components/shared/states";
import { useToday } from "@/lib/business";
import { isReversed } from "@/lib/periods";
import { PERIOD_FILTERS, type Interval, type Period, chosenPeriod, intervalFor } from "./period";
import { Panel } from "./report-parts";
import { REPORTS_CRUMB } from "./texts";

type Filters = Partial<Record<keyof typeof PERIOD_FILTERS, string>>;
interface Params {
  filters: Filters;
  setFilters: (values: Filters) => void;
}

const INTERVALS: readonly { value: Interval; label: string }[] = [
  { value: "day", label: "By day" },
  { value: "month", label: "By month" },
];

/**
 * A report on the days that the user chooses, and how its figures are divided.
 *
 * @param views How they can be divided, besides by day and by month. Missing if they are not divided at all.
 * @param children The report. It is not there while the days are not known or are the wrong way round.
 */
export function PeriodPage<View extends string = never>({
  title,
  description,
  params: { filters, setFilters },
  views,
  moreFilters,
  children,
}: {
  title: string;
  description: string;
  params: Params;
  views?: readonly { value: View; label: string }[];
  moreFilters?: ReactNode;
  children: (period: Period, view: View | Interval) => ReactNode;
}) {
  const today = useToday();
  const { dateFrom, dateTo } = filters;
  // The same object as long as the days are the same, so that nothing is added up again without a reason.
  const period = useMemo(() => today && chosenPeriod({ dateFrom, dateTo }, today), [dateFrom, dateTo, today]);
  const header = <PageHeader title={title} description={description} parents={[REPORTS_CRUMB]} />;
  if (!today || !period) {
    return (
      <>
        {header}
        <Panel>
          <LoadingSkeleton lines={8} label="Loading the report" />
        </Panel>
      </>
    );
  }
  const options = views && [...INTERVALS, ...views];
  const view = options?.find(({ value }) => value === filters.view)?.value ?? intervalFor(period);
  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PeriodFilter from={period.from} to={period.to} onChange={setFilters} />
        {moreFilters}
        {options && (
          <SimpleSelect
            label="Show"
            className="bg-card"
            value={view}
            onChange={(value) => setFilters({ view: value })}
            options={options}
          />
        )}
      </div>
      {isReversed(period.from, period.to) ? (
        <Panel>
          <ReversedDates />
        </Panel>
      ) : (
        children(period, view)
      )}
    </>
  );
}
