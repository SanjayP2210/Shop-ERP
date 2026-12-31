import { Bell, Building2, ChevronDown, LogOut, PanelLeft, Plus } from "lucide-react";
import { Fragment, Suspense, lazy, useState } from "react";
import { Link } from "react-router";
import { LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSignOut } from "@/features/auth";
import { useMembership } from "@/lib/permissions";
import { useSession } from "@/lib/session";
import { useQuickActions } from "@/navigation";
import { CommandCentre } from "./command-centre";

// With the code of the dashboard, which is not needed before somebody looks.
const Attention = lazy(async () => ({ default: (await import("@/features/dashboard")).Attention }));

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

/** What the user may start, from every page. */
function NewMenu() {
  const actions = useQuickActions();
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label="Create new" className="max-sm:size-(--control-height) max-sm:px-0">
          <Plus /> <span className="hidden sm:inline">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {actions.map(({ to, label, icon: Icon, isDaily }, index) => (
          <Fragment key={to}>
            {!isDaily && actions[index - 1]?.isDaily && <DropdownMenuSeparator />}
            <DropdownMenuItem asChild>
              <Link to={to}>
                <Icon /> {label}
              </Link>
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What waits for somebody, from every page. Nothing is sent to the user; this is looked up when it is opened. */
function AttentionMenu() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Needs attention">
          <Bell />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Needs attention" className="w-88 max-w-[calc(100vw-1rem)] p-0">
        <p className="border-b px-4 py-3 text-sm font-semibold">Needs attention</p>
        <Suspense fallback={<LoadingSkeleton lines={3} />}>
          <Attention onOpen={() => setIsOpen(false)} />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}

export function AppHeader({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const state = useSession();
  const membership = useMembership();
  const { signOut, isPending } = useSignOut();
  if (state.status !== "signed-in" || !membership) return null;
  const { user, memberships } = state.profile;

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur sm:px-4">
      <Button variant="ghost" size="icon" aria-label="Toggle navigation" onClick={onToggleSidebar}>
        <PanelLeft />
      </Button>
      <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
        <Building2 className="hidden size-4 shrink-0 text-primary sm:block" aria-hidden />
        <span className="truncate" aria-label="Current business">
          {membership.businessName}
        </span>
      </p>
      <CommandCentre />
      <NewMenu />
      <AttentionMenu />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="px-1.5" aria-label={`Account of ${user.name}`}>
            <span
              aria-hidden
              className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
            >
              {initials(user.name)}
            </span>
            <span className="hidden max-w-32 truncate lg:inline">{user.name}</span>
            <ChevronDown className="hidden sm:block" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="space-y-0.5">
            <p className="truncate">{user.name}</p>
            <p className="truncate text-xs font-normal text-muted-foreground">{user.email ?? user.phone}</p>
            <p className="text-xs font-normal text-muted-foreground">
              {membership.role.name}, {membership.businessName}
            </p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {memberships.length > 1 && (
            <DropdownMenuItem asChild>
              <Link to="/select-business">
                <Building2 /> Switch business
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={isPending} onSelect={signOut}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
