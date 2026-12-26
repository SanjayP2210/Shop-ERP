import { CircleAlert, Inbox, Lock, type LucideIcon, RefreshCw, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";

function Message({
  icon: Icon,
  title,
  children,
  action,
  role,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: "alert";
}) {
  return (
    <div role={role} className="flex flex-col items-center px-4 py-12 text-center">
      <div className="mb-3 rounded-full bg-muted p-3 text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </div>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Nothing exists yet. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Message icon={Inbox} title={title} action={action}>
      {children}
    </Message>
  );
}

/** Records exist, but none fits the search and filters. */
export function NoMatchState({ onClear }: { onClear: () => void }) {
  return (
    <Message
      icon={SearchX}
      title="Nothing matches"
      action={
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear search and filters
        </Button>
      }
    >
      Try another search, or remove a filter.
    </Message>
  );
}

export function ForbiddenState() {
  return (
    <Message icon={Lock} title="You do not have access to this" role="alert">
      Your role does not include the permission for it. Ask the owner of the business if you need it.
    </Message>
  );
}

/** Always shows that something failed. Nothing replaces data that could not be loaded. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { status, message, requestId } =
    error instanceof ApiError ? error : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
  if (status === 403) return <ForbiddenState />;
  return (
    <Message
      icon={status === 404 ? SearchX : CircleAlert}
      title={status === 404 ? "Not found" : "This could not be loaded"}
      role="alert"
      action={
        onRetry &&
        status !== 404 && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw /> Try again
          </Button>
        )
      }
    >
      <p>{message}</p>
      {requestId && status >= 500 && <p className="mt-1 text-xs">Reference: {requestId}</p>}
    </Message>
  );
}

export function LoadingSkeleton({ lines = 5, label = "Loading" }: { lines?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 p-4">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className="h-5" style={{ width: `${95 - ((index * 17) % 40)}%` }} />
      ))}
    </div>
  );
}
