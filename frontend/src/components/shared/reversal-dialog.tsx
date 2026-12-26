import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { type UseFormRegisterReturn, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import { ApiError } from "@/lib/api-client";
import { describeError, isUncertain } from "@/lib/form-errors";
import { requiredLine } from "@/lib/validation";
import { FormDialog } from "./form-dialog";
import { TextField } from "./form-fields";

const schema = z.object({
  reason: requiredLine(500),
  condition: z.string().nullable(),
  moved: z.string().nullable(),
});

interface Choice {
  legend: string;
  explanation: string;
  yes: string;
  no: string;
}

/** A question without an answer chosen beforehand. The answer is kept in the audit log. */
function Question({
  choice: { legend, explanation, yes, no },
  error,
  field,
}: {
  choice: Choice;
  error?: string;
  field: UseFormRegisterReturn;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-xs text-muted-foreground">{explanation}</p>
      {[
        ["yes", yes],
        ["no", no],
      ].map(([value, label]) => (
        <label key={value} className="flex items-start gap-2 text-sm">
          <input type="radio" value={value} className="mt-0.5 size-4 accent-primary" {...field} />
          {label}
        </label>
      ))}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

const MOVED: Choice = {
  legend: "Does money move now because of this reversal?",
  explanation:
    "This is from before the opening balance of its cash or bank account, which already contains it. Your answer decides whether the account changes, and is kept in the audit log.",
  yes: "Yes, money moves now",
  no: "No, the money never moved",
};

/**
 * Takes a whole document that moved money back with an opposite entry. Nothing is deleted.
 *
 * @param number Of the document.
 * @param condition Must be true, or the reversal would be wrong. Nothing is sent until the user has said so.
 * @param movedExplanation What the answer means, if more than one account changes.
 * @param onReverse Gets `moneyMoved` only if the API asked for it.
 */
export function ReversalDialog({
  number,
  noun,
  description,
  condition,
  movedExplanation = MOVED.explanation,
  onReverse,
  onClose,
}: {
  number: string;
  noun: string;
  description: string;
  condition?: Choice & { refusal: string };
  movedExplanation?: string;
  onReverse: (request: { reason: string; moneyMoved?: boolean }) => Promise<unknown>;
  onClose: () => void;
}) {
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
    defaultValues: { reason: "", condition: null, moved: null },
  });
  const answer = useWatch({ control, name: "condition" });

  const submit = handleSubmit(async ({ reason, moved }) => {
    if (condition && answer === null) return setError("condition", { message: "Answer this question" });
    if (condition && answer !== "yes") return;
    if (asksMoved && moved === null) return setError("moved", { message: "Answer this question" });
    try {
      await onReverse({ reason, ...(asksMoved && { moneyMoved: moved === "yes" }) });
      toast.success(`${number} is reversed`);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.code === "MONEY_MOVED_REQUIRED") return setAsksMoved(true);
      const check = isUncertain(error)
        ? ". It may be reversed all the same: close this and look at its status. It cannot be reversed twice."
        : "";
      setError("root", { message: describeError(error) + check });
    }
  });

  return (
    <FormDialog
      title={`Reverse ${number}?`}
      description={description}
      submitLabel={`Reverse ${noun}`}
      error={errors.root?.message ?? (answer === "no" ? condition?.refusal : undefined)}
      isPending={isSubmitting}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {condition && <Question choice={condition} error={errors.condition?.message} field={register("condition")} />}
      {asksMoved && (
        <Question
          choice={{ ...MOVED, explanation: movedExplanation }}
          error={errors.moved?.message}
          field={register("moved")}
        />
      )}
      <TextField label="Reason" required error={errors.reason?.message} {...register("reason")} />
    </FormDialog>
  );
}
