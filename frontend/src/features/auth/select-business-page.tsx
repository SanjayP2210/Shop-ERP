import { Building2, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { FormError } from "@/components/shared/form-fields";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api-client";
import { session, useSession } from "@/lib/session";
import { AuthCard } from "./auth-card";
import { returnTo } from "./return-to";
import { useSignOut } from "./use-sign-out";

/** For users of several businesses, and for those who have lost the access to the one they had selected. */
export function SelectBusinessPage() {
  const state = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const { signOut, isPending: isSigningOut } = useSignOut();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    document.title = "Choose a business · ShopLedgix";
  }, []);

  if (state.status !== "signed-in") return <Navigate to="/login" replace />;
  const { memberships, activeBusinessId } = state.profile;

  const select = async (businessId: string) => {
    setPending(businessId);
    setError(undefined);
    try {
      await session.selectBusiness(businessId);
      void navigate(returnTo(location.state), { replace: true });
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : "Something went wrong. Try again.");
      setPending(undefined);
    }
  };

  return (
    <AuthCard
      title="Choose a business"
      description={
        memberships.length > 0
          ? "You will see only the data of the business that you choose."
          : "Your account has no access to an active business. Ask the owner of the business to add you."
      }
    >
      <div className="space-y-3">
        <FormError message={error} />
        <ul className="space-y-2">
          {memberships.map(({ businessId, businessName, role }) => (
            <li key={businessId}>
              <button
                type="button"
                disabled={pending !== undefined}
                onClick={() => void select(businessId)}
                className="flex w-full items-center gap-3 rounded-lg border p-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
              >
                <Building2 className="size-5 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{businessName}</span>
                  <span className="block text-xs text-muted-foreground">
                    {role.name}
                    {businessId === activeBusinessId && " · currently selected"}
                  </span>
                </span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <Button variant="ghost" className="w-full" disabled={isSigningOut} onClick={signOut}>
          Sign out
        </Button>
      </div>
    </AuthCard>
  );
}
