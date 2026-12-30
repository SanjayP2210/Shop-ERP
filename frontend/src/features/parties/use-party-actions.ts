import { useStatusChange } from "@/components/shared/use-status-change";
import { useCan } from "@/lib/permissions";
import type { Resource } from "@/lib/resource";
import { type PartyNoun, partyWord } from "./nouns";
import type { PartyRecord } from "./schemas";

/** What the user may do with suppliers or customers. Activating needs the permission to deactivate (AD-31). */
export function usePartyActions<Row extends PartyRecord>(
  noun: PartyNoun,
  resource: Pick<Resource<PartyRecord, Row, object>, "useSetStatus">,
) {
  const can = useCan();
  const status = useStatusChange(
    resource.useSetStatus(),
    partyWord(noun),
    `The ${partyWord(noun)} can no longer be chosen in new documents. Existing documents and balances stay.`,
  );
  return { ...status, canEdit: can(`${noun}s:update`), canToggle: can(`${noun}s:deactivate`) };
}
