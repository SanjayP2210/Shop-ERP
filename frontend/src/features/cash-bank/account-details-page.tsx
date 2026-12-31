import { ArrowLeftRight, FileText, Pencil, Power } from "lucide-react";
import { Link, useParams } from "react-router";
import { Row } from "@/components/shared/amounts";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { EmptyState, ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { formatDate, formatMoney, formatTimestamp } from "@/lib/format";
import { useAccount, useRecentEntries } from "./api";
import { ACCOUNT_KINDS, maskedNumber, signedAmount } from "./labels";
import { StatementTable } from "./statement-table";
import { useAccountStatus } from "./use-account-status";

const CRUMB = { label: "Cash and bank accounts", to: "/financial-accounts" };

export function FinancialAccountDetailsPage() {
  const { id = "" } = useParams();
  const { data: account, error, refetch } = useAccount(id, { fresh: true });
  const recent = useRecentEntries(id);
  const status = useAccountStatus();
  const nameOf = useUserName();

  if (error && !account) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!account) return <LoadingSkeleton lines={10} />;

  const { name, kind, bankName, accountNumberLast4, defaultFor, openingBalance, balance } = account;
  const isActive = account.status === "ACTIVE";
  const statement = `/account-statements?accountId=${id}`;
  const event = (at: string, by: string | null) => [formatTimestamp(at), nameOf(by)].filter(Boolean).join(", by ");
  return (
    <>
      <PageHeader
        title={name}
        description={ACCOUNT_KINDS[kind]}
        parents={[CRUMB]}
        badge={<StatusBadge status={account.status} />}
        actions={
          <>
            <PermissionGuard require={["financial-accounts:manage"]}>
              <Button variant="outline" disabled={status.isPending} onClick={() => status.toggle(account)}>
                <Power /> {isActive ? "Deactivate" : "Activate"}
              </Button>
              <Button variant="outline" asChild>
                <Link to={`/financial-accounts/${id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
            </PermissionGuard>
            {isActive && (
              <PermissionGuard require={["account-transactions:create"]}>
                <Button variant="outline" asChild>
                  <Link to={`/account-transfers/new?fromAccountId=${id}`}>
                    <ArrowLeftRight /> Transfer
                  </Link>
                </Button>
              </PermissionGuard>
            )}
            <Button asChild>
              <Link to={statement}>
                <FileText /> Statement
              </Link>
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Account">
          <DetailsList>
            <Detail label="Type">{ACCOUNT_KINDS[kind]}</Detail>
            {kind === "BANK" && (
              <>
                <Detail label="Bank">{bankName ?? undefined}</Detail>
                <Detail label="Account number">
                  {accountNumberLast4 === null ? undefined : maskedNumber(accountNumberLast4)}
                </Detail>
              </>
            )}
            <Detail label="Default for">
              {defaultFor.length === 0 ? undefined : defaultFor.map((method) => method.name).join(", ")}
            </Detail>
            <Detail label="Added">{event(account.createdAt, account.createdById)}</Detail>
            <Detail label="Last changed">{event(account.updatedAt, account.updatedById)}</Detail>
            <Detail label="Notes" wide>
              {account.notes ?? undefined}
            </Detail>
          </DetailsList>
          <PermissionGuard require={["financial-accounts:manage"]}>
            <Link to="/default-accounts" className="mt-4 block text-sm hover:underline">
              Change default accounts
            </Link>
          </PermissionGuard>
        </DetailsCard>
        <DetailsCard title="Balance">
          <dl className="space-y-1.5 text-sm">
            {openingBalance && (
              <Row
                label={`Opening balance on ${formatDate(openingBalance.date)}`}
                value={formatMoney(signedAmount(openingBalance))}
              />
            )}
            <Row label="Balance now" value={formatMoney(balance)} isTotal />
          </dl>
          {openingBalance ? (
            <Link to={`/account-adjustments/${openingBalance.id}`} className="mt-4 block text-sm hover:underline">
              Open the opening balance
            </Link>
          ) : (
            <>
              <p className="mt-4 text-sm text-muted-foreground">
                No opening balance is entered, so the balance is what was recorded here since the beginning.
              </p>
              {isActive && (
                <PermissionGuard require={["account-transactions:create"]}>
                  <Button variant="outline" size="sm" className="mt-3" asChild>
                    <Link to={`/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=${id}`}>
                      Enter the opening balance
                    </Link>
                  </Button>
                </PermissionGuard>
              )}
            </>
          )}
        </DetailsCard>
      </div>
      <div className="mt-4">
        <DetailsCard title="Recent transactions" isFlush>
          <StatementTable
            label="Recent transactions"
            entries={recent.data}
            error={recent.data ? null : recent.error}
            onRetry={() => void recent.refetch()}
            empty={<EmptyState title="Nothing is recorded in this account" />}
            skeletonRows={3}
          />
          {recent.data && recent.data.length > 0 && (
            <Link to={statement} className="block border-t px-4 py-3 text-sm hover:underline">
              Show the whole statement
            </Link>
          )}
        </DetailsCard>
      </div>
      {status.dialog}
    </>
  );
}
