import { RecordSelect } from "@/components/shared/record-select";
import { customers } from "@/features/customers";
import { suppliers } from "@/features/suppliers";
import type { PartyKind } from "./api";
import { PARTIES } from "./parties";

/** Chooses a customer or a supplier, active or not: money of an inactive one can still be settled. */
export function PartySelect({
  kind,
  ...props
}: {
  kind: PartyKind;
  value: string;
  onChange: (id: string) => void;
  noneLabel?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const label = PARTIES[kind].label;
  const common = { label, placeholder: `Choose a ${kind}…`, ...props };
  return kind === "customer" ? (
    <RecordSelect resource={customers} describe={({ customerCode }) => customerCode} {...common} />
  ) : (
    <RecordSelect resource={suppliers} describe={({ supplierCode }) => supplierCode} {...common} />
  );
}
