-- PAN, licence numbers and trade type of customers and suppliers.
--
-- Only nullable columns: existing rows stay valid and are not rewritten. The kinds that customers and suppliers have
-- already are kept. They only stop being required.

BEGIN;

CREATE TYPE "TradeType" AS ENUM ('WHOLESALER', 'RETAILER');

ALTER TABLE "customers"
  ADD COLUMN "pan" VARCHAR(10),
  ADD COLUMN "drug_licence_numbers" VARCHAR(500),
  ADD COLUMN "food_licence_number" VARCHAR(14),
  ADD COLUMN "trade_type" "TradeType",
  ALTER COLUMN "customer_type" DROP NOT NULL,
  ADD CONSTRAINT "customers_pan_check" CHECK ("pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  ADD CONSTRAINT "customers_food_licence_number_check" CHECK ("food_licence_number" ~ '^[0-9]{14}$');

ALTER TABLE "suppliers"
  ADD COLUMN "pan" VARCHAR(10),
  ADD COLUMN "drug_licence_numbers" VARCHAR(500),
  ADD COLUMN "food_licence_number" VARCHAR(14),
  ADD COLUMN "trade_type" "TradeType",
  ALTER COLUMN "supplier_type" DROP NOT NULL,
  ADD CONSTRAINT "suppliers_pan_check" CHECK ("pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  ADD CONSTRAINT "suppliers_food_licence_number_check" CHECK ("food_licence_number" ~ '^[0-9]{14}$');

COMMIT;
