import { Eye, MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** At the end of a row that can only be opened. */
export function ViewRowButton({ name, to }: { name: string; to: string }) {
  return (
    <Button variant="ghost" size="icon-sm" asChild>
      <Link to={to} aria-label={`View ${name}`} title="View">
        <Eye />
      </Link>
    </Button>
  );
}

/** The menu at the end of a row. Its items are DropdownMenuItem elements. */
export function RowActions({
  name,
  viewOnly,
  children,
}: {
  name: string;
  /** Where "View" leads, if that is all the user can do with this row. A button for it then replaces the menu. */
  viewOnly?: string;
  children: ReactNode;
}) {
  if (viewOnly !== undefined) return <ViewRowButton name={name} to={viewOnly} />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
