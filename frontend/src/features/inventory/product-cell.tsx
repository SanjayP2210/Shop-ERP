import type { ReactNode } from "react";
import { Link } from "react-router";
import { PermissionGuard } from "@/components/shared/permission-guard";

/** Leads to the stock of the product, for users who may open it. */
export function ProductLink({ id, name }: { id: string; name: string }) {
  return (
    <PermissionGuard require={["products:view"]} fallback={<span className="block truncate font-medium">{name}</span>}>
      <Link to={`/stock/${id}`} className="block truncate font-medium text-foreground hover:underline">
        {name}
      </Link>
    </PermissionGuard>
  );
}

export function ProductCell({ id, name, detail }: { id: string; name: string; detail: ReactNode }) {
  return (
    <>
      <ProductLink id={id} name={name} />
      <span className="block truncate text-xs text-muted-foreground">{detail}</span>
    </>
  );
}
