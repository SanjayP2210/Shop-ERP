-- The owner, PAN and licences of a business, where its customers pay to, and what an invoice keeps of them.
--
-- Only nullable columns and one new table: existing rows stay valid and are not rewritten. Sales that are confirmed
-- already keep empty values, because nobody knows what the details were then.

BEGIN;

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
    "created_by_id" UUID NOT NULL,
    "replaced_at" TIMESTAMPTZ(3),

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

CREATE UNIQUE INDEX "business_bank_details_tenant_id_id_key" ON "business_bank_details"("tenant_id", "id");
-- One version of a business is in use.
CREATE UNIQUE INDEX "business_bank_details_current_key" ON "business_bank_details" ("tenant_id")
  WHERE "replaced_at" IS NULL;

ALTER TABLE "business_bank_details" ADD CONSTRAINT "business_bank_details_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "business_bank_details" ADD CONSTRAINT "business_bank_details_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- The trigger "sales_guard" already keeps every column of a confirmed sale that it does not name, so also these.
ALTER TABLE "sales"
  ADD COLUMN "seller_phone" VARCHAR(20),
  ADD COLUMN "seller_email" VARCHAR(254),
  ADD COLUMN "seller_pan" VARCHAR(10),
  ADD COLUMN "seller_drug_licence_numbers" VARCHAR(500),
  ADD COLUMN "bank_details_id" UUID;
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_bank_details_id_fkey" FOREIGN KEY ("tenant_id", "bank_details_id") REFERENCES "business_bank_details"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A version only ever goes out of use. The application cannot change what invoices show, or delete it.
GRANT SELECT, INSERT, UPDATE ("replaced_at") ON "business_bank_details" TO shop_erp_app;
ALTER TABLE "business_bank_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_bank_details" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "business_bank_details"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

COMMIT;
