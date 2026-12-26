import { useRecording } from "@/components/shared/use-recording";
import { MatchingRecord } from "@/features/cash-bank";
import { useCan } from "@/lib/permissions";
import { type PaymentDetails, type PaymentType, useRecordMoney } from "./api";
import { MONEY, PARTIES } from "./parties";

/** Records a receipt, supplier payment or refund once. See {@link useRecording}. */
export function useMoneyRecording({
  type,
  partyId,
  ...callbacks
}: {
  type: PaymentType;
  partyId: string;
  onRecorded: (payment: PaymentDetails) => void;
  onRefused: (error: unknown) => void;
}) {
  const { kind, noun, list } = MONEY[type];
  const can = useCan();
  const party = `${kind}Id=${partyId}`;
  return useRecording({
    ...callbacks,
    noun,
    record: useRecordMoney(list),
    describeMatch: (refusal) => <MatchingRecord refusal={refusal} />,
    links: [
      ...(can("payments:view") ? [{ to: `${list}?${party}`, label: "Look in the list" }] : []),
      ...(can(...PARTIES[kind].ledger) ? [{ to: `/${kind}-ledger?${party}`, label: "Look in the ledger" }] : []),
    ],
  });
}
