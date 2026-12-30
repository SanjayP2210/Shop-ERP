import { ShareBillDialog } from "@/components/shared/share-bill-dialog";
import { suppliers } from "@/features/suppliers";
import { type BillContent, DocumentError } from "@/lib/bill-pdf";
import { addDecimals, formatDate } from "@/lib/format";
import { useCan, useMembership } from "@/lib/permissions";
import { type Bill, type BillDetails, bills } from "./api";

/** The API leaves amounts out for users who may not see costs. They are not offered to share a bill. */
function known(amount: string | undefined): string {
  if (amount === undefined)
    throw new DocumentError("You may not see the amounts of this bill, so it cannot be shared.");
  return amount;
}

const contentOf = (bill: BillDetails, businessName: string): BillContent => ({
  title: "Purchase bill",
  number: bill.purchaseNumber ?? "",
  issuer: {
    role: "Creditor",
    name: bill.supplierName,
    details: [bill.supplierAddress, bill.supplierGstin && `GSTIN ${bill.supplierGstin}`],
  },
  // The bill does not keep the address and GSTIN that the business had then.
  recipient: { role: "Purchased by", name: businessName, details: [] },
  facts: [
    { label: "Bill number", value: bill.purchaseNumber },
    { label: "Creditor invoice number", value: bill.supplierInvoiceNumber },
    { label: "Bill date", value: formatDate(bill.invoiceDate) },
    { label: "Modified bill date", value: bill.modifiedBillDate && formatDate(bill.modifiedBillDate) },
    { label: "Purchase date", value: formatDate(bill.purchaseDate) },
  ],
  priceNote: "Prices are without GST.",
  lines: bill.items.map((item) => ({
    ...item,
    // Not on the bill of the supplier.
    mrp: undefined,
    name: item.productName,
    unit: item.unitSymbol,
    unitPrice: known(item.unitPrice),
    taxableAmount: known(item.taxableAmount),
    taxAmount: addDecimals([known(item.cgstAmount), known(item.sgstAmount), known(item.igstAmount)]),
    total: known(item.lineTotal),
  })),
  amounts: { amounts: { ...bill, grandTotal: known(bill.grandTotal) } },
});

export function SharePurchaseBillDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const businessName = useMembership()?.businessName ?? "";
  const mayUpdate = useCan()("suppliers:update");
  return (
    <ShareBillDialog
      number={bill.purchaseNumber ?? ""}
      type="Purchase bill"
      bill={bills.useDetails(bill.id, { fresh: "once" })}
      party={suppliers.useDetails(bill.supplierId, { fresh: "once" })}
      editPath={mayUpdate ? `/suppliers/${bill.supplierId}/edit` : undefined}
      toContent={(saved) => contentOf(saved, businessName)}
      toMessage={({ supplierName, purchaseNumber, supplierInvoiceNumber }) =>
        `Dear ${supplierName},\n\nPlease find the purchase bill ${purchaseNumber} (your invoice ${supplierInvoiceNumber}) from ${businessName}.\n\nThank you.`
      }
      onClose={onClose}
    />
  );
}
