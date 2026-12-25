-- Names of categories, brands and units, unit symbols and product codes are unique in a business
-- whatever their case and surrounding spaces, as supplier invoice numbers already are. Prisma cannot
-- express an index on an expression, so these are not in its schema. They replace the plain unique
-- indexes, which they include. The foreign keys use (tenant_id, id) and are not affected.
--
-- If a business already has two values that differ only in case or spaces, an index cannot be created.
-- Prisma does not run a migration in one transaction, so this is one statement: either every index is
-- replaced or none is, and no data changes. See "Migration" in docs/architecture/product-management.md
-- for finding such values first.

DO $$
BEGIN
  DROP INDEX "product_categories_tenant_id_name_key";
  CREATE UNIQUE INDEX "product_categories_tenant_id_name_key"
    ON "product_categories" ("tenant_id", lower(btrim("name")));

  DROP INDEX "brands_tenant_id_name_key";
  CREATE UNIQUE INDEX "brands_tenant_id_name_key"
    ON "brands" ("tenant_id", lower(btrim("name")));

  DROP INDEX "units_tenant_id_name_key";
  CREATE UNIQUE INDEX "units_tenant_id_name_key"
    ON "units" ("tenant_id", lower(btrim("name")));

  DROP INDEX "units_tenant_id_symbol_key";
  CREATE UNIQUE INDEX "units_tenant_id_symbol_key"
    ON "units" ("tenant_id", lower(btrim("symbol")));

  DROP INDEX "products_tenant_id_product_code_key";
  CREATE UNIQUE INDEX "products_tenant_id_product_code_key"
    ON "products" ("tenant_id", lower(btrim("product_code")));
END $$;
