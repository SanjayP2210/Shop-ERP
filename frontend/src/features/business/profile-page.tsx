import { Pencil, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatTimestamp } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { useBusinessProfile } from "./api";
import { gstScheme } from "./labels";
import { BankDetailsCard } from "./bank-details-card";

const EDIT = "/business-profile/edit";

export function BusinessProfilePage() {
  const { data: business, error, refetch } = useBusinessProfile();

  if (error && !business) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!business) return <LoadingSkeleton lines={8} />;

  return (
    <>
      <PageHeader
        title="Business profile"
        description="New sales bills take these details. Confirmed bills keep the ones they were made with."
        badge={<StatusBadge status={business.status} />}
        actions={
          <PermissionGuard require={["business:update"]}>
            <Button asChild>
              <Link to={EDIT}>
                <Pencil /> Edit
              </Link>
            </Button>
          </PermissionGuard>
        }
      />
      {business.stateCode === null && (
        <Alert className="mb-4 border-warning text-warning">
          <TriangleAlert aria-hidden />
          <AlertDescription>
            <p>
              The state is not set. Sales and purchase bills cannot be saved without it, because it decides which GST
              applies.
            </p>
            <PermissionGuard require={["business:update"]}>
              <Link to={EDIT} className="font-medium text-foreground underline">
                Choose the state
              </Link>
            </PermissionGuard>
          </AlertDescription>
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="Business">
          <DetailsList>
            <Detail label="Name">{business.name}</Detail>
            <Detail label="Code">{business.code}</Detail>
            <Detail label="Owner name">{business.ownerName ?? undefined}</Detail>
            <Detail label="GSTIN">{business.gstin ?? undefined}</Detail>
            {business.gstin && <Detail label="GST scheme">{gstScheme(business.isCompositionTaxpayer)}</Detail>}
            <Detail label="PAN number">{business.pan ?? undefined}</Detail>
            <Detail label="State">{business.stateCode === null ? undefined : stateLabel(business.stateCode)}</Detail>
            <Detail label="D.L. number" wide>
              {business.drugLicenceNumbers?.replaceAll(",", ", ")}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Contact">
          <DetailsList>
            <Detail label="Mobile number">{business.phone ?? undefined}</Detail>
            <Detail label="Email address">{business.email ?? undefined}</Detail>
            <Detail label="Address" wide>
              {business.address ?? undefined}
            </Detail>
          </DetailsList>
        </DetailsCard>
        <BankDetailsCard />
        <DetailsCard title="Record">
          <DetailsList>
            <Detail label="Added">{formatTimestamp(business.createdAt)}</Detail>
            <Detail label="Last changed">{formatTimestamp(business.updatedAt)}</Detail>
          </DetailsList>
        </DetailsCard>
      </div>
    </>
  );
}
