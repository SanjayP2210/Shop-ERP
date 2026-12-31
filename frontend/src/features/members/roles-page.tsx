import { Link } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { formatCount } from "@/lib/format";
import { useCan, useMembership } from "@/lib/permissions";
import { type Role, useMembers } from "./api";
import { type RoleInUse, rolePath, rolesOf } from "./roles";

function RoleName({ role: { code, name } }: { role: Role }) {
  const isOwn = useMembership()?.role.code === code;
  return (
    <>
      <span className="flex items-center gap-2">
        <Link to={rolePath(code)} className="truncate font-medium hover:underline">
          {name}
        </Link>
        {isOwn && <Badge variant="secondary">Your role</Badge>}
      </span>
      <code className="block truncate text-xs text-muted-foreground">{code}</code>
    </>
  );
}

const NAME: Column<Role> = {
  id: "name",
  header: "Role",
  isFlexible: true,
  cell: (role) => <RoleName role={role} />,
};
const MEMBERS: Column<RoleInUse> = {
  id: "members",
  header: "Members",
  align: "right",
  cell: ({ members, activeMembers }) => (
    <>
      {formatCount(members)}
      <span className="block text-xs text-muted-foreground">{formatCount(activeMembers)} active</span>
    </>
  ),
};

function RolesInUse() {
  const { data, error, refetch } = useMembers();
  return (
    <DataTable
      label="Roles"
      columns={[NAME, MEMBERS]}
      rows={data && rolesOf(data)}
      rowKey={({ code }) => code}
      error={data ? null : error}
      onRetry={() => void refetch()}
      empty={<EmptyState title="Nobody has a role" />}
      skeletonRows={3}
    />
  );
}

/** Read only, and never complete: the API has no list of roles, and none of what other roles include. */
export function RolesPage() {
  const mayViewMembers = useCan()("users:view");
  const own = useMembership()?.role;
  return (
    <>
      <PageHeader
        title="Roles and permissions"
        description={
          <>
            {mayViewMembers
              ? "The roles that members of this business have. ShopLedgix cannot list all roles yet, so a role that nobody has is missing here."
              : "Only your own role is shown. Other roles are only known from the members, and your role does not let you see those."}{" "}
            Roles and their permissions cannot be changed here.
          </>
        }
      />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        {mayViewMembers ? (
          <RolesInUse />
        ) : (
          <DataTable label="Roles" columns={[NAME]} rows={own && [own]} rowKey={({ code }) => code} empty={null} />
        )}
      </div>
    </>
  );
}
