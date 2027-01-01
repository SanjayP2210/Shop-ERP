import { Loader2, LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, Outlet } from "react-router";
import { ErrorState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { notifyError } from "@/lib/notify";
import { platformSession, usePlatformSession } from "./platform-session";

/** Every page of the portal is below it. It continues the session, which only these pages need. */
export function PlatformRoot() {
  const state = usePlatformSession();
  useEffect(() => {
    if (platformSession.getState().status === "restoring") void platformSession.restore();
  }, []);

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
          <ErrorState error={state.error} onRetry={() => void platformSession.restore()} />
        </main>
      );
    default:
      return <Outlet />;
  }
}

/** The pages after sign-in. No link leads from here to a business, or from there to here. */
export function PlatformLayout() {
  const state = usePlatformSession();
  const [isPending, setIsPending] = useState(false);
  if (state.status !== "signed-in") return <Navigate to="/platform/login" replace />;
  const { administrator } = state.profile;

  const signOut = () => {
    setIsPending(true);
    platformSession
      .signOut()
      .catch(notifyError)
      .finally(() => setIsPending(false));
  };

  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center gap-3 bg-sidebar px-4 text-sidebar-foreground">
        <Link
          to="/platform"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ShieldCheck className="size-5 shrink-0" aria-hidden />
          <span className="truncate">Platform administration</span>
        </Link>
        <span className="hidden max-w-48 truncate text-sm sm:inline">{administrator.name}</span>
        <Button
          variant="ghost"
          size="sm"
          className="text-white hover:bg-sidebar-accent hover:text-white"
          disabled={isPending}
          onClick={signOut}
        >
          <LogOut /> Sign out
        </Button>
      </header>
      <main key={administrator.id} className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
  );
}

export function PlatformNotFoundPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Button asChild>
        <Link to="/platform">Go to platform administration</Link>
      </Button>
    </main>
  );
}
