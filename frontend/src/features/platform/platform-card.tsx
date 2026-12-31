import { ShieldCheck } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { SURFACE } from "@/components/shared/panel";
import { cn } from "cn";

/** The frame of the pages before sign-in. Dark, so that nobody takes them for the sign-in of a business. */
export function PlatformCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Platform administration`;
  }, [title]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar p-4">
      <div className="w-full max-w-sm">
        <p className="mb-6 flex items-center justify-center gap-2 text-lg font-semibold text-white">
          <ShieldCheck className="size-6" aria-hidden />
          Platform administration
        </p>
        <div className={cn(SURFACE, "p-6")}>
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">{description}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
