import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { isPositive } from "@/lib/amounts";
import { useCan } from "@/lib/permissions";
import { AllocateDialog } from "./allocations";
import { MONEY, PARTIES } from "./parties";

/** What can be done with the credit that is left of a credit note: allocate it, or record that it was refunded. */
export function CreditNoteActions({
  customerId,
  returnId,
  number,
  available,
}: {
  customerId: string;
  returnId: string;
  number: string;
  available: string;
}) {
  const can = useCan();
  const [isAllocating, setIsAllocating] = useState(false);
  if (!isPositive(available)) return null;
  const refund = MONEY.CUSTOMER_REFUND;
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {can("payments:allocate", ...PARTIES.customer.ledger) && (
        <Button size="sm" variant="outline" onClick={() => setIsAllocating(true)}>
          Allocate credit
        </Button>
      )}
      {can(...refund.createNeeds) && (
        <Button size="sm" variant="outline" asChild>
          <Link to={`${refund.create}?customerId=${customerId}`}>Record a refund</Link>
        </Button>
      )}
      {isAllocating && (
        <AllocateDialog
          kind="customer"
          partyId={customerId}
          source={{ type: "SALES_RETURN", id: returnId }}
          name={number}
          available={available}
          onClose={() => setIsAllocating(false)}
        />
      )}
    </div>
  );
}
