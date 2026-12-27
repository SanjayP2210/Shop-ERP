import { Link, useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge, StatusText } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatTimestamp } from "@/lib/format";
import { useIsOwn, useMember } from "./api";
import { rolePath } from "./roles";
import { useMemberActions } from "./use-member-actions";

const CRUMB = { label: "Users and members", to: "/members" };

export function MemberDetailsPage() {
  const { id = "" } = useParams();
  const { data: member, error, refetch } = useMember(id, { fresh: true });
  const { actionsOf, dialogs } = useMemberActions();
  const isOwn = useIsOwn();

  if (error && !member) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!member) return <LoadingSkeleton lines={8} />;

  const { user, role, status } = member;
  return (
    <>
      <PageHeader
        title={user.name}
        description={role.name}
        parents={[CRUMB]}
        badge={
          <>
            <StatusBadge status={status} />
            {isOwn(member) && <Badge variant="secondary">You</Badge>}
          </>
        }
        actions={actionsOf(member).map(({ label, icon: Icon, start }) => (
          <Button key={label} variant="outline" onClick={start}>
            <Icon /> {label}
          </Button>
        ))}
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="User">
          <DetailsList>
            <Detail label="Name">{user.name}</Detail>
            <Detail label="Email address">
              {/* One long word, which must not make the card wider than a phone. */}
              {user.email && <span className="wrap-anywhere">{user.email}</span>}
            </Detail>
            <Detail label="Mobile number">{user.phone ?? undefined}</Detail>
            <Detail label="Account">
              <StatusText status={user.status} />
              {user.status === "INACTIVE" && ", so they cannot sign in"}
            </Detail>
          </DetailsList>
          <p className="mt-4 text-sm text-muted-foreground">
            These belong to their account and cannot be changed here.
          </p>
        </DetailsCard>
        <DetailsCard title="Membership">
          <DetailsList>
            <Detail label="Role">
              <PermissionGuard require={["roles:view"]} fallback={role.name}>
                <Link to={rolePath(role.code)} className="hover:underline">
                  {role.name}
                </Link>
              </PermissionGuard>
            </Detail>
            <Detail label="Status">
              <StatusText status={status} />
              {status === "INACTIVE" && ", so they cannot open this business"}
            </Detail>
            <Detail label="Added">{formatTimestamp(member.createdAt)}</Detail>
            <Detail label="Last changed">{formatTimestamp(member.updatedAt)}</Detail>
          </DetailsList>
          {isOwn(member) && (
            <p className="mt-4 text-sm text-muted-foreground">
              Nobody can change their own membership. Somebody else who manages members has to do it.
            </p>
          )}
        </DetailsCard>
      </div>
      {dialogs}
    </>
  );
}
