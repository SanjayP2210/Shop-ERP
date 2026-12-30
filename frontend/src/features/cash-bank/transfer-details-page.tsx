import { Undo2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Row } from "@/components/shared/amounts";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { ReversalDialog } from "@/components/shared/reversal-dialog";
import { ReversedNotice } from "@/components/shared/reversed-notice";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { formatDate, formatMoney, formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { AccountLink } from "./account-link";
import { useReverseTransfer, useTransfer } from "./api";

/** A transfer is never edited, only reversed. */
export function AccountTransferDetailsPage() {
  const { id = "" } = useParams();
  const { data: transfer, error, refetch } = useTransfer(id);
  const reverse = useReverseTransfer();
  const nameOf = useUserName();
  const mayReverse = useCan()("account-transactions:reverse");
  const [isReversing, setIsReversing] = useState(false);

  if (error && !transfer) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!transfer) return <LoadingSkeleton lines={8} />;

  const { transferNumber, fromAccount, toAccount } = transfer;
  const amount = formatMoney(transfer.amount);
  return (
    <>
      <PageHeader
        title={transferNumber}
        description={`Transfer from ${fromAccount.name} to ${toAccount.name}`}
        parents={[{ label: "Account transfers", to: "/account-transfers" }]}
        badge={<StatusBadge status={transfer.status} />}
        actions={
          mayReverse &&
          transfer.status === "POSTED" && (
            <Button variant="outline" onClick={() => setIsReversing(true)}>
              <Undo2 /> Reverse
            </Button>
          )
        }
      />
      <ReversedNotice record={transfer} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Transfer">
          <DetailsList>
            <Detail label="From account">
              <AccountLink account={fromAccount} />
            </Detail>
            <Detail label="To account">
              <AccountLink account={toAccount} />
            </Detail>
            <Detail label="Date">{formatDate(transfer.transferDate)}</Detail>
            <Detail label="Reference number">{transfer.referenceNumber ?? undefined}</Detail>
            <Detail label="Recorded" wide>
              {[formatTimestamp(transfer.createdAt), nameOf(transfer.createdById)].filter(Boolean).join(", by ")}
            </Detail>
            <Detail label="Notes" wide>
              {transfer.notes ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Amount">
          <dl className="space-y-1.5 text-sm">
            <Row label="Transferred" value={amount} isTotal />
          </dl>
          {[fromAccount, toAccount].map((account) => (
            <Link
              key={account.id}
              to={`/account-statements?accountId=${account.id}`}
              className="mt-3 block text-sm hover:underline"
            >
              Statement of {account.name}
            </Link>
          ))}
        </DetailsCard>
      </div>
      {isReversing && (
        <ReversalDialog
          number={transferNumber}
          noun="transfer"
          description={`The whole transfer of ${amount} is taken back with an entry dated today in both accounts: ${toAccount.name} goes down, and ${fromAccount.name} goes up. It stays on record, and this cannot be undone.`}
          movedExplanation="This is from before the opening balance of one of its accounts, which already contains it. Your answer decides whether that account changes. An account that did not open later changes in any case. The answer is kept in the audit log."
          onReverse={(request) => reverse.mutateAsync({ id, ...request })}
          onClose={() => setIsReversing(false)}
        />
      )}
    </>
  );
}
