import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useMembership } from "@/lib/permissions";
import { invoiceBankQuery, sales } from "./api";
import { invoiceOf, invoiceTitle } from "./invoice";
import { InvoiceSheet } from "./invoice-sheet";

/** A confirmed sale as it looks on paper, with a button that opens the print dialog of the browser. */
export function InvoicePage() {
  const { id = "" } = useParams();
  const businessName = useMembership()?.businessName ?? "";
  const { data: sale, error, refetch, isFetchedAfterMount } = sales.useDetails(id, { fresh: "once" });
  const isConfirmed = sale?.status === "CONFIRMED";
  const bank = useQuery({ ...invoiceBankQuery(id), enabled: isConfirmed });
  // Never without the bank details because they could not be loaded. Nor from the cache because the bill could not be
  // loaded again: it may have been cancelled since.
  const problem = error ?? bank.error;
  const isCurrent = isFetchedAfterMount && !problem;
  const invoice = isConfirmed && isCurrent && bank.data !== undefined && invoiceOf(sale, bank.data, businessName);

  const number = isConfirmed && `${invoiceTitle(sale)} ${sale.invoiceNumber}`;
  useEffect(() => {
    // Browsers suggest it as the name of a saved PDF.
    document.title = number || "Invoice · ShopLedgix";
  }, [number]);

  const retry = () => {
    if (error) void refetch();
    if (bank.error) void bank.refetch();
  };
  return (
    <div className="min-h-dvh bg-muted print:min-h-0 print:bg-white">
      <div className="sticky top-0 z-10 flex justify-between gap-2 border-b bg-card px-4 py-3 print:hidden">
        <Button variant="outline" asChild>
          <Link to={`/sales-bills/${id}`}>
            <ArrowLeft /> Back to the bill
          </Link>
        </Button>
        <Button disabled={!invoice} onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      </div>
      <main className="overflow-x-auto p-4 print:overflow-visible print:p-0">
        {problem ? (
          <ErrorState error={problem} onRetry={retry} />
        ) : sale && isFetchedAfterMount && !isConfirmed ? (
          <Alert role="note" className="mx-auto max-w-xl">
            <AlertDescription>Only a confirmed bill has an invoice to print.</AlertDescription>
          </Alert>
        ) : invoice ? (
          <InvoiceSheet invoice={invoice} />
        ) : (
          <LoadingSkeleton lines={12} label="Loading the invoice" />
        )}
      </main>
    </div>
  );
}
