import { Pencil } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/shared/data-table";
import { FormDialog } from "@/components/shared/form-dialog";
import { FormField } from "@/components/shared/form-fields";
import { PageHeader } from "@/components/shared/page-header";
import { SimpleSelect } from "@/components/shared/simple-select";
import { EmptyState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { describeError } from "@/lib/form-errors";
import { notifySaved } from "@/lib/notify";
import { AccountLink } from "./account-link";
import {
  type AccountOption,
  type PaymentMethod,
  useAccountOptions,
  usePaymentMethods,
  useSetDefaultAccount,
} from "./api";
import { ACCOUNT_KINDS } from "./labels";
import { fitsMethod } from "./method-options";

type Row = PaymentMethod & { account: AccountOption | undefined };

/** Which kind of account a payment method needs, as the API checks it. */
const accountNeeded = (method: PaymentMethod) =>
  (["CASH", "BANK"] as const)
    .filter((kind) => fitsMethod(method, { kind }))
    .map((kind) => ACCOUNT_KINDS[kind])
    .join(" or ")
    .toLowerCase();

function DefaultAccountDialog({
  method,
  accounts,
  onClose,
}: {
  method: Row;
  accounts: readonly AccountOption[];
  onClose: () => void;
}) {
  const save = useSetDefaultAccount();
  const [accountId, setAccountId] = useState(method.account?.id ?? "");
  const [error, setError] = useState<string>();
  const fitting = accounts.filter((account) => fitsMethod(method, account));
  return (
    <FormDialog
      title={`Default account of ${method.name}`}
      description="New payments and expenses use it unless another account is chosen. What is already recorded stays where it is."
      submitLabel="Save default account"
      error={save.error ? describeError(save.error) : undefined}
      isPending={save.isPending}
      onClose={onClose}
      onSubmit={() => {
        if (accountId === "") return setError("Choose an account");
        if (accountId === method.account?.id) return onClose();
        save.mutate(
          { methodId: method.id, accountId },
          {
            onSuccess: (saved) => {
              notifySaved(saved);
              onClose();
            },
          },
        );
      }}
    >
      <FormField
        label="Cash or bank account"
        required
        error={error}
        hint={
          fitting.length === 0
            ? `There is no active ${accountNeeded(method)}. Add one first.`
            : `This method needs a ${accountNeeded(method)}.`
        }
      >
        {(control) => (
          <SimpleSelect
            {...control}
            label="Cash or bank account"
            placeholder="Choose an account…"
            className="w-full bg-card"
            disabled={save.isPending || fitting.length === 0}
            value={accountId}
            onChange={(id) => {
              setAccountId(id);
              setError(undefined);
            }}
            options={fitting.map(({ id, name }) => ({ value: id, label: name }))}
          />
        )}
      </FormField>
    </FormDialog>
  );
}

/** Which cash or bank account each payment method of the business uses. */
export function DefaultAccountsPage() {
  const methods = usePaymentMethods();
  const accounts = useAccountOptions();
  const [editing, setEditing] = useState<Row>();
  const rows =
    methods.data && accounts.data
      ? methods.data.map((method) => ({
          ...method,
          account: accounts.data.find(({ defaultForMethodIds }) => defaultForMethodIds.includes(method.id)),
        }))
      : undefined;

  const columns: Column<Row>[] = [
    {
      id: "method",
      header: "Payment method",
      cell: (method) => (
        <>
          <span className="block font-medium">{method.name}</span>
          {/* On a phone only the dialog says it. */}
          <span className="hidden text-xs text-muted-foreground @md:block">Needs a {accountNeeded(method)}</span>
        </>
      ),
    },
    {
      id: "account",
      header: "Default account",
      isFlexible: true,
      cell: ({ account, status }) =>
        account ? (
          <>
            <span className="block truncate">
              <AccountLink account={account} />
            </span>
            <span className="block truncate text-xs text-muted-foreground">{ACCOUNT_KINDS[account.kind]}</span>
          </>
        ) : (
          <span className={status === "ACTIVE" ? "text-warning" : "text-muted-foreground"}>No active account</span>
        ),
    },
    { id: "status", header: "Status", hideBelow: "md", cell: ({ status }) => <StatusBadge status={status} /> },
    {
      id: "actions",
      header: "Actions",
      hideHeader: true,
      align: "right",
      cell: (method) =>
        // The API refuses a default account for an inactive method.
        method.status === "ACTIVE" && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Change the default account of ${method.name}`}
            onClick={() => setEditing(method)}
          >
            <Pencil />
            <span className="hidden @sm:inline">Change</span>
          </Button>
        ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Default accounts"
        description="Which cash or bank account each payment method uses unless another one is chosen."
      />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <DataTable
          label="Default accounts"
          columns={columns}
          rows={rows}
          rowKey={({ id }) => id}
          error={(methods.data ? null : methods.error) ?? (accounts.data ? null : accounts.error)}
          onRetry={() => {
            void methods.refetch();
            void accounts.refetch();
          }}
          empty={<EmptyState title="The business has no payment methods" />}
          skeletonRows={5}
        />
      </div>
      {editing && (
        <DefaultAccountDialog method={editing} accounts={accounts.data ?? []} onClose={() => setEditing(undefined)} />
      )}
    </>
  );
}
