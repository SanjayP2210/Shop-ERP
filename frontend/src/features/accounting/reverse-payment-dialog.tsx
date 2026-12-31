import { ReversalDialog } from "@/components/shared/reversal-dialog";
import { formatAmount } from "@/lib/format";
import { type PaymentDetails, useReversePayment } from "./api";
import { MONEY, PARTIES } from "./parties";

/** Takes a whole receipt, supplier payment or refund back with an opposite entry. Nothing is deleted. */
export function ReversePaymentDialog({ payment, onClose }: { payment: PaymentDetails; onClose: () => void }) {
  const { kind, isRefund, noun } = MONEY[payment.paymentType];
  const reverse = useReversePayment();
  // Whoever got the money of a refund.
  const holder = kind === "customer" ? PARTIES[kind].noun : "business";
  const wasRefunded = payment.allocations.some(({ releasedAt, target }) => !releasedAt && target.type === "PAYMENT");
  const consequence = isRefund
    ? "The credits that it paid out are available again."
    : `The documents that it settled are unpaid again. ${
        wasRefunded ? "Part of it was refunded. That refund stays as it is, and its amount is owed again." : ""
      }`;
  return (
    <ReversalDialog
      number={payment.paymentNumber}
      noun={noun}
      description={`The whole ${noun} of ${formatAmount(payment.amount)} is taken back with an entry dated today. ${consequence} It stays on record, and this cannot be undone.`}
      condition={
        isRefund
          ? {
              legend:
                kind === "customer"
                  ? "Did the money of this refund come back, or was it never paid out?"
                  : "Did the money of this refund go back to the creditor, or was it never received?",
              explanation: "Your answer is kept in the audit log with your name.",
              yes:
                kind === "customer"
                  ? "Yes, it came back or was never paid out"
                  : "Yes, it went back to the creditor or was never received",
              no: `No, the ${holder} still has the money`,
              refusal: `This refund cannot be reversed while the ${holder} has the money. The records would hide that.`,
            }
          : undefined
      }
      onReverse={(request) =>
        reverse.mutateAsync({
          id: payment.id,
          ...request,
          // Nothing is sent before the user has said so.
          ...(isRefund && { confirmMoneyReturned: true as const }),
        })
      }
      onClose={onClose}
    />
  );
}
