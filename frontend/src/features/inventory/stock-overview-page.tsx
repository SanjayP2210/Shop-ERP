import { Boxes, CalendarClock, CalendarX2, IndianRupee, Package, PackageX, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { PageHeader } from "@/components/shared/page-header";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { formatCount, formatMoney } from "@/lib/format";
import { useCount } from "@/lib/resource";
import { EXPIRY_DAYS, totalValue, useProductsInStock, useValuation } from "./api";

const STOCK = "/inventory/stock-status";
const BATCHES = "/inventory/batches";

/** A component, so that nothing is requested without the permission for it. */
function ValueCard() {
  return (
    <StatCard
      label="Stock value"
      icon={IndianRupee}
      to="/stock-valuation"
      query={useValuation({ page: 1, pageSize: 1 })}
      show={(page) => {
        const value = totalValue(page);
        return { value: value === undefined ? "—" : formatMoney(value), note: "At average cost, without GST" };
      }}
    />
  );
}

export function StockOverviewPage() {
  const show = (note: string) => (value: number) => ({ value: formatCount(value), note });
  return (
    <>
      <PageHeader
        title="Stock overview"
        description="What is in stock now. Most figures open the list behind them."
        actions={
          <Button variant="outline" asChild>
            <Link to="/stock">
              <Boxes /> Available stock
            </Link>
          </Button>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active products"
          icon={Package}
          to="/stock?status=ACTIVE"
          query={useCount(STOCK, { status: "ACTIVE" })}
          show={show("With and without stock")}
        />
        <StatCard
          label="In stock"
          icon={Boxes}
          // Without a link, because the API cannot list these products alone.
          query={useProductsInStock()}
          show={show("Active products that can be sold, including low stock")}
        />
        <StatCard
          label="Low stock"
          icon={TriangleAlert}
          to="/stock?status=ACTIVE&availability=LOW_STOCK"
          query={useCount(STOCK, { status: "ACTIVE", availability: "LOW_STOCK" })}
          show={show("At or below their minimum, but not out of stock")}
        />
        <StatCard
          label="Out of stock"
          icon={PackageX}
          to="/stock?status=ACTIVE&availability=OUT_OF_STOCK"
          query={useCount(STOCK, { status: "ACTIVE", availability: "OUT_OF_STOCK" })}
          show={show("Active products without stock that can be sold")}
        />
        <StatCard
          label="Expired batches"
          icon={CalendarX2}
          to="/batches?status=EXPIRED"
          query={useCount(BATCHES, { status: "EXPIRED" })}
          show={show("Still in stock, but not for sale")}
        />
        <StatCard
          label="Expiring batches"
          icon={CalendarClock}
          to="/batches?status=NEAR_EXPIRY"
          query={useCount(BATCHES, { status: "NEAR_EXPIRY", withinDays: EXPIRY_DAYS })}
          show={show(`Within ${EXPIRY_DAYS} days`)}
        />
        <PermissionGuard require={["inventory:view-cost"]}>
          <ValueCard />
        </PermissionGuard>
      </div>
    </>
  );
}
