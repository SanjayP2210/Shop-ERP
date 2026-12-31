import { Pencil } from "lucide-react";
import { Link } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { type BankDetails, useBankDetails, useQrImage } from "./api";
import { EDIT_BANK_DETAILS } from "./paths";

/** The whole number for users who may change it, and its end for others. */
const accountNumber = ({ accountNumber, accountNumberLast4 }: BankDetails) =>
  accountNumber ?? (accountNumberLast4 ? `•••• ${accountNumberLast4}` : undefined);

export const QR_IMAGE_STYLE = "size-40 rounded-md border bg-white object-contain p-2";

export function QrImage() {
  const { data: address, error, refetch } = useQrImage();
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!address) return <LoadingSkeleton lines={3} label="Loading the QR code" />;
  return <img src={address} alt="Payment QR code of the business" className={QR_IMAGE_STYLE} />;
}

/** Where customers pay to. */
export function BankDetailsCard() {
  const { data: details, error, refetch } = useBankDetails();
  return (
    <DetailsCard title="Bank details">
      {error && !details ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !details ? (
        <LoadingSkeleton lines={4} label="Loading bank details" />
      ) : (
        <>
          <DetailsList>
            <Detail label="Bank name">{details.bankName ?? undefined}</Detail>
            <Detail label="Account holder name">{details.accountHolder ?? undefined}</Detail>
            <Detail label="Account number">{accountNumber(details)}</Detail>
            <Detail label="IFSC code">{details.ifsc ?? undefined}</Detail>
            <Detail label="Branch name">{details.branch ?? undefined}</Detail>
            <Detail label="Payment QR code">{details.hasQrImage ? <QrImage /> : undefined}</Detail>
          </DetailsList>
          <PermissionGuard require={["business:update"]}>
            <Button variant="outline" size="sm" className="mt-4" asChild>
              <Link to={EDIT_BANK_DETAILS}>
                <Pencil /> Edit bank details
              </Link>
            </Button>
          </PermissionGuard>
        </>
      )}
    </DetailsCard>
  );
}
