import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { type Recipient, WhatsAppShareDialog } from "@/components/shared/whatsapp-share-dialog";
import { ApiError } from "@/lib/api-client";
import { type BillContent, DocumentError, billPdf } from "@/lib/bill-pdf";
import { whatsAppNumber } from "@/lib/whatsapp";

/** The part of a query that matters here. */
interface Loaded<Data> {
  data: Data | undefined;
  error: Error | null;
  isFetching: boolean;
  refetch: () => unknown;
}
interface Bill {
  id: string;
  status: string;
  updatedAt: string;
}

/**
 * Shares a confirmed bill as a PDF with the customer or supplier on it. Both are read again first, so that neither an
 * old number nor a bill that was cancelled meanwhile is used.
 *
 * @param noun For example "customer".
 * @param editPath Where the number can be corrected. Undefined if the user may not do that.
 */
export function ShareBillDialog<Details extends Bill>({
  number,
  type,
  noun,
  bill,
  party,
  editPath,
  toContent,
  toMessage,
  onClose,
}: {
  number: string;
  type: string;
  noun: string;
  bill: Loaded<Details>;
  party: Loaded<Recipient & { alternatePhone: string | null }>;
  editPath: string | undefined;
  toContent: (bill: Details) => BillContent;
  toMessage: (bill: Details) => string;
  onClose: () => void;
}) {
  const saved = bill.isFetching || bill.error ? undefined : bill.data;
  const isConfirmed = saved?.status === "CONFIRMED";
  const pdf = useQuery({
    queryKey: ["bill-pdf", type, saved?.id, saved?.updatedAt],
    queryFn: () => billPdf(toContent(saved!)),
    enabled: isConfirmed,
    // Made on this device, and forgotten when the dialog closes.
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  const error = bill.error ?? party.error ?? pdf.error;
  const problem = error
    ? error instanceof ApiError || error instanceof DocumentError
      ? error.message
      : "The PDF could not be made. Try again."
    : saved && !isConfirmed
      ? "This bill is no longer confirmed, so it cannot be shared."
      : undefined;
  const retry = () => {
    for (const query of [bill, party, pdf]) if (query.error) void query.refetch();
  };

  const contact = party.isFetching ? undefined : party.data;
  // Many have a landline first and the mobile number second.
  const phone = [contact?.phone, contact?.alternatePhone].find((each) => whatsAppNumber(each)) ?? contact?.phone;

  return (
    <WhatsAppShareDialog
      title={`Share ${number} on WhatsApp`}
      document={saved && pdf.data && { file: pdf.data, type: `${type} (PDF)`, message: toMessage(saved) }}
      recipient={contact && { name: contact.name, phone: phone ?? null }}
      problem={problem}
      onRetry={error ? retry : undefined}
      recipientNote={
        <p role="alert" className="text-sm text-destructive">
          {phone
            ? `The number of this ${noun} is not one that WhatsApp can use. It needs an Indian mobile number, or a number with + and its country code.`
            : `This ${noun} has no mobile number.`}{" "}
          {editPath ? (
            <Link to={editPath} className="font-medium underline">
              Update the {noun}
            </Link>
          ) : (
            `Ask somebody who may change the ${noun} to correct it.`
          )}
        </p>
      }
      onClose={onClose}
    />
  );
}
