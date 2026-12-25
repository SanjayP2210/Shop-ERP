// What suppliers and customers have in common. It owns no table and has no endpoints.
export { type Warning, duplicateWarnings, rejectDuplicates } from "./duplicates.ts";
export { ListPartiesDto, PartyDto, Required } from "./party.dto.ts";
export { IsPartyCode, nextPartyCode } from "./party-code.ts";
export type { Party, PartyIdentity, PartyKind } from "./party.ts";
export { partyMatches } from "./party-search.ts";
