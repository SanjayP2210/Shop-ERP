import type { UseMutationResult } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { describeError, isRefused, isUncertain } from "@/lib/form-errors";
import { ConfirmDialog } from "./confirm-dialog";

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

const MONEY_HAS_MOVED =
  "Record it only if the money has really moved. ShopLedgix does not collect or send money. It cannot be edited afterwards, only reversed.";

/**
 * Records money once. It is reviewed first. If no usable answer arrives, it may be recorded or not. Then only the
 * same request can be sent, which the API answers with the same record instead of recording a second one. Another
 * request is possible after the user has checked and said that nothing was recorded.
 *
 * @param noun What is recorded, for example "receipt".
 * @param links Where the user can look for it.
 * @param places The same places in words.
 * @param consequence What recording it means.
 * @param describeMatch What the API found that looks the same.
 * @param onRefused Shows a refusal in the form.
 */
export function useRecording<Details>({
  noun,
  record,
  links,
  places = "in the list or in the ledger",
  consequence = MONEY_HAS_MOVED,
  describeMatch,
  onRecorded,
  onRefused,
}: {
  noun: string;
  record: UseMutationResult<Details, Error, object>;
  links: readonly { to: string; label: string }[];
  places?: string;
  consequence?: string;
  describeMatch?: (refusal: ApiError) => ReactNode;
  onRecorded: (details: Details) => void;
  onRefused: (error: unknown) => void;
}) {
  const [review, setReview] = useState<{ body: object; summary: ReactNode }>();
  const [question, setQuestion] = useState<{ body: object; refusal: ApiError }>();
  const [unclear, setUnclear] = useState<{ body: object; message: string }>();
  const [isGivingUp, setIsGivingUp] = useState(false);

  const send = (body: object) =>
    record.mutate(body, {
      onSuccess: (details) => {
        setUnclear(undefined);
        onRecorded(details);
      },
      onError: (error) => {
        // Once unclear, only a refusal proves that nothing was recorded. A lost session or a limit does not.
        if (isUncertain(error) || (unclear && !isRefused(error))) {
          return setUnclear({ body, message: describeError(error) });
        }
        setUnclear(undefined);
        if (error instanceof ApiError && QUESTIONS[error.code]) return setQuestion({ body, refusal: error });
        onRefused(error);
      },
      onSettled: () => setReview(undefined),
    });

  const asked = question && QUESTIONS[question.refusal.code];
  const article = /^[aeiou]/.test(noun) ? "An" : "A";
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
            {/* In new tabs, so that the request that is still unclear is not lost. */}
            {links.map(({ to, label }) => (
              <Button key={to} asChild size="sm" variant="outline">
                <Link to={to} target="_blank" rel="noopener">
                  {label}
                </Link>
              </Button>
            ))}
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
          <span className="mt-2 block">{consequence}</span>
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
          {question?.refusal.code === "POSSIBLE_DUPLICATE" ? (
            <>
              {article} {noun} that looks the same, or something with the same bank reference, is already recorded.
              Nothing was saved now. Record this one only if the money moved a second time.
              {describeMatch?.(question.refusal)}
            </>
          ) : (
            "According to the records, there is not that much cash, so something is probably missing. Nothing was saved now."
          )}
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
          Look {places} first. If it is recorded and you enter it again, the same money counts twice.
        </ConfirmDialog>
      </>
    ),
  };
}
