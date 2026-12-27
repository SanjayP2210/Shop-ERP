import { Check, X } from "lucide-react";
import { cn } from "cn";
import { PERMISSION_GROUPS } from "./permission-catalogue";

const CODES = new Set(PERMISSION_GROUPS.flatMap(({ permissions }) => Object.keys(permissions)));

/** What a role can include by area, and whether this one does. */
export function PermissionMatrix({ granted }: { granted: readonly string[] }) {
  // A newer server can have permissions that this version does not know. They still count.
  const others = granted.filter((code) => !CODES.has(code));
  const groups = others.length
    ? [
        ...PERMISSION_GROUPS,
        { label: "Other", permissions: Object.fromEntries(others.map((code) => [code, "Not described here"])) },
      ]
    : PERMISSION_GROUPS;

  return (
    <div className="@container">
      <div className="gap-8 @xl:columns-2 @4xl:columns-3">
        {groups.map(({ label, permissions }) => {
          const all = Object.entries(permissions);
          const included = all.filter(([code]) => granted.includes(code));
          return (
            <section key={label} aria-label={label} className="mb-6 break-inside-avoid">
              <h3 className="text-sm font-medium">{label}</h3>
              <p className="text-xs text-muted-foreground">
                {included.length} of {all.length} included
              </p>
              <ul className="mt-2 space-y-2 text-sm">
                {all.map(([code, description]) => {
                  const isIncluded = granted.includes(code);
                  const Icon = isIncluded ? Check : X;
                  return (
                    <li key={code} className={cn("flex gap-2", !isIncluded && "text-muted-foreground")}>
                      <Icon className={cn("mt-0.5 size-4 shrink-0", isIncluded && "text-success")} aria-hidden />
                      <span className="min-w-0">
                        <span className="sr-only">{isIncluded ? "Included:" : "Not included:"} </span>
                        {description}
                        <code className="block text-xs wrap-anywhere text-muted-foreground">{code}</code>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
