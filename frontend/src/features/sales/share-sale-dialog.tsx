import { useQueryClient } from "@tanstack/react-query";
import { ShareBillDialog } from "@/components/shared/share-bill-dialog";
import { customers } from "@/features/customers";
import { useCan, useMembership } from "@/lib/permissions";
import { type Sale, invoiceBankQuery, sales } from "./api";
import { invoiceOf } from "./invoice";

export function ShareSaleDialog({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const client = useQueryClient();
  const businessName = useMembership()?.businessName ?? "";
  const mayUpdate = useCan()("customers:update");
  return (
    <ShareBillDialog
      number={sale.invoiceNumber ?? ""}
      type="Sales bill"
      bill={sales.useDetails(sale.id, { fresh: "once" })}
      party={customers.useDetails(sale.customerId, { fresh: "once" })}
      editPath={mayUpdate ? `/customers/${sale.customerId}/edit` : undefined}
      toContent={async (saved) => invoiceOf(saved, await client.fetchQuery(invoiceBankQuery(saved.id)), businessName)}
      toMessage={({ customerName, invoiceNumber, sellerName }) =>
        `Dear ${customerName},\n\nPlease find your sales invoice ${invoiceNumber} from ${sellerName ?? businessName}.\n\nThank you for your business.`
      }
      onClose={onClose}
    />
  );
}
