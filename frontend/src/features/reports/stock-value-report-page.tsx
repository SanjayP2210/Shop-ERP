import { useMemo } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { Exact } from "@/lib/amounts";
import { useToday } from "@/lib/business";
import { formatCount, formatMoney } from "@/lib/format";
import { useListParams } from "@/lib/use-list-params";
import { type StockValue, useStockValue } from "./api";
import { REPORT_PAGES } from "./catalogue";
import { Figure, Figures, Panel, ReportBody, TooMany } from "./report-parts";
import { type Share, ShareTable } from "./share-table";
import { REPORTS_CRUMB, plural } from "./texts";

function Categories({ value, categories }: { value: string; categories: NonNullable<StockValue["categories"]> }) {
  const params = useListParams({ searchable: false, filters: {} });
  const today = useToday() ?? "";
  const rows = useMemo(
    () =>
      categories
        .filter(({ products }) => products > 0)
        .map(({ id, name, value: worth, products }): Share => ({
          key: id,
          name,
          note: plural(products, "product"),
          count: products,
          amount: new Exact(worth),
          to: `/stock-valuation?categoryId=${id}`,
        }))
        .sort((a, b) => b.amount.comparedTo(a.amount) || a.name.localeCompare(b.name)),
    [categories],
  );
  return (
    <ShareTable
      title="By category"
      header="Category"
      amountHeader="Stock value"
      countHeader="Products in stock"
      rows={rows}
      total={new Exact(value)}
      params={params}
      empty="Nothing is in stock."
      fileName={`stock-value-report-${today}`}
    />
  );
}

/** The API knows what the stock is worth now, and not what it was worth on another day. */
export function StockValueReportPage() {
  return (
    <>
      <PageHeader
        title={REPORT_PAGES.stockValue.label}
        description="What the goods in stock have cost, at the average cost of each product. It is not what they will sell for."
        parents={[REPORTS_CRUMB]}
      />
      <ReportBody report={useStockValue()} scope="Stock now">
        {({ value, products, categories }) => (
          <>
            <Figures>
              <Figure label="Stock value" value={formatMoney(value)} note="Without GST" to="/stock-valuation" />
              <Figure label="Products in stock" value={formatCount(products)} />
            </Figures>
            {categories ? (
              <Categories value={value} categories={categories} />
            ) : (
              <Panel>
                <TooMany count={products}>
                  There are too many categories to value each of them here. The stock valuation page can show one
                  category at a time.
                </TooMany>
              </Panel>
            )}
          </>
        )}
      </ReportBody>
    </>
  );
}
