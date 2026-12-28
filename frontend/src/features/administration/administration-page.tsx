import type { UseQueryResult } from "@tanstack/react-query";
import { ShieldCheck, TriangleAlert, UserCheck, UserX } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { StatCard } from "@/components/shared/stat-card";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { priceBasis, timeIn, useBusinessProfile, useBusinessSettings, usePaymentMethods } from "@/features/business";
import { type Member, rolePath, rolesOf, useMembers } from "@/features/members";
import { REPORT_PAGES } from "@/features/reports";
import { formatCount } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { VIEW_REPORTS, isAllowed, useMembership } from "@/lib/permissions";

const countOf = (members: readonly Member[], status: Member["status"]) =>
  formatCount(members.filter((member) => member.status === status).length);

function MemberFigures() {
  const members = useMembers();
  return (
    <>
      <StatCard
        label="Active members"
        icon={UserCheck}
        to="/members?status=ACTIVE"
        query={members}
        show={(all) => ({ value: countOf(all, "ACTIVE"), note: "Can open this business" })}
      />
      <StatCard
        label="Inactive members"
        icon={UserX}
        to="/members?status=INACTIVE"
        query={members}
        show={(all) => ({ value: countOf(all, "INACTIVE"), note: "Cannot open it any more" })}
      />
      <PermissionGuard require={["roles:view"]}>
        <StatCard
          label="Roles in use"
          icon={ShieldCheck}
          to="/roles"
          query={members}
          show={(all) => ({ value: formatCount(rolesOf(all).length), note: "Roles that members have" })}
        />
      </PermissionGuard>
    </>
  );
}

/** A part that cannot be loaded says so, and leaves the others as they are. */
function Part<T>({
  title,
  query: { data, error, refetch },
  children,
}: {
  title: string;
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  return (
    <DetailsCard title={title}>
      {data !== undefined ? (
        children(data)
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingSkeleton lines={4} label={`Loading ${title}`} />
      )}
    </DetailsCard>
  );
}

function Links({ children }: { children: ReactNode }) {
  return <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium">{children}</div>;
}

function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="text-primary hover:underline">
      {children}
    </Link>
  );
}

function BusinessPart() {
  return (
    <Part title="Business" query={useBusinessProfile()}>
      {({ name, code, gstin, stateCode, status }) => (
        <>
          <DetailsList>
            <Detail label="Name">{name}</Detail>
            <Detail label="Code">{code}</Detail>
            <Detail label="GSTIN">{gstin ?? undefined}</Detail>
            <Detail label="State">{stateCode === null ? undefined : stateLabel(stateCode)}</Detail>
            <Detail label="Status">
              <StatusBadge status={status} />
            </Detail>
          </DetailsList>
          {stateCode === null && (
            <p className="mt-4 flex gap-2 text-sm text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              The state is not set. Sales and purchase bills cannot be saved without it.
            </p>
          )}
          <Links>
            <MoreLink to="/business-profile">Business profile</MoreLink>
          </Links>
        </>
      )}
    </Part>
  );
}

function SettingsPart() {
  return (
    <Part title="Settings" query={useBusinessSettings()}>
      {({ timezone, currency, salesPricesIncludeTax }) => (
        <>
          <DetailsList>
            <Detail label="Time zone">{timezone}</Detail>
            <Detail label="Date and time there now">{timeIn(timezone)}</Detail>
            <Detail label="Currency">{currency}</Detail>
            <Detail label="Prices of new sales">{priceBasis(salesPricesIncludeTax)}</Detail>
          </DetailsList>
          <Links>
            <MoreLink to="/business-settings">Business settings</MoreLink>
          </Links>
        </>
      )}
    </Part>
  );
}

function PaymentMethodsPart() {
  return (
    <Part title="Payment methods" query={usePaymentMethods()}>
      {(methods) => {
        const active = methods.filter(({ status }) => status === "ACTIVE");
        return (
          <>
            <DetailsList>
              <Detail label="Active">{formatCount(active.length)}</Detail>
              <Detail label="Inactive">{formatCount(methods.length - active.length)}</Detail>
            </DetailsList>
            <Links>
              <MoreLink to="/payment-methods">Payment methods</MoreLink>
              <PermissionGuard require={["financial-accounts:manage"]}>
                <MoreLink to="/default-accounts">Default accounts</MoreLink>
              </PermissionGuard>
            </Links>
          </>
        );
      }}
    </Part>
  );
}

function RolesPart() {
  return (
    <Part title="Members by role" query={useMembers()}>
      {(all) => (
        <ul className="divide-y text-sm">
          {rolesOf(all).map(({ code, name, members, activeMembers }) => (
            <li key={code} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
              <Link to={rolePath(code)} className="min-w-0 truncate font-medium hover:underline">
                {name}
              </Link>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatCount(members)} {members === 1 ? "member" : "members"}, {formatCount(activeMembers)} active
              </span>
            </li>
          ))}
        </ul>
      )}
    </Part>
  );
}

function ReportsPart() {
  const granted = useMembership()?.permissions ?? [];
  const reports = Object.values(REPORT_PAGES).filter(({ require }) => isAllowed(granted, require));
  return (
    <DetailsCard title="Reports">
      <ul className="space-y-2 text-sm">
        {reports.map(({ label, to }) => (
          <li key={to}>
            <Link to={to} className="hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <Links>
        <MoreLink to="/reports">All reports</MoreLink>
      </Links>
    </DetailsCard>
  );
}

/** What there is to administer. Each part is requested only for users who may see it. */
export function AdministrationPage() {
  return (
    <>
      <PageHeader title="Admin overview" description="The business, who can open it, and how it is set up." />
      <PermissionGuard require={["users:view"]}>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <MemberFigures />
        </div>
      </PermissionGuard>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <PermissionGuard require={["business:view"]}>
          <BusinessPart />
        </PermissionGuard>
        <PermissionGuard require={["settings:view"]}>
          <SettingsPart />
          <PaymentMethodsPart />
        </PermissionGuard>
        <PermissionGuard require={["users:view", "roles:view"]}>
          <RolesPart />
        </PermissionGuard>
        <PermissionGuard require={VIEW_REPORTS}>
          <ReportsPart />
        </PermissionGuard>
        <PermissionGuard require={["audit-logs:view"]}>
          <DetailsCard title="Audit log">
            <p className="text-sm text-muted-foreground">
              Changes to the business, its members, records, documents and money are recorded, with who made them and
              when.
            </p>
            <Links>
              <MoreLink to="/audit-logs">Audit log</MoreLink>
            </Links>
          </DetailsCard>
        </PermissionGuard>
      </div>
    </>
  );
}
