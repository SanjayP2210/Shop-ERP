import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useCan } from "@/lib/permissions";
import type { PartyKind } from "./api";
import { PARTIES } from "./parties";

/** In new tabs, so that the request that is still unclear is not lost. */
export function CheckLinks({ kind, list, partyId }: { kind: PartyKind; list: string; partyId: string }) {
  const can = useCan();
  const links = [
    ...(can("payments:view") ? [{ to: `${list}?${kind}Id=${partyId}`, label: "Look in the list" }] : []),
    ...(can(...PARTIES[kind].ledger)
      ? [{ to: `/${kind}-ledger?${kind}Id=${partyId}`, label: "Look in the ledger" }]
      : []),
  ];
  return links.map(({ to, label }) => (
    <Button key={to} asChild size="sm" variant="outline">
      <Link to={to} target="_blank" rel="noopener">
        {label}
      </Link>
    </Button>
  ));
}
