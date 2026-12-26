import { BookOpen, MapPin, ReceiptText } from "lucide-react";
import { Link, useParams } from "react-router";
import { DetailsCard } from "@/components/shared/details";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PartyDetails, usePartyActions } from "@/features/parties";
import { stateLabel } from "@/lib/gst-states";
import { notifyError, notifySaved } from "@/lib/notify";
import { CUSTOMER_TYPES, type Customer, customers } from "./api";
import { CUSTOMERS_CRUMB } from "./crumb";

function ShippingAddresses({ customer, canEdit }: { customer: Customer; canEdit: boolean }) {
  const update = customers.useUpdate();
  const addresses = customer.shippingAddresses;
  const makeDefault = (id: string) =>
    update.mutate(
      {
        id: customer.id,
        changes: { shippingAddresses: addresses.map((address) => ({ ...address, isDefault: address.id === id })) },
      },
      { onSuccess: notifySaved, onError: notifyError },
    );

  if (addresses.length === 0) {
    return <p className="text-sm text-muted-foreground">None. Goods go to the billing address.</p>;
  }
  return (
    <ul className="divide-y">
      {addresses.map(({ id, label, address, stateCode, isDefault }) => (
        <li key={id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">
              {label} {isDefault && <Badge variant="secondary">Default</Badge>}
            </p>
            <p className="break-words whitespace-pre-line text-muted-foreground">{address}</p>
            <p className="text-muted-foreground">{stateLabel(stateCode)}</p>
          </div>
          {canEdit && !isDefault && (
            <Button
              variant="outline"
              size="sm"
              disabled={update.isPending}
              aria-label={`Make ${label} the default`}
              onClick={() => makeDefault(id)}
            >
              Make default
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function CustomerDetailsPage() {
  const { id = "" } = useParams();
  const { data: customer, error, refetch } = customers.useDetails(id);
  const actions = usePartyActions("customer", customers);

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!customer) return <LoadingSkeleton lines={8} />;
  return (
    <PartyDetails
      party={customer}
      code={customer.customerCode}
      type={CUSTOMER_TYPES.find(({ value }) => value === customer.customerType)?.label ?? customer.customerType}
      parent={CUSTOMERS_CRUMB}
      actions={actions}
      links={
        <>
          <PermissionGuard require={["sales:view"]}>
            <Button variant="outline" asChild>
              <Link to={`/sales-bills?customerId=${customer.id}`}>
                <ReceiptText /> Sales bills
              </Link>
            </Button>
          </PermissionGuard>
          <PermissionGuard require={["customer-ledgers:view"]}>
            <Button variant="outline" asChild>
              <Link to={`/customer-ledger?customerId=${customer.id}`}>
                <BookOpen /> Ledger
              </Link>
            </Button>
          </PermissionGuard>
        </>
      }
    >
      <DetailsCard title="Shipping addresses">
        <ShippingAddresses customer={customer} canEdit={actions.canEdit} />
      </DetailsCard>
    </PartyDetails>
  );
}
