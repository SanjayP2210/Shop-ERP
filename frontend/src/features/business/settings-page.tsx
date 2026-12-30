import { Pencil } from "lucide-react";
import { Link } from "react-router";
import { Detail, DetailsCard, DetailsList } from "@/components/shared/details";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ErrorState, LoadingSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { type Requirement, VIEW_ACCOUNTS, isAllowed, useMembership } from "@/lib/permissions";
import { useBusinessSettings } from "./api";
import { priceBasis, timeIn } from "./labels";

const OTHER_SETTINGS: readonly { label: string; to: string; require: Requirement }[] = [
  { label: "Payment methods", to: "/payment-methods", require: ["settings:view"] },
  { label: "Default accounts", to: "/default-accounts", require: ["financial-accounts:manage"] },
  { label: "Cash and bank accounts", to: "/financial-accounts", require: VIEW_ACCOUNTS },
  {
    label: "Expense categories",
    to: "/expense-categories",
    require: { any: ["expenses:view", "expenses:create", "expense-categories:manage"] },
  },
  { label: "Business profile", to: "/business-profile", require: ["business:view"] },
];

export function BusinessSettingsPage() {
  const { data: settings, error, refetch } = useBusinessSettings();
  const granted = useMembership()?.permissions ?? [];

  if (error && !settings) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!settings) return <LoadingSkeleton lines={8} />;

  return (
    <>
      <PageHeader
        title="Business settings"
        description="How dates and new sales work."
        actions={
          <PermissionGuard require={["settings:update"]}>
            <Button asChild>
              <Link to="/business-settings/edit">
                <Pencil /> Edit
              </Link>
            </Button>
          </PermissionGuard>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailsCard title="General">
          <DetailsList>
            <Detail label="Time zone">{settings.timezone}</Detail>
            <Detail label="Date and time there now">{timeIn(settings.timezone)}</Detail>
            <Detail label="Currency">{settings.currency}</Detail>
          </DetailsList>
          <p className="mt-4 text-sm text-muted-foreground">The currency cannot be changed.</p>
        </DetailsCard>
        <DetailsCard title="Sales and GST">
          <DetailsList>
            <Detail label="Prices of new sales">{priceBasis(settings.salesPricesIncludeTax)}</Detail>
          </DetailsList>
        </DetailsCard>
        <DetailsCard title="Other settings">
          <ul className="space-y-2 text-sm">
            {OTHER_SETTINGS.filter(({ require }) => isAllowed(granted, require)).map(({ label, to }) => (
              <li key={to}>
                <Link to={to} className="hover:underline">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </DetailsCard>
      </div>
    </>
  );
}
