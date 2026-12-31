import { ContactSection, NotesSection, PartySection } from "@/features/parties";
import { ShippingAddressesSection } from "./shipping-addresses-section";

/** All fields of a customer, for a page or a dialog. */
export function CustomerFields({ isNew }: { isNew: boolean }) {
  return (
    <>
      <PartySection noun="customer" isNew={isNew} />
      <ContactSection />
      <ShippingAddressesSection />
      <NotesSection />
    </>
  );
}
