import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useState } from "react";
import { type UseFormRegisterReturn, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import { FormDialog } from "@/components/shared/form-dialog";
import { TextField } from "@/components/shared/form-fields";
import { ApiError } from "@/lib/api-client";
import { describeError, isUncertain } from "@/lib/form-errors";
import { formatAmount } from "@/lib/format";
import { requiredLine } from "@/lib/validation";
import { type PaymentDetails, useReversePayment } from "./api";
import { MONEY } from "./parties";

const schema = z.object({ reason: requiredLine(500), returned: z.string().nullable(), moved: z.string().nullable() });

/** A question without an answer chosen beforehand. The answer is kept in the audit log. */
function Question({
  legend,
  explanation,
  options,
  error,
  field,
}: {
  legend: string;
  explanation: ReactNode;
  options: { value: string; label: string }[];
  error?: string;
  field: UseFormRegisterReturn;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-xs text-muted-foreground">{explanation}</p>
      {options.map(({ value, label }) => (
        <label key={value} className="flex items-start gap-2 text-sm">
          <input type="radio" value={value} className="mt-0.5 size-4 accent-primary" {...field} />
          {label}
        </label>
      ))}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

/** Takes a whole receipt, supplier payment or refund back with an opposite entry. Nothing is deleted. */
export function ReversePaymentDialog({ payment, onClose }: { payment: PaymentDetails; onClose: () => void }) {
  const { kind, isRefund, noun } = MONEY[payment.paymentType];
  const reverse = useReversePayment(payment.id);
  /** The API asks this only for money from before the opening balance of its account. */
  const [asksMoved, setAsksMoved] = useState(false);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "", returned: null, moved: null },
  });
  const returned = useWatch({ control, name: "returned" });
  // Whoever got the money of a refund.
  const holder = kind === "customer" ? "customer" : "business";
  const returnedWords =
    kind === "customer" ? "it came back or was never paid out" : "it went back to the supplier or was never received";
  const wasRefunded = payment.allocations.some(({ releasedAt, target }) => !releasedAt && target.type === "PAYMENT");

  const submit = handleSubmit(async ({ reason, returned: answer, moved }) => {
    if (isRefund && answer === null) return setError("returned", { message: "Answer this question" });
    if (isRefund && answer !== "yes") return;
    if (asksMoved && moved === null) return setError("moved", { message: "Answer this question" });
    try {
      await reverse.mutateAsync({
        reason,
        ...(isRefund && { confirmMoneyReturned: true as const }),
        ...(asksMoved && { moneyMoved: moved === "yes" }),
      });
      toast.success(`${payment.paymentNumber} is reversed`);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.code === "MONEY_MOVED_REQUIRED") return setAsksMoved(true);
      const check = isUncertain(error)
        ? ". It may be reversed all the same: close this and look at its status. It cannot be reversed twice."
        : "";
      setError("root", { message: describeError(error) + check });
    }
  });

  const consequence = isRefund
    ? "The credits that it paid out are available again."
    : `The documents that it settled are unpaid again. ${
        wasRefunded ? "Part of it was refunded. That refund stays as it is, and its amount is owed again." : ""
      }`;
  return (
    <FormDialog
      title={`Reverse ${payment.paymentNumber}?`}
      description={`The whole ${noun} of ${formatAmount(payment.amount)} is taken back with an entry dated today. ${consequence} It stays on record, and this cannot be undone.`}
      submitLabel={`Reverse ${noun}`}
      error={
        errors.root?.message ??
        (returned === "no"
          ? `This refund cannot be reversed while the ${holder} has the money. The records would hide that.`
          : undefined)
      }
      isPending={isSubmitting}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {isRefund && (
        <Question
          legend={
            kind === "customer"
              ? "Did the money of this refund come back, or was it never paid out?"
              : "Did the money of this refund go back to the supplier, or was it never received?"
          }
          explanation="Your answer is kept in the audit log with your name."
          options={[
            { value: "yes", label: `Yes, ${returnedWords}` },
            { value: "no", label: `No, the ${holder} still has the money` },
          ]}
          error={errors.returned?.message}
          field={register("returned")}
        />
      )}
      {asksMoved && (
        <Question
          legend="Does money move now because of this reversal?"
          explanation="This is from before the opening balance of its cash or bank account, which already contains it. Your answer decides whether the account changes, and is kept in the audit log."
          options={[
            { value: "yes", label: "Yes, money moves now" },
            { value: "no", label: "No, the money never moved" },
          ]}
          error={errors.moved?.message}
          field={register("moved")}
        />
      )}
      <TextField label="Reason" required error={errors.reason?.message} {...register("reason")} />
    </FormDialog>
  );
}
