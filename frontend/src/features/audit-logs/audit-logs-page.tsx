import { useId, useState } from "react";
import { Link } from "react-router";
import { Combobox } from "@/components/shared/combobox";
import type { Column } from "@/components/shared/data-table";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { PageHeader } from "@/components/shared/page-header";
import { ResourceList } from "@/components/shared/resource-list";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToday, useUserOptions } from "@/lib/business";
import { useListParams } from "@/lib/use-list-params";
import { isBusinessDate } from "@/lib/validation";
import { useActorName } from "./actor";
import { type AuditRecord, useAuditLogs } from "./api";
import { formatWhen, isId } from "./checks";
import { historyPath } from "./history-path";
import { RECORD_TYPE_OPTIONS, actionLabel, actionOptions, actionsOf, moduleOf, recordTypeLabel } from "./labels";

/** Values that the API would refuse are ignored, so that an edited link still shows a list. */
const FILTERS = {
  dateFrom: isBusinessDate,
  dateTo: isBusinessDate,
  /** "all" if the user removed the dates. Without it, a missing date means the last 30 days. */
  period: ["all"],
  userId: isId,
  action: (value: string) => value.length <= 100 && /^[a-z]+(?:-[a-z]+)*\.[a-z]+(?:-[a-z]+)*$/.test(value),
  entityType: (value: string) => value.length <= 100 && /^[a-z]+(?:_[a-z]+)*$/.test(value),
  entityId: isId,
};

/** The first of the 30 days that end today. */
function thirtyDaysTo(today: string): string {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 29);
  return day.toISOString().slice(0, 10);
}

/** The API finds a record by its whole ID, so the filter applies once one is complete. */
function RecordIdFilter({
  value = "",
  disabled,
  onChange,
}: {
  value?: string;
  disabled: boolean;
  onChange: (value: string | undefined) => void;
}) {
  const hint = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  const isWrong = text !== "" && !isId(text);
  return (
    <div className="w-full sm:w-80">
      <Input
        aria-label="Record ID"
        placeholder={disabled ? "Choose a record type to search by ID" : "Record ID"}
        className="bg-card"
        disabled={disabled}
        value={text}
        aria-invalid={isWrong}
        aria-describedby={isWrong ? hint : undefined}
        onChange={({ target }) => {
          const next = target.value.trim();
          setText(next);
          if (next === "" || isId(next)) onChange(next || undefined);
        }}
      />
      {isWrong && (
        <p id={hint} className="mt-1 text-xs text-muted-foreground">
          Enter the whole ID of the record.
        </p>
      )}
    </div>
  );
}

export function AuditLogsPage() {
  const params = useListParams({ searchable: false, filters: FILTERS });
  const { dateFrom, dateTo, period, userId, action, entityType } = params.filters;
  // An ID means nothing without its type, and the API refuses it.
  const entityId = entityType ? params.filters.entityId : undefined;
  const today = useToday();
  // The history of one record is wanted as a whole.
  const isRecent = !dateFrom && !dateTo && !period && !entityId;
  const from = isRecent ? today && thirtyDaysTo(today) : dateFrom;
  const isReady = !isRecent || today !== undefined;
  const logs = useAuditLogs(
    {
      page: params.page,
      pageSize: params.pageSize,
      from,
      to: dateTo,
      userId,
      action,
      entityType,
      entityId,
    },
    { enabled: isReady },
  );
  const nameOf = useActorName();
  const users = useUserOptions();
  const isFiltered = Boolean(dateFrom || dateTo || userId || action || entityType);

  const setDate = (name: "dateFrom" | "dateTo", value: string | undefined) => {
    const dates = { dateFrom: from, dateTo, [name]: value };
    params.setFilters({ ...dates, period: dates.dateFrom || dates.dateTo ? undefined : "all" });
  };

  const columns: Column<AuditRecord>[] = [
    {
      id: "createdAt",
      header: "Date and time",
      cell: (row) => (
        <Link to={`/audit-logs/${row.id}`} className="font-medium whitespace-nowrap hover:underline">
          {formatWhen(row.createdAt)}
        </Link>
      ),
    },
    { id: "user", header: "User", hideBelow: "sm", cell: (row) => nameOf(row.userId) },
    { id: "action", header: "Action", isFlexible: true, cell: (row) => <ActionCell action={row.action} /> },
    { id: "module", header: "Module", hideBelow: "3xl", cell: (row) => moduleOf(row.action) },
    { id: "entityType", header: "Record type", hideBelow: "2xl", cell: (row) => recordTypeLabel(row.entityType) },
    {
      id: "entityId",
      header: "Record ID",
      hideBelow: "4xl",
      cell: (row) => (
        <Link
          to={historyPath(row)}
          title={`Show the history of ${row.entityId}`}
          aria-label={`History of record ${row.entityId}`}
          className="font-mono text-xs whitespace-nowrap hover:underline"
        >
          …{row.entityId.slice(-8)}
        </Link>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who changed what, the newest first. Records cannot be changed or deleted."
      />
      <ResourceList
        label="Audit log"
        params={{ ...params, isFiltered }}
        query={logs}
        columns={columns}
        filters={
          <>
            <DateRangeFilter from={from} to={dateTo} onChange={setDate} />
            {/* Also for a filter from a link, so that a partial list never looks like the whole one. */}
            {(users || userId) && (
              <Combobox
                label="User"
                className="w-full sm:w-52"
                value={userId ?? ""}
                selectedLabel={userId && nameOf(userId)}
                placeholder="All users"
                noneLabel="All users"
                options={users ?? []}
                onChange={(value) => params.setFilter("userId", value || undefined)}
              />
            )}
            <FilterDropdown
              label="Record type"
              all="All record types"
              value={entityType}
              options={RECORD_TYPE_OPTIONS}
              onChange={(value) =>
                params.setFilters({
                  entityType: value,
                  // An ID belongs to one type, and most actions too.
                  entityId: undefined,
                  action: value && action && !actionsOf(value).includes(action) ? undefined : action,
                })
              }
            />
            <Combobox
              label="Action"
              className="w-full sm:w-64"
              value={action ?? ""}
              selectedLabel={action && actionLabel(action)}
              placeholder="All actions"
              noneLabel="All actions"
              options={actionOptions(entityType)}
              onChange={(value) => params.setFilter("action", value || undefined)}
            />
            <RecordIdFilter
              value={entityId}
              disabled={!entityType}
              onChange={(value) => params.setFilter("entityId", value)}
            />
            {(isFiltered || period) && (
              <Button variant="ghost" size="sm" onClick={params.clearFilters}>
                Reset filters
              </Button>
            )}
          </>
        }
        empty={
          isRecent ? (
            <EmptyState
              title="No changes in the last 30 days"
              action={
                <Button variant="outline" size="sm" onClick={() => params.setFilter("period", "all")}>
                  Show all dates
                </Button>
              }
            />
          ) : (
            <EmptyState title="No records yet">Changes are listed here as soon as they are made.</EmptyState>
          )
        }
      />
    </>
  );
}

function ActionCell({ action }: { action: string }) {
  return (
    <span className="block truncate" title={action}>
      {actionLabel(action)}
    </span>
  );
}
