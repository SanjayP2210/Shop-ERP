/** Names of the API, in its paths and permissions. Users read "debtor" and "creditor". */
export type PartyNoun = "supplier" | "customer";

export const partyWord = (noun: PartyNoun) => (noun === "customer" ? "debtor" : "creditor");
export const partyLabel = (noun: PartyNoun) => (noun === "customer" ? "Debtor" : "Creditor");
