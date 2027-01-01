import { useState } from "react";
import { Outlet } from "react-router";
import { cn } from "cn";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useRememberPages } from "@/navigation";
import { AppHeader } from "./app-header";
import { AppSidebar } from "./app-sidebar";

const COLLAPSED = "shop-erp.sidebar-collapsed";
const DESKTOP = "(min-width: 1024px)";

/** The frame of every page after sign-in. Below 1024 pixels, the sidebar is a drawer. */
export function AppLayout() {
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem(COLLAPSED) === "true");
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  useRememberPages();

  const toggle = () => {
    if (!window.matchMedia(DESKTOP).matches) return setIsDrawerOpen(true);
    localStorage.setItem(COLLAPSED, String(!isCollapsed));
    setIsCollapsed(!isCollapsed);
  };

  return (
    <div className="flex min-h-dvh">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-card px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:shadow-md"
      >
        Skip to the content
      </a>
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 transition-[width] duration-200 lg:block",
          isCollapsed ? "w-16" : "w-64",
        )}
      >
        <AppSidebar isCollapsed={isCollapsed} />
      </aside>
      <Sheet open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
        <SheetContent side="left" className="w-72 gap-0 border-r-0 p-0 [&>button]:top-4.5 [&>button]:text-white">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">The modules of ShopLedgix</SheetDescription>
          <AppSidebar onNavigate={() => setIsDrawerOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader onToggleSidebar={toggle} />
        <main
          id="content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[100rem] flex-1 px-4 py-6 outline-none sm:px-6"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
