-- PAN, licence numbers and trade type of customers and suppliers, the owner and licences of a business, and
-- where its customers pay to.
--
-- Only nullable columns and one new table: existing rows stay valid and are not rewritten. The kinds that
-- customers and suppliers have already are kept. They only stop being required.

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

ALTER TABLE "businesses"
  ADD COLUMN "owner_name" VARCHAR(200),
  ADD COLUMN "pan" VARCHAR(10),
  ADD COLUMN "drug_licence_numbers" VARCHAR(500),
  ADD CONSTRAINT "businesses_pan_check" CHECK ("pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');

CREATE TABLE "business_bank_details" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "account_holder" VARCHAR(200),
    "bank_name" VARCHAR(200),
    "branch" VARCHAR(200),
    "account_number" VARCHAR(18),
    "ifsc" CHAR(11),
    "qr_image" BYTEA,
    "qr_image_type" VARCHAR(20),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "business_bank_details_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "business_bank_details_account_number_check" CHECK ("account_number" ~ '^[0-9]{6,18}$'),
    CONSTRAINT "business_bank_details_ifsc_check" CHECK ("ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
    -- The application checks the content. This keeps anything else out, whoever writes it.
    CONSTRAINT "business_bank_details_qr_image_check" CHECK (
      num_nonnulls("qr_image", "qr_image_type") IN (0, 2)
      AND ("qr_image" IS NULL OR (
        octet_length("qr_image") BETWEEN 1 AND 524288
        AND CASE "qr_image_type"
          WHEN 'image/png' THEN substring("qr_image" FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea
          WHEN 'image/jpeg' THEN substring("qr_image" FROM 1 FOR 3) = '\xffd8ff'::bytea
          ELSE FALSE
        END
      ))
    )
);

CREATE UNIQUE INDEX "business_bank_details_tenant_id_key" ON "business_bank_details"("tenant_id");

ALTER TABLE "business_bank_details" ADD CONSTRAINT "business_bank_details_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "business_bank_details" ADD CONSTRAINT "business_bank_details_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

GRANT SELECT, INSERT, UPDATE ON "business_bank_details" TO shop_erp_app;
ALTER TABLE "business_bank_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_bank_details" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "business_bank_details"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

COMMIT;
