import { MasterDataPage } from "@/components/shared/master-data-page";
import { NO_VALUE } from "@/lib/format";
import { brands, categories, units } from "./api";
import { BrandForm, CategoryForm, UnitForm } from "./master-data-forms";
import { PLACES } from "./unit-places";

/** Categories, brands and units all use the permissions of categories. */
const shared = (noun: string) =>
  ({
    noun,
    may: { create: "categories:create", update: "categories:update", deactivate: "categories:deactivate" },
    consequence: `Products that use this ${noun} keep it, but it can no longer be chosen.`,
  }) as const;

export function CategoriesPage() {
  return (
    <MasterDataPage
      {...shared("category")}
      resource={categories}
      title="Categories"
      description="Groups of products, to find and filter them."
      searchLabel="Search by name"
      columns={[
        {
          id: "description",
          header: "Description",
          hideBelow: "4xl",
          cell: ({ description }) => (
            <span className="block max-w-xs truncate text-muted-foreground">{description ?? NO_VALUE}</span>
          ),
        },
      ]}
      Form={CategoryForm}
    />
  );
}

export function BrandsPage() {
  return (
    <MasterDataPage
      {...shared("brand")}
      resource={brands}
      title="Brands"
      description="Manufacturers and brands of your products."
      searchLabel="Search by name"
      columns={[]}
      Form={BrandForm}
    />
  );
}

export function UnitsPage() {
  return (
    <MasterDataPage
      {...shared("unit")}
      resource={units}
      title="Units"
      description="How products are counted, for example pieces or boxes."
      searchLabel="Search by name or symbol"
      columns={[
        { id: "symbol", header: "Symbol", cell: ({ symbol }) => symbol },
        {
          id: "decimalPlaces",
          header: "Quantities",
          hideBelow: "3xl",
          cell: ({ decimalPlaces }) => PLACES[decimalPlaces]?.label ?? decimalPlaces,
        },
      ]}
      Form={UnitForm}
    />
  );
}
