import { invalid } from "../../common/errors.ts";

/**
 * The state of a new party, which decides between CGST with SGST and IGST. If it was not entered, it is the one that
 * the GSTIN starts with, and without a GSTIN that of the business, where most of its customers and suppliers are.
 */
export function stateOf(
  { stateCode, gstin }: { stateCode?: string; gstin?: string | null },
  business: { stateCode: string | null },
): string {
  const state = stateCode ?? gstin?.slice(0, 2) ?? business.stateCode;
  if (!state) throw invalid("STATE_REQUIRED", "stateCode", "Choose the state, because that of the business is not set");
  return state;
}
