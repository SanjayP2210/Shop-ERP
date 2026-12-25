import type { RecordStatus } from "../../generated/prisma/enums.ts";

export type PartyKind = "customer" | "supplier";

/** Whose ledger it is, and who receives or pays money. */
export interface Party {
  kind: PartyKind;
  id: string;
}

/** A customer or supplier as payments and ledgers name them. */
export interface PartyIdentity {
  id: string;
  code: string;
  name: string;
  status: RecordStatus;
}
