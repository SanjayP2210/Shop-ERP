import { Eye, Pencil, Plus, Power } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { type Option, STATUS_OPTIONS } from "@/components/shared/options";
import { RowLink } from "@/components/shared/row-link";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { NO_VALUE } from "@/lib/format";
import { STATE_OPTIONS } from "@/lib/gst-states";
import type { Resource } from "@/lib/resource";
import { useListParams } from "@/lib/use-list-params";
import { type PartyNoun, partyWord } from "./nouns";
import { type PartyRecord, TRADE_TYPES } from "./schemas";
import { usePartyActions } from "./use-party-actions";

/** The list of suppliers or customers. */
export function PartyListPage<Row extends PartyRecord>({
  noun,
  title,
  description,
  resource,
}: {
  noun: PartyNoun;
  title: string;
  description: string;
  resource: Pick<Resource<Row, Row, object>, "useList" | "useSetStatus">;
}) {
  const params = useListParams<string, string>({
    sortable: ["name", "createdAt", "updatedAt"],
    filters: {
      status: STATUS_OPTIONS.map(({ value }) => value),
      tradeType: TRADE_TYPES.map(({ value }) => value),
      stateCode: STATE_OPTIONS.map(({ value }) => value),
    },
  });
  const query = resource.useList(params.query);
  const actions = usePartyActions(noun, resource);
  const base = `/${noun}s`;
  const word = partyWord(noun);
  const typeName = (row: Row) => TRADE_TYPES.find(({ value }) => value === row.tradeType)?.label;

  const columns: Column<Row, string>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      isFlexible: true,
      cell: (row) => (
        <>
          <RowLink to={`${base}/${row.id}`}>{row.name}</RowLink>
          <span className="block truncate text-xs text-muted-foreground">{typeName(row)}</span>
        </>
      ),
    },
    {
      id: "contact",
      header: "Contact person",
      hideBelow: "5xl",
      cell: (row) => <span className="block max-w-36 truncate">{row.contactPerson ?? NO_VALUE}</span>,
    },
    { id: "phone", header: "Mobile", cell: (row) => row.phone ?? NO_VALUE },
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
        <RowActions name={row.name} viewOnly={actions.canEdit || actions.canToggle ? undefined : `${base}/${row.id}`}>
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
          <Plus /> Create {word}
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
        searchLabel="Search name, mobile or GSTIN"
        params={params}
        query={query}
        columns={columns}
        filters={
          <>
            {filter("status", "Status", "All statuses", STATUS_OPTIONS)}
            {filter("tradeType", "Type", "All types", TRADE_TYPES)}
            {filter("stateCode", "State", "All states", STATE_OPTIONS)}
          </>
        }
        empty={<EmptyState title={`No ${word}s yet`} action={addButton} />}
      />
      {actions.dialog}
    </>
  );
}
