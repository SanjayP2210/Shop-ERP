import { useStatusChange } from "@/components/shared/use-status-change";
import { useCan } from "@/lib/permissions";
import { type Product, products } from "./api";

/** What the user may do with products, as the endpoints of the API require it. */
export function useProductActions() {
  const can = useCan();
  const status = useStatusChange(
    products.useSetStatus(),
    "product",
    "It can no longer be chosen in new documents. Its stock and history stay.",
  );
  return {
    ...status,
    canViewCost: can("inventory:view-cost"),
    canEdit: can("products:update") || can("products:update-prices"),
    mayToggle: ({ status: current }: Product) =>
      current === "ACTIVE" ? can("products:deactivate") : can("products:update"),
  };
}
