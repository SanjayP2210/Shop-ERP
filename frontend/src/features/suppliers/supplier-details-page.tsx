import { useParams } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { PartyDetails, usePartyActions } from "@/features/parties";
import { SUPPLIER_TYPES, suppliers } from "./api";
import { SUPPLIERS_CRUMB } from "./crumb";

export function SupplierDetailsPage() {
  const { id = "" } = useParams();
  const { data: supplier, error, refetch } = suppliers.useDetails(id);
  const actions = usePartyActions("supplier", suppliers);

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!supplier) return <LoadingSkeleton lines={8} />;
  return (
    <PartyDetails
      party={supplier}
      summary={SUPPLIER_TYPES.find(({ value }) => value === supplier.supplierType)?.label}
      parent={SUPPLIERS_CRUMB}
      actions={actions}
    >
      <DetailsCard title="Shipping address">
        <DetailsList>
          <Detail label="Goods are sent from" wide>
            {supplier.shippingAddress ?? undefined}
          </Detail>
        </DetailsList>
      </DetailsCard>
    </PartyDetails>
  );
}
