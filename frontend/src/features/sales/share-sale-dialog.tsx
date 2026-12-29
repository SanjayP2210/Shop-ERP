import { ShareBillDialog } from "@/components/shared/share-bill-dialog";
import { customers } from "@/features/customers";
import type { BillContent } from "@/lib/bill-pdf";
import { addDecimals, formatDate } from "@/lib/format";
import { stateLabel } from "@/lib/gst-states";
import { useCan, useMembership } from "@/lib/permissions";
import { type Sale, type SaleDetails, sales } from "./api";

/** With the names and addresses that were saved with the bill. */
const contentOf = (sale: SaleDetails, businessName: string): BillContent => ({
  title: "Sales bill",
  number: sale.invoiceNumber ?? "",
  issuer: {
    role: "Sold by",
    name: sale.sellerName ?? businessName,
    details: [sale.sellerAddress, sale.sellerGstin && `GSTIN ${sale.sellerGstin}`],
  },
  recipient: {
    role: "Bill to",
    name: sale.customerName,
    details: [
      sale.billingAddress,
      sale.customerPhone,
      sale.customerGstin && `GSTIN ${sale.customerGstin}`,
      sale.shippingAddress && `Deliver to: ${sale.shippingAddress}`,
    ],
  },
  facts: [
    { label: "Bill number", value: sale.invoiceNumber },
    { label: "Bill date", value: formatDate(sale.invoiceDate) },
    { label: "Place of supply", value: sale.placeOfSupply && stateLabel(sale.placeOfSupply) },
  ],
  priceNote: sale.pricesIncludeTax ? "Prices include GST." : "Prices are without GST.",
  lines: sale.items.map((item) => ({
    ...item,
    name: item.productName,
    unit: item.unitSymbol,
    taxAmount: addDecimals([item.cgstAmount, item.sgstAmount, item.igstAmount]),
    total: item.lineTotal,
  })),
  amounts: { amounts: sale, splitsDiscount: true },
});

export function ShareSaleDialog({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const businessName = useMembership()?.businessName ?? "";
  const mayUpdate = useCan()("customers:update");
  return (
    <ShareBillDialog
      number={sale.invoiceNumber ?? ""}
      type="Sales bill"
      noun="customer"
      bill={sales.useDetails(sale.id, { fresh: "once" })}
      party={customers.useDetails(sale.customerId, { fresh: "once" })}
      editPath={mayUpdate ? `/customers/${sale.customerId}/edit` : undefined}
      toContent={(saved) => contentOf(saved, businessName)}
      toMessage={({ customerName, invoiceNumber, sellerName }) =>
        `Dear ${customerName},\n\nPlease find your sales invoice ${invoiceNumber} from ${sellerName ?? businessName}.\n\nThank you for your business.`
      }
      onClose={onClose}
    />
  );
}
