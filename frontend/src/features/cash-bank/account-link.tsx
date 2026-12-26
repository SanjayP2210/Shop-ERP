import { Link } from "react-router";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { VIEW_ACCOUNTS } from "@/lib/permissions";

/** The name of an account, which opens it for users who may see what is in it. */
export function AccountLink({ account: { id, name } }: { account: { id: string; name: string } }) {
  return (
    <PermissionGuard require={VIEW_ACCOUNTS} fallback={name}>
      <Link to={`/financial-accounts/${id}`} className="hover:underline">
        {name}
      </Link>
    </PermissionGuard>
  );
}
