// What suppliers and customers have in common. It owns no table and has no endpoints.
export { type Warning, duplicateWarnings, rejectDuplicates, samePhones, MOBILE } from "./duplicates.ts";
export { IsMobile, IsPhone, ListPartiesDto, PartyDto, Required } from "./party.dto.ts";
export { IsPartyCode, lockNewParties, nextPartyCode } from "./party-code.ts";
export type { Party, PartyIdentity, PartyKind } from "./party.ts";
export { stateOf } from "./party-state.ts";
export { partyMatches } from "./party-search.ts";
