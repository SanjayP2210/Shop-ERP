import { Pencil, Plus, Power } from "lucide-react";
import { type ComponentType, useState } from "react";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { STATUS_OPTIONS } from "@/components/shared/options";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { useStatusChange } from "@/components/shared/use-status-change";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import type { RecordStatus, Resource } from "@/lib/resource";
import { useListParams } from "@/lib/use-list-params";

interface MasterRecord {
  id: string;
  name: string;
  status: RecordStatus;
  updatedAt: string;
}

const SORTABLE = ["name", "createdAt", "updatedAt"] as const;
type Sort = (typeof SORTABLE)[number];
const FILTERS = { status: ["ACTIVE", "INACTIVE"] } as const;

/** The page of categories, brands and units. All three use the permissions of categories. */
export function MasterDataPage<Row extends MasterRecord>({
  resource,
  title,
  noun,
  description,
  searchLabel,
  columns,
  Form,
}: {
  resource: Pick<Resource<Row, Row, object>, "useList" | "useSetStatus">;
  title: string;
  /** Singular, in lower case. */
  noun: string;
  description: string;
  searchLabel: string;
  /** Between the name and the status. */
  columns: readonly Column<Row, Sort>[];
  Form: ComponentType<{ record?: Row; onClose: () => void }>;
}) {
  const can = useCan();
  const params = useListParams({ sortable: SORTABLE, filters: FILTERS });
  const query = resource.useList(params.query);
  const status = useStatusChange(
    resource.useSetStatus(),
    noun,
    `Products that use this ${noun} keep it, but it can no longer be chosen.`,
  );
  const [editing, setEditing] = useState<{ record?: Row }>();

  const canUpdate = can("categories:update");
  const mayToggle = (row: Row) => (row.status === "ACTIVE" ? can("categories:deactivate") : canUpdate);

  const addButton = (
    <PermissionGuard require={["categories:create"]}>
      <Button onClick={() => setEditing({})}>
        <Plus /> Add {noun}
      </Button>
    </PermissionGuard>
  );

  const all: Column<Row, Sort>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      isFlexible: true,
      cell: ({ name }) => <span className="block truncate font-medium">{name}</span>,
    },
    ...columns,
    { id: "status", header: "Status", cell: (row) => <StatusBadge status={row.status} /> },
    {
      id: "updatedAt",
      header: "Last changed",
      sort: "updatedAt",
      hideBelow: "2xl",
      cell: ({ updatedAt }) => <span className="text-muted-foreground">{formatTimestamp(updatedAt)}</span>,
    },
  ];
  if (canUpdate || can("categories:deactivate")) {
    all.push({
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (row) =>
        (canUpdate || mayToggle(row)) && (
          <RowActions name={row.name}>
            {canUpdate && (
              <DropdownMenuItem onSelect={() => setEditing({ record: row })}>
                <Pencil /> Edit
              </DropdownMenuItem>
            )}
            {mayToggle(row) && (
              <DropdownMenuItem disabled={status.isPending} onSelect={() => status.toggle(row)}>
                <Power /> {row.status === "ACTIVE" ? "Deactivate" : "Activate"}
              </DropdownMenuItem>
            )}
          </RowActions>
        ),
    });
  }

  return (
    <>
      <PageHeader title={title} description={description} actions={addButton} />
      <ResourceList
        label={title}
        searchLabel={searchLabel}
        params={params}
        query={query}
        columns={all}
        filters={
          <FilterDropdown
            label="Status"
            all="All statuses"
            value={params.filters.status}
            onChange={(value) => params.setFilter("status", value)}
            options={STATUS_OPTIONS}
          />
        }
        empty={<EmptyState title={`No ${title.toLowerCase()} yet`} action={addButton} />}
      />
      {editing && <Form record={editing.record} onClose={() => setEditing(undefined)} />}
      {status.dialog}
    </>
  );
}
