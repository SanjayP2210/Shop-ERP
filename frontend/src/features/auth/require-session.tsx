import { Loader2 } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router";
import { ErrorState } from "@/components/shared/states";
import { useMembership } from "@/lib/permissions";
import { session, useSession } from "@/lib/session";
import { rememberLocation } from "./return-to";

/** Lets only users with a selected business through. Its content starts afresh for another user or business. */
export function RequireSession() {
  const state = useSession();
  const membership = useMembership();
  const location = useLocation();

  switch (state.status) {
    case "restoring":
      return (
        <div role="status" aria-label="Loading" className="flex min-h-dvh items-center justify-center">
          <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
        </div>
      );
    case "unavailable":
      return (
        <main className="flex min-h-dvh items-center justify-center">
          <ErrorState error={state.error} onRetry={() => void session.restore()} />
        </main>
      );
    case "signed-out":
      // After signing out on purpose, the next user does not continue on the page of the last one.
      return <Navigate to="/login" replace state={state.reason === "left" ? null : rememberLocation(location)} />;
    case "signed-in":
      if (!membership) return <Navigate to="/select-business" replace state={rememberLocation(location)} />;
      return <Outlet key={`${state.profile.user.id} ${membership.businessId}`} />;
  }
}
