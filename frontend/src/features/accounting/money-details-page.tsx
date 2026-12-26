import { HandCoins, Undo2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Row } from "@/components/shared/amounts";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { isPositive } from "@/lib/amounts";
import { useUserName } from "@/lib/business";
import { formatAmount, formatDate, formatTimestamp } from "@/lib/format";
import { useCan } from "@/lib/permissions";
import { AllocateDialog, AllocationsTable } from "./allocations";
import { usePayment } from "./api";
import { MONEY, PARTIES } from "./parties";
import { ReversePaymentDialog } from "./reverse-payment-dialog";

/** A receipt, supplier payment or refund. It is never edited, only reversed. */
export function MoneyDetailsPage() {
  const { id = "" } = useParams();
  const { data: payment, error, refetch } = usePayment(id);
  const can = useCan();
  const nameOf = useUserName();
  const [dialog, setDialog] = useState<"allocate" | "reverse">();

  if (error && !payment) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!payment) return <LoadingSkeleton lines={10} />;

  const { kind, isRefund, noun, title, list } = MONEY[payment.paymentType];
  const { party, amount, allocatedAmount, unallocatedAmount } = payment;
  const { amounts, ledger, view } = PARTIES[kind];
  const isPosted = payment.status === "POSTED";
  const left = isPosted && unallocatedAmount && isPositive(unallocatedAmount) ? unallocatedAmount : undefined;
  const refund = MONEY[kind === "customer" ? "CUSTOMER_REFUND" : "SUPPLIER_REFUND"];
  const settling = MONEY[kind === "customer" ? "CUSTOMER_RECEIPT" : "SUPPLIER_PAYMENT"];

  return (
    <>
      <PageHeader
        title={payment.paymentNumber}
        description={`${PARTIES[kind].label} ${noun} · ${party.name}`}
        parents={[{ label: title, to: list }]}
        badge={<StatusBadge status={payment.status} />}
        actions={
          <>
            {isPosted && can("payments:reverse", ...amounts) && (
              <Button variant="outline" onClick={() => setDialog("reverse")}>
                <Undo2 /> Reverse
              </Button>
            )}
            {left && !isRefund && can(...refund.createNeeds) && (
              <Button variant="outline" asChild>
                <Link to={`${refund.create}?${kind}Id=${party.id}`}>Refund advance</Link>
              </Button>
            )}
            {left && !isRefund && can("payments:allocate", ...ledger) && (
              <Button onClick={() => setDialog("allocate")}>
                <HandCoins /> Allocate advance
              </Button>
            )}
          </>
        }
      />
      {payment.status === "REVERSED" && (
        <Alert role="note" className="mb-4">
          <AlertDescription>
            <p>
              Reversed
              {payment.reversedAt && ` on ${formatTimestamp(payment.reversedAt)}`}
              {nameOf(payment.reversedById) && ` by ${nameOf(payment.reversedById)}`}: {payment.reversalReason}
            </p>
          </AlertDescription>
        </Alert>
      )}
      {left && isRefund && (
        <Alert role="note" className="mb-4">
          <AlertDescription>
            <p>
              {formatAmount(left)} of this refund is owed again, because a payment that covered it was reversed. When
              the money comes, record it as a {settling.noun} and allocate it to this refund.
            </p>
            {can(...settling.createNeeds) && (
              <Link to={`${settling.create}?${kind}Id=${party.id}`} className="font-medium hover:underline">
                Record a {settling.noun}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title={PARTIES[kind].label + " " + noun}>
          <DetailsList>
            <Detail label={PARTIES[kind].label}>
              {can(view) ? (
                <Link to={`/${kind}s/${party.id}`} className="hover:underline">
                  {party.name}
                </Link>
              ) : (
                party.name
              )}{" "}
              ({party.code})
            </Detail>
            <Detail label="Date">{formatDate(payment.paymentDate)}</Detail>
            <Detail label="Payment method">{payment.paymentMethod.name}</Detail>
            <Detail label="Cash or bank account">{payment.financialAccount?.name}</Detail>
            <Detail label={payment.chequeDate ? "Cheque number" : "Reference number"}>
              {payment.referenceNumber ?? undefined}
            </Detail>
            {payment.chequeDate && <Detail label="Cheque date">{formatDate(payment.chequeDate)}</Detail>}
            <Detail label="Recorded">
              {[formatTimestamp(payment.createdAt), nameOf(payment.createdById)].filter(Boolean).join(", by ")}
            </Detail>
            <Detail label="Notes" wide>
              {payment.notes ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Amounts">
          {amount === undefined ? (
            <p className="text-sm text-muted-foreground">Your role does not show what suppliers are paid.</p>
          ) : (
            <dl className="space-y-1.5 text-sm">
              <Row label="Amount" value={formatAmount(amount)} />
              <Row label={isRefund ? "Covered by credits" : "Allocated"} value={formatAmount(allocatedAmount)} />
              <Row label={isRefund ? "Owed again" : "Unused advance"} value={formatAmount(unallocatedAmount)} isTotal />
            </dl>
          )}
          {can(...ledger) && (
            <Link to={`/${kind}-ledger?${kind}Id=${party.id}`} className="mt-4 block text-sm hover:underline">
              {PARTIES[kind].label} ledger
            </Link>
          )}
        </DetailsCard>
      </div>
      <div className="mt-4">
        <DetailsCard title={isRefund ? "Paid out from" : "Allocations"} isFlush>
          <AllocationsTable allocations={payment.allocations} kind={kind} show={isRefund ? "source" : "target"} />
        </DetailsCard>
      </div>
      {dialog === "allocate" && (
        <AllocateDialog
          kind={kind}
          partyId={party.id}
          source={{ type: "PAYMENT", id: payment.id }}
          name={payment.paymentNumber}
          available={left ?? "0"}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === "reverse" && <ReversePaymentDialog payment={payment} onClose={() => setDialog(undefined)} />}
    </>
  );
}
