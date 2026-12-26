import { Eye, Pencil, Plus, Power } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { type Option, STATUS_OPTIONS } from "@/components/shared/options";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { NO_VALUE } from "@/lib/format";
import { STATE_OPTIONS } from "@/lib/gst-states";
import type { Resource } from "@/lib/resource";
import { useListParams } from "@/lib/use-list-params";
import type { PartyRecord } from "./schemas";
import { type PartyNoun, usePartyActions } from "./use-party-actions";

/** The list of suppliers or customers. */
export function PartyListPage<
  Row extends PartyRecord,
  Code extends keyof Row & string,
  Type extends keyof Row & string,
>({
  noun,
  title,
  description,
  resource,
  codeField,
  typeField,
  typeOptions,
}: {
  noun: PartyNoun;
  title: string;
  description: string;
  resource: Pick<Resource<Row, Row, object>, "useList" | "useSetStatus">;
  /** The name of the code in records and as `sortBy`. */
  codeField: Code;
  /** The name of the type in records and as a filter. */
  typeField: Type;
  typeOptions: readonly Option[];
}) {
  const params = useListParams<string, string>({
    sortable: ["name", codeField, "createdAt", "updatedAt"],
    filters: {
      status: STATUS_OPTIONS.map(({ value }) => value),
      [typeField]: typeOptions.map(({ value }) => value),
      stateCode: STATE_OPTIONS.map(({ value }) => value),
    },
  });
  const query = resource.useList(params.query);
  const actions = usePartyActions(noun, resource);
  const base = `/${noun}s`;
  const typeName = (row: Row) => typeOptions.find(({ value }) => value === row[typeField])?.label ?? NO_VALUE;

  const columns: Column<Row, string>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      isFlexible: true,
      cell: (row) => (
        <>
          <Link to={`${base}/${row.id}`} className="block truncate font-medium hover:underline">
            {row.name}
          </Link>
          <span className="block truncate text-xs text-muted-foreground">
            {typeName(row)}
            <span className="@2xl:hidden"> · {String(row[codeField])}</span>
          </span>
        </>
      ),
    },
    { id: "code", header: "Code", sort: codeField, hideBelow: "2xl", cell: (row) => String(row[codeField]) },
    {
      id: "contact",
      header: "Contact person",
      hideBelow: "5xl",
      cell: (row) => <span className="block max-w-36 truncate">{row.contactPerson ?? NO_VALUE}</span>,
    },
    { id: "phone", header: "Phone", cell: (row) => row.phone ?? NO_VALUE },
    {
      id: "city",
      header: "City",
      hideBelow: "3xl",
      cell: (row) => <span className="block max-w-32 truncate">{row.city ?? NO_VALUE}</span>,
    },
    { id: "gstin", header: "GSTIN", hideBelow: "4xl", cell: (row) => row.gstin ?? NO_VALUE },
    { id: "status", header: "Status", hideBelow: "md", cell: (row) => <StatusBadge status={row.status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (row) => (
        <RowActions name={row.name}>
          <DropdownMenuItem asChild>
            <Link to={`${base}/${row.id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          {actions.canEdit && (
            <DropdownMenuItem asChild>
              <Link to={`${base}/${row.id}/edit`}>
                <Pencil /> Edit
              </Link>
            </DropdownMenuItem>
          )}
          {actions.canToggle && (
            <DropdownMenuItem disabled={actions.isPending} onSelect={() => actions.toggle(row)}>
              <Power /> {row.status === "ACTIVE" ? "Deactivate" : "Activate"}
            </DropdownMenuItem>
          )}
        </RowActions>
      ),
    },
  ];

  const addButton = (
    <PermissionGuard require={[`${noun}s:create`]}>
      <Button asChild>
        <Link to={`${base}/new`}>
          <Plus /> Add {noun}
        </Link>
      </Button>
    </PermissionGuard>
  );

  const filter = (name: string, label: string, all: string, options: readonly Option[]) => (
    <FilterDropdown
      label={label}
      all={all}
      value={params.filters[name]}
      onChange={(value) => params.setFilter(name, value)}
      options={options}
    />
  );

  return (
    <>
      <PageHeader title={title} description={description} actions={addButton} />
      <ResourceList
        label={title}
        searchLabel="Search name, code, phone or GSTIN"
        params={params}
        query={query}
        columns={columns}
        filters={
          <>
            {filter("status", "Status", "All statuses", STATUS_OPTIONS)}
            {filter(typeField, "Type", "All types", typeOptions)}
            {filter("stateCode", "State", "All states", STATE_OPTIONS)}
          </>
        }
        empty={<EmptyState title={`No ${noun}s yet`} action={addButton} />}
      />
      {actions.dialog}
    </>
  );
}
