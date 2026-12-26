import { FileText, Pencil, Plus, Power } from "lucide-react";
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
import { NO_VALUE, formatDate, formatMoney } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { useListParams } from "@/lib/use-list-params";
import { type Account, useAccountPage } from "./api";
import { ACCOUNT_KINDS, ACCOUNT_KIND_OPTIONS, maskedNumber, signedAmount } from "./labels";
import { useAccountStatus } from "./use-account-status";

const FILTERS = {
  kind: ACCOUNT_KIND_OPTIONS.map(({ value }) => value),
  status: STATUS_OPTIONS.map(({ value }) => value),
};

/** Cash drawers and bank accounts. The API has no total of all of them, so none is shown. */
export function FinancialAccountsPage() {
  const mayManage = useCan()("financial-accounts:manage");
  const params = useListParams({ filters: FILTERS });
  const accounts = useAccountPage(params.query);
  const status = useAccountStatus();

  const columns: Column<Account>[] = [
    {
      id: "name",
      header: "Account",
      isFlexible: true,
      cell: ({ id, name, kind, bankName, accountNumberLast4, status }) => (
        <>
          <Link to={`/financial-accounts/${id}`} className="block truncate font-medium hover:underline">
            {name}
          </Link>
          <span className="line-clamp-2 text-xs whitespace-normal text-muted-foreground">
            {[ACCOUNT_KINDS[kind], bankName, accountNumberLast4 && maskedNumber(accountNumberLast4)]
              .filter(Boolean)
              .join(" · ")}
            {status === "INACTIVE" && (
              <span className="@sm:hidden">
                {" · "}
                <StatusText status={status} />
              </span>
            )}
          </span>
        </>
      ),
    },
    {
      id: "defaultFor",
      header: "Default for",
      hideBelow: "4xl",
      cell: ({ defaultFor }) => (
        <span className="block max-w-48 truncate">{defaultFor.map(({ name }) => name).join(", ") || NO_VALUE}</span>
      ),
    },
    {
      id: "opening",
      header: "Opening balance",
      align: "right",
      hideBelow: "3xl",
      cell: ({ openingBalance }) =>
        openingBalance ? (
          <>
            {formatMoney(signedAmount(openingBalance))}
            <span className="block text-xs text-muted-foreground">{formatDate(openingBalance.date)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">Not entered</span>
        ),
    },
    { id: "balance", header: "Balance", align: "right", cell: ({ balance }) => formatMoney(balance) },
    { id: "status", header: "Status", hideBelow: "sm", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (account) => (
        <RowActions name={account.name}>
          <DropdownMenuItem asChild>
            <Link to={`/account-statements?accountId=${account.id}`}>
              <FileText /> Statement
            </Link>
          </DropdownMenuItem>
          {mayManage && (
            <>
              <DropdownMenuItem asChild>
                <Link to={`/financial-accounts/${account.id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={status.isPending} onSelect={() => status.toggle(account)}>
                <Power /> {account.status === "ACTIVE" ? "Deactivate" : "Activate"}
              </DropdownMenuItem>
            </>
          )}
        </RowActions>
      ),
    },
  ];

  const addButton = (
    <PermissionGuard require={["financial-accounts:manage"]}>
      <Button asChild>
        <Link to="/financial-accounts/new">
          <Plus /> Add account
        </Link>
      </Button>
    </PermissionGuard>
  );
  return (
    <>
      <PageHeader
        title="Financial accounts"
        description="The cash drawers and bank accounts of the business, with what is in them according to the records."
        actions={addButton}
      />
      <ResourceList
        label="Financial accounts"
        searchLabel="Search by name, bank or last 4 digits"
        params={params}
        query={accounts}
        columns={columns}
        filters={
          <>
            <FilterDropdown
              label="Type"
              all="Cash and bank"
              value={params.filters.kind}
              onChange={(value) => params.setFilter("kind", value)}
              options={ACCOUNT_KIND_OPTIONS}
            />
            <FilterDropdown
              label="Status"
              all="All statuses"
              value={params.filters.status}
              onChange={(value) => params.setFilter("status", value)}
              options={STATUS_OPTIONS}
            />
          </>
        }
        empty={<EmptyState title="No accounts yet" action={addButton} />}
      />
      {status.dialog}
    </>
  );
}
