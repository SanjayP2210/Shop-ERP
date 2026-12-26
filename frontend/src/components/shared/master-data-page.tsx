import { Pencil, Plus, Power } from "lucide-react";
import { type ComponentType, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { formatTimestamp } from "@/lib/format";
import { type PermissionCode, useCan } from "@/lib/permissions";
import type { RecordStatus, Resource } from "@/lib/resource";
import { useListParams } from "@/lib/use-list-params";
import type { Column } from "./data-table";
import { STATUS_OPTIONS } from "./options";
import { PageHeader } from "./page-header";
import { PermissionGuard } from "./permission-guard";
import { ResourceList } from "./resource-list";
import { RowActions } from "./row-actions";
import { FilterDropdown } from "./simple-select";
import { EmptyState } from "./states";
import { StatusBadge } from "./status-badge";
import { useStatusChange } from "./use-status-change";

interface MasterRecord {
  id: string;
  name: string;
  status: RecordStatus;
  updatedAt: string;
}

const SORTABLE = ["name", "createdAt", "updatedAt"] as const;
type Sort = (typeof SORTABLE)[number];
const FILTERS = { status: ["ACTIVE", "INACTIVE"] } as const;

/** The page of short records with little more than a name, which are edited in a dialog. */
export function MasterDataPage<Row extends MasterRecord>({
  resource,
  title,
  noun,
  description,
  searchLabel,
  columns,
  Form,
  may,
  consequence,
  isSortable = true,
  nameOf = ({ name }) => name,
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
  may: { create: PermissionCode; update: PermissionCode; deactivate: PermissionCode };
  /** What deactivating one means. */
  consequence: string;
  /** False if the API has a fixed order. */
  isSortable?: boolean;
  /** The name in the list, if it is more than text. */
  nameOf?: (row: Row) => ReactNode;
}) {
  const can = useCan();
  const params = useListParams({ ...(isSortable && { sortable: SORTABLE }), filters: FILTERS });
  const query = resource.useList(params.query);
  const status = useStatusChange(resource.useSetStatus(), noun, consequence);
  const [editing, setEditing] = useState<{ record?: Row }>();

  const canUpdate = can(may.update);
  const mayToggle = (row: Row) => (row.status === "ACTIVE" ? can(may.deactivate) : canUpdate);

  const addButton = (
    <PermissionGuard require={[may.create]}>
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
      cell: (row) => <span className="block truncate font-medium">{nameOf(row)}</span>,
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
  if (canUpdate || can(may.deactivate)) {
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
