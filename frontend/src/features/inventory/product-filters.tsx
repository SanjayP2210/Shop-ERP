import { PermissionGuard } from "@/components/shared/permission-guard";
import { RecordSelect } from "@/components/shared/record-select";
import { categories, products } from "@/features/catalog";

interface FilterProps {
  value: string | undefined;
  onChange: (id: string) => void;
}

/** Category of the products of a list, for users who may see categories. */
export function CategoryFilter({ value = "", onChange }: FilterProps) {
  return (
    <PermissionGuard require={["categories:view"]}>
      <RecordSelect
        resource={categories}
        label="Category"
        noneLabel="All categories"
        placeholder="All categories"
        value={value}
        onChange={(id) => onChange(id)}
        className="w-44"
      />
    </PermissionGuard>
  );
}

export function ProductFilter({ value = "", onChange }: FilterProps) {
  return (
    <PermissionGuard require={["products:view"]}>
      <RecordSelect
        resource={products}
        label="Product"
        noneLabel="All products"
        placeholder="All products"
        describe={({ productCode }) => productCode}
        value={value}
        onChange={(id) => onChange(id)}
        className="w-52"
      />
    </PermissionGuard>
  );
}
