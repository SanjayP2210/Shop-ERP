import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Exact } from "@/lib/amounts";
import { describeError } from "@/lib/form-errors";
import { formatMoney } from "@/lib/format";
import { notifyError, notifySaved } from "@/lib/notify";
import { type Account, useSetAccountStatus } from "./api";

/** What stands in the way of deactivating an account, as far as this page knows. The API decides. */
const obstaclesOf = ({ balance, defaultFor }: Account) => [
  ...(new Exact(balance).isZero()
    ? []
    : [`Its balance is ${formatMoney(balance)}. It has to be zero first, so transfer the money to another account.`]),
  ...(defaultFor.length === 0
    ? []
    : [
        `It is the default account of ${defaultFor.map(({ name }) => name).join(", ")}. Active payment methods need another default account first.`,
      ]),
];

/** Activates and deactivates accounts. If the API refuses to deactivate one, its reason stays in the dialog. */
export function useAccountStatus() {
  const change = useSetAccountStatus();
  const [account, setAccount] = useState<Account>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  return {
    isPending: change.isPending,
    toggle: (chosen: Account) => {
      if (chosen.status === "INACTIVE") {
        return change.mutate({ id: chosen.id, status: "ACTIVE" }, { onSuccess: notifySaved, onError: notifyError });
      }
      setAccount(chosen);
      setError(undefined);
      setOpen(true);
    },
    dialog: account && (
      <ConfirmDialog
        open={open}
        title={`Deactivate ${account.name}?`}
        confirmLabel="Deactivate account"
        isPending={change.isPending}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          change.mutate(
            { id: account.id, status: "INACTIVE" },
            {
              onSuccess: (saved) => {
                notifySaved(saved);
                setOpen(false);
              },
              onError: (failure) => setError(describeError(failure)),
            },
          )
        }
      >
        It can no longer be chosen for payments, expenses, transfers or adjustments. Its statement stays, and what was
        recorded in it can still be reversed. You can activate it again later.
        {obstaclesOf(account).map((obstacle) => (
          <span key={obstacle} className="mt-2 block text-warning">
            {obstacle}
          </span>
        ))}
        {error && (
          <span role="alert" className="mt-2 block font-medium text-destructive">
            {error}
          </span>
        )}
      </ConfirmDialog>
    ),
  };
}
