import { Undo2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Row } from "@/components/shared/amounts";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ReversalDialog } from "@/components/shared/reversal-dialog";
import { ReversedNotice } from "@/components/shared/reversed-notice";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { useUserName } from "@/lib/business";
import { formatDate, formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { AccountLink } from "./account-link";
import { useAdjustment, useReverseAdjustment } from "./api";
import { ADJUSTMENT_KINDS, ENTRY_TYPES, formatChange } from "./labels";

/** An adjustment is never edited, only reversed. */
export function AccountAdjustmentDetailsPage() {
  const { id = "" } = useParams();
  const { data: adjustment, error, refetch } = useAdjustment(id);
  const reverse = useReverseAdjustment();
  const nameOf = useUserName();
  const mayReverse = useCan()("account-transactions:reverse");
  const [isReversing, setIsReversing] = useState(false);

  if (error && !adjustment) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!adjustment) return <LoadingSkeleton lines={8} />;

  const { adjustmentNumber, adjustmentType, financialAccount: account } = adjustment;
  const type = ENTRY_TYPES[adjustmentType] ?? adjustmentType;
  const isOpening = adjustmentType === "OPENING_BALANCE";
  return (
    <>
      <PageHeader
        title={adjustmentNumber}
        description={`${type} · ${account.name}`}
        parents={[{ label: "Account adjustments", to: "/account-adjustments" }]}
        badge={<StatusBadge status={adjustment.status} />}
        actions={
          mayReverse &&
          adjustment.status === "POSTED" && (
            <Button variant="outline" onClick={() => setIsReversing(true)}>
              <Undo2 /> Reverse
            </Button>
          )
        }
      />
      <ReversedNotice record={adjustment}>
        {isOpening && (
          <PermissionGuard require={["account-transactions:create"]}>
            <Link
              to={`/account-adjustments/new?adjustmentType=OPENING_BALANCE&financialAccountId=${account.id}`}
              className="font-medium hover:underline"
            >
              Enter the correct opening balance
            </Link>
          </PermissionGuard>
        )}
      </ReversedNotice>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Adjustment">
          <DetailsList>
            <Detail label="Type">{type}</Detail>
            <Detail label="Account">
              <AccountLink account={account} />
            </Detail>
            <Detail label={isOpening ? "Opening date" : "Date"}>{formatDate(adjustment.adjustmentDate)}</Detail>
            <Detail label="Recorded">
              {[formatTimestamp(adjustment.createdAt), nameOf(adjustment.createdById)].filter(Boolean).join(", by ")}
            </Detail>
            <Detail label="Notes" wide>
              {adjustment.notes ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Amount">
          <dl className="space-y-1.5 text-sm">
            <Row
              label={isOpening ? "Opening balance" : "Change of the balance"}
              value={formatChange(adjustment)}
              isTotal
            />
          </dl>
          <p className="mt-4 text-sm text-muted-foreground">{ADJUSTMENT_KINDS[adjustmentType].explanation}</p>
          <Link to={`/account-statements?accountId=${account.id}`} className="mt-3 block text-sm hover:underline">
            Statement of {account.name}
          </Link>
        </DetailsCard>
      </div>
      {isReversing && (
        <ReversalDialog
          number={adjustmentNumber}
          noun="adjustment"
          description={
            isOpening
              ? `The opening balance of ${account.name} is taken back on its own date, ${formatDate(adjustment.adjustmentDate)}. Until another one is entered, everything that was ever recorded in the account counts. It stays on record, and this cannot be undone.`
              : `The whole adjustment of ${formatChange(adjustment)} is taken back with an entry dated today. It stays on record, and this cannot be undone.`
          }
          onReverse={(request) => reverse.mutateAsync({ id, ...request })}
          onClose={() => setIsReversing(false)}
        />
      )}
    </>
  );
}
