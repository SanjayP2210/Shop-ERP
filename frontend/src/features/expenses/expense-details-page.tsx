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
import { AccountLink } from "@/features/cash-bank";
import { useUserName } from "@/lib/business";
import { formatDate, formatMoney, formatTimestamp } from "@/lib/format";
import { VIEW_ACCOUNTS, useCan } from "@/lib/permissions";
import { useExpense, useReverseExpense } from "./api";
import { TAXES, gstOf } from "./gst";

/** An expense is never edited. A wrong one is reversed and recorded again. */
export function ExpenseDetailsPage() {
  const { id = "" } = useParams();
  const { data: expense, error, refetch } = useExpense(id);
  const reverse = useReverseExpense();
  const nameOf = useUserName();
  const mayReverse = useCan()("expenses:reverse");
  const [isReversing, setIsReversing] = useState(false);

  if (error && !expense) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!expense) return <LoadingSkeleton lines={10} />;

  const { expenseNumber, category, financialAccount: account, payeeName, billNumber, billDate } = expense;
  const amount = formatMoney(expense.amount);
  const gst = gstOf(expense);
  return (
    <>
      <PageHeader
        title={expenseNumber}
        description={[category.name, payeeName].filter(Boolean).join(" · ")}
        parents={[{ label: "Expenses", to: "/expenses" }]}
        badge={<StatusBadge status={expense.status} />}
        actions={
          mayReverse &&
          expense.status === "POSTED" && (
            <Button variant="outline" onClick={() => setIsReversing(true)}>
              <Undo2 /> Reverse
            </Button>
          )
        }
      />
      <ReversedNotice record={expense}>
        <PermissionGuard require={["expenses:create"]}>
          <Link to="/expenses/new" className="font-medium hover:underline">
            Record the correct expense
          </Link>
        </PermissionGuard>
      </ReversedNotice>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Expense">
          <DetailsList>
            <Detail label="Category">{category.name}</Detail>
            <Detail label="Paid to">{payeeName ?? undefined}</Detail>
            <Detail label="Description" wide>
              {expense.description ?? undefined}
            </Detail>
            <Detail label="Date of payment">{formatDate(expense.expenseDate)}</Detail>
            <Detail label="Payment method">{expense.paymentMethod.name}</Detail>
            <Detail label="Cash or bank account">
              <AccountLink account={account} />
            </Detail>
            <Detail label={expense.chequeDate ? "Cheque number" : "Reference number"}>
              {expense.referenceNumber ?? undefined}
            </Detail>
            {expense.chequeDate && <Detail label="Cheque date">{formatDate(expense.chequeDate)}</Detail>}
            <Detail label="Recorded" wide>
              {[formatTimestamp(expense.createdAt), nameOf(expense.createdById)].filter(Boolean).join(", by ")}
            </Detail>
            <Detail label="Notes" wide>
              {expense.notes ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Bill and GST">
          <DetailsList>
            <Detail label="Bill number">{billNumber ?? undefined}</Detail>
            <Detail label="Bill date">{billDate ? formatDate(billDate) : undefined}</Detail>
            <Detail label="GSTIN of the payee" wide>
              {expense.payeeGstin ?? undefined}
            </Detail>
          </DetailsList>
          <dl className="mt-4 space-y-1.5 border-t pt-4 text-sm">
            {gst === "NONE" ? (
              <Row label="GST" value="No GST" />
            ) : (
              <>
                <Row label="Taxable amount" value={formatMoney(expense.taxableAmount ?? "0")} />
                {TAXES[gst].map(({ name, label }) => (
                  <Row key={name} label={label} value={formatMoney(expense[name] ?? "0")} />
                ))}
                <Row label="Round-off" value={formatMoney(expense.roundOff ?? "0")} />
              </>
            )}
            <Row label="Amount paid" value={amount} isTotal />
          </dl>
          <PermissionGuard require={VIEW_ACCOUNTS}>
            <Link to={`/account-statements?accountId=${account.id}`} className="mt-4 block text-sm hover:underline">
              Statement of {account.name}
            </Link>
          </PermissionGuard>
        </DetailsCard>
      </div>
      {isReversing && (
        <ReversalDialog
          number={expenseNumber}
          noun="expense"
          description={`The whole expense of ${amount} is taken back with an entry dated today, and ${account.name} goes up again. It stays on record, and this cannot be undone. If it was entered wrongly, record the correct one afterwards.`}
          onReverse={(request) => reverse.mutateAsync({ id, ...request })}
          onClose={() => setIsReversing(false)}
        />
      )}
    </>
  );
}
