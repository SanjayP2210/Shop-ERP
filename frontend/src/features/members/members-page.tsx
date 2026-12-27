import { Plus } from "lucide-react";
import { Link } from "react-router";
import type { Column } from "@/components/shared/data-table";
import { STATUS_OPTIONS } from "@/components/shared/options";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ResourceList } from "@/components/shared/resource-list";
import { RowActions } from "@/components/shared/row-actions";
import { FilterDropdown } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Member, useMemberPage } from "./api";
import { MemberName } from "./member-name";
import { useKnownRoles } from "./roles";
import { useMemberActions } from "./use-member-actions";

const FILTERS = { role: null, status: STATUS_OPTIONS.map(({ value }) => value) };

const contactsOf = ({ user }: Member) => [user.email, user.phone].filter((value) => value !== null);

/** Everybody who can open the business, or could until they were deactivated. */
export function MembersPage() {
  const can = useCan();
  const params = useListParams({ filters: FILTERS });
  const members = useMemberPage(params.query);
  const { options: roles = [] } = useKnownRoles();
  const { actionsOf, dialogs } = useMemberActions();
  const { role, status } = params.filters;

  const columns: Column<Member>[] = [
    {
      id: "name",
      header: "Name",
      isFlexible: true,
      cell: (member) => (
        <>
          <MemberName member={member} />
          <span className="line-clamp-2 text-xs wrap-anywhere whitespace-normal text-muted-foreground @4xl:hidden">
            {contactsOf(member).join(" · ")}
          </span>
          <span className="flex text-xs text-muted-foreground @2xl:hidden">
            <span className="truncate">{member.role.name}</span>
            <span className="shrink-0 whitespace-pre @sm:hidden">
              {" · "}
              <StatusText status={member.status} />
            </span>
          </span>
          {member.user.status === "INACTIVE" && (
            <span className="block text-xs whitespace-normal text-warning">
              Their account is inactive, so they cannot sign in.
            </span>
          )}
        </>
      ),
    },
    {
      id: "contact",
      header: "Contact",
      hideBelow: "4xl",
      cell: (member) =>
        contactsOf(member).map((contact) => (
          <span key={contact} className="block max-w-56 truncate">
            {contact}
          </span>
        )),
    },
    {
      id: "role",
      header: "Role",
      hideBelow: "2xl",
      cell: (member) => <span className="block max-w-40 truncate">{member.role.name}</span>,
    },
    { id: "status", header: "Status", hideBelow: "sm", cell: (member) => <StatusBadge status={member.status} /> },
    {
      id: "createdAt",
      header: "Added",
      hideBelow: "5xl",
      cell: ({ createdAt }) => <span className="text-muted-foreground">{formatTimestamp(createdAt)}</span>,
    },
  ];
  if (can("users:update") || can("users:deactivate")) {
    columns.push({
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (member) => {
        const actions = actionsOf(member);
        return (
          actions.length > 0 && (
            <RowActions name={member.user.name}>
              {actions.map(({ label, icon: Icon, start }) => (
                <DropdownMenuItem key={label} onSelect={start}>
                  <Icon /> {label}
                </DropdownMenuItem>
              ))}
            </RowActions>
          )
        );
      },
    });
  }

  const addButton = (
    <PermissionGuard require={["users:create"]}>
      <Button asChild>
        <Link to="/members/new">
          <Plus /> Add member
        </Link>
      </Button>
    </PermissionGuard>
  );
  return (
    <>
      <PageHeader
        title="Users and members"
        description="Who can open this business, and with which role."
        actions={addButton}
      />
      <ResourceList
        label="Users and members"
        searchLabel="Search by name, email or mobile"
        params={params}
        query={members}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Role"
              all="All roles"
              value={role}
              onChange={(value) => params.setFilter("role", value)}
              // An old link can name a role that nobody has any more.
              options={
                role && !roles.some(({ value }) => value === role) ? [...roles, { value: role, label: role }] : roles
              }
            />
            <FilterDropdown
              label="Status"
              all="All statuses"
              value={status}
              onChange={(value) => params.setFilter("status", value)}
              options={STATUS_OPTIONS}
            />
          </>
        }
        empty={<EmptyState title="No members yet" action={addButton} />}
      />
      {dialogs}
    </>
  );
}
