import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { describeError, isUncertain } from "@/lib/form-errors";
import { type PaymentDetails, type PaymentType, useRecordMoney } from "./api";
import { CheckLinks } from "./check-links";
import { MONEY } from "./parties";
import { isRefused } from "./refusals";

/** Refusals that the user can answer, with the field of the API that says so. */
const QUESTIONS: Record<string, { field: string; title: string; confirmLabel: string }> = {
  POSSIBLE_DUPLICATE: {
    field: "confirmDuplicate",
    title: "Is this another one?",
    confirmLabel: "Record it as another one",
  },
  NEGATIVE_CASH_BALANCE: {
    field: "confirmNegativeBalance",
    title: "The cash account would be below zero",
    confirmLabel: "Record it anyway",
  },
};

/**
 * Records money once. It is reviewed first. If no usable answer arrives, it may be recorded or not. Then only the
 * same request can be sent, which the API answers with the same record instead of recording a second one. Another
 * request is possible after the user has checked and said that nothing was recorded.
 *
 * @param onRefused Shows a refusal in the form.
 */
export function useRecording({
  type,
  partyId,
  onRecorded,
  onRefused,
}: {
  type: PaymentType;
  partyId: string;
  onRecorded: (payment: PaymentDetails) => void;
  onRefused: (error: unknown) => void;
}) {
  const { kind, noun, list } = MONEY[type];
  const record = useRecordMoney(list);
  const [review, setReview] = useState<{ body: object; summary: ReactNode }>();
  const [question, setQuestion] = useState<{ body: object; code: string }>();
  const [unclear, setUnclear] = useState<{ body: object; message: string }>();
  const [isGivingUp, setIsGivingUp] = useState(false);

  const send = (body: object) =>
    record.mutate(body, {
      onSuccess: (payment) => {
        setUnclear(undefined);
        onRecorded(payment);
      },
      onError: (error) => {
        // Once unclear, only a refusal proves that nothing was recorded. A lost session or a limit does not.
        if (isUncertain(error) || (unclear && !isRefused(error))) {
          return setUnclear({ body, message: describeError(error) });
        }
        setUnclear(undefined);
        if (error instanceof ApiError && QUESTIONS[error.code]) return setQuestion({ body, code: error.code });
        onRefused(error);
      },
      onSettled: () => setReview(undefined),
    });

  const asked = question && QUESTIONS[question.code];
  return {
    /** Asks the user to compare the request with what happened, and then sends it. */
    ask: (body: object, summary: ReactNode) => setReview({ body, summary }),
    isPending: record.isPending,
    /** Nothing may be changed meanwhile, or the next request would be another one. */
    isLocked: record.isPending || unclear !== undefined,
    notice: unclear && (
      <Alert role="alert" className="border-warning/40">
        <TriangleAlert className="text-warning" />
        <AlertTitle>This {noun} may already be recorded</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>
            {unclear.message} No clear answer arrived, so nobody knows yet whether it was saved. Send it again: if it
            was recorded, you get the same {noun} back and nothing is recorded twice. Or look for it first.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={record.isPending} onClick={() => send(unclear.body)}>
              Send the same {noun} again
            </Button>
            <CheckLinks kind={kind} list={list} partyId={partyId} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={record.isPending}
              onClick={() => setIsGivingUp(true)}
            >
              It was not recorded, change it
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    ),
    dialogs: (
      <>
        <ConfirmDialog
          open={review !== undefined}
          title={`Record this ${noun}?`}
          confirmLabel={`Record ${noun}`}
          cancelLabel="Go back"
          variant="default"
          isPending={record.isPending}
          onCancel={() => setReview(undefined)}
          onConfirm={() => review && send(review.body)}
        >
          {review?.summary}
          <span className="mt-2 block">
            Record it only if the money has really moved. Shop ERP does not collect or send money. It cannot be edited
            afterwards, only reversed.
          </span>
        </ConfirmDialog>
        <ConfirmDialog
          open={asked !== undefined}
          title={asked?.title ?? ""}
          confirmLabel={asked?.confirmLabel ?? ""}
          cancelLabel="Do not record"
          isPending={record.isPending}
          onCancel={() => setQuestion(undefined)}
          onConfirm={() => {
            if (!question || !asked) return;
            setQuestion(undefined);
            send({ ...question.body, [asked.field]: true });
          }}
        >
          {question?.code === "POSSIBLE_DUPLICATE"
            ? `A ${noun} that looks the same, or that has the same bank reference, is already recorded. Nothing was saved now. Record this one only if the money moved a second time.`
            : "According to the records, there is not that much cash, so something is probably missing. Nothing was saved now."}
        </ConfirmDialog>
        <ConfirmDialog
          open={isGivingUp}
          title={`Did you check that the ${noun} is not recorded?`}
          confirmLabel="It is not recorded"
          onCancel={() => setIsGivingUp(false)}
          onConfirm={() => {
            setIsGivingUp(false);
            setUnclear(undefined);
          }}
        >
          Look in the list or in the ledger first. If it is recorded and you enter it again, the same money counts
          twice.
        </ConfirmDialog>
      </>
    ),
  };
}
