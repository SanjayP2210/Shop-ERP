import { Link, useRouteError } from "react-router";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";

export function NotFoundPage() {
  return (
    <>
      <PageHeader title="Page not found" description="The link may be old, or the page may have moved." />
      <Button asChild>
        <Link to="/">Go to the dashboard</Link>
      </Button>
    </>
  );
}

/** For errors while rendering, and for pages that could not be downloaded. */
export function RouteErrorPage() {
  console.error(useRouteError());
  return (
    <div role="alert">
      <PageHeader title="Something went wrong" description="This page could not be shown. Your saved data is safe." />
      <Button onClick={() => window.location.reload()}>Reload the page</Button>
    </div>
  );
}
