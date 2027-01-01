import { Link, useParams } from "react-router";
import { type Column, DataTable } from "@/components/shared/data-table";
import { DetailsCard } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { ApiError } from "@/lib/api-client";
import { formatCount } from "@/lib/format";
import { useMembership } from "@/lib/permissions";
import { type Member, useMembers } from "./api";
import { MemberName } from "./member-name";
import { PermissionMatrix } from "./permission-matrix";

const CRUMB = { label: "Roles and permissions", to: "/roles" };
const MOST_SHOWN = 10;

const COLUMNS: readonly Column<Member>[] = [
  { id: "name", header: "Name", isFlexible: true, cell: (member) => <MemberName member={member} /> },
  { id: "status", header: "Status", cell: ({ status }) => <StatusBadge status={status} /> },
];

/** @param members Those with the role. Missing for users who may not see them. */
function RoleDetails({ code, members }: { code: string; members?: readonly Member[] }) {
  const membership = useMembership();
  const isOwn = membership?.role.code === code;
  const role = isOwn ? membership.role : members?.[0]?.role;

  if (!role) {
    const reason = members
      ? "Nobody in this business has a role with this code."
      : "Only your own role can be shown, because your role does not let you see the members.";
    return <ErrorState error={new ApiError(404, "ROLE_NOT_FOUND", reason)} />;
  }
  return (
    <>
      <PageHeader
        title={role.name}
        description={
          <>
            Code: <code className="wrap-anywhere">{code}</code>
          </>
        }
        parents={[CRUMB]}
        badge={isOwn && <Badge variant="secondary">Your role</Badge>}
      />
      <div className="space-y-4">
        {members && (
          <DetailsCard title="Members" isFlush>
            <DataTable
              label="Members with this role"
              columns={COLUMNS}
              rows={members.slice(0, MOST_SHOWN)}
              rowKey={({ id }) => id}
              empty={<EmptyState title="Nobody has this role" />}
            />
            {members.length > MOST_SHOWN && (
              <Link
                to={`/members?role=${encodeURIComponent(code)}`}
                className="block border-t px-4 py-3 text-sm hover:underline"
              >
                Show all {formatCount(members.length)} members with this role
              </Link>
            )}
          </DetailsCard>
        )}
        <DetailsCard title="Permissions">
          {isOwn ? (
            <PermissionMatrix granted={membership.permissions} />
          ) : (
            <p className="text-sm text-muted-foreground">
              So far, ShopLedgix can only show the permissions of your own role. What this one includes is not known
              here.
            </p>
          )}
        </DetailsCard>
      </div>
    </>
  );
}

function RoleWithMembers({ code }: { code: string }) {
  const { data, error, refetch } = useMembers();
  if (error && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!data) return <LoadingSkeleton lines={10} />;
  return <RoleDetails code={code} members={data.filter(({ role }) => role.code === code)} />;
}

export function RoleDetailsPage() {
  const { code = "" } = useParams();
  return (
    <PermissionGuard require={["users:view"]} fallback={<RoleDetails code={code} />}>
      <RoleWithMembers code={code} />
    </PermissionGuard>
  );
}
