import { DateRangeFilter } from "./date-range-filter";
import { type POSTING_FILTERS, POSTING_STATUS_OPTIONS } from "./options";
import { FilterDropdown } from "./simple-select";

type Name = keyof typeof POSTING_FILTERS;

/** The filters of every list of what was recorded: status, order and dates. */
export function PostingFilters({
  params: { filters, setFilter },
}: {
  params: { filters: Partial<Record<Name, string>>; setFilter: (name: Name, value: string | undefined) => void };
}) {
  return (
    <>
      <FilterDropdown
        label="Status"
        all="All statuses"
        value={filters.status}
        onChange={(value) => setFilter("status", value)}
        options={POSTING_STATUS_OPTIONS}
      />
      <FilterDropdown
        label="Order"
        all="Newest first"
        value={filters.order}
        onChange={(value) => setFilter("order", value)}
        options={[{ value: "asc", label: "Oldest first" }]}
      />
      <DateRangeFilter from={filters.dateFrom} to={filters.dateTo} onChange={setFilter} />
    </>
  );
}
