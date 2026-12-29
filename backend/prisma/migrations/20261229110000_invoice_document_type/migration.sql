-- What an invoice is called under the GST rules, decided and kept at its confirmation.
--
-- No existing business is taken for a composition taxpayer. Sales that are confirmed already keep an empty type, and are
-- still called "Invoice". The trigger "sales_guard" protects the new column of confirmed sales like the others.

BEGIN;

CREATE TYPE "InvoiceDocumentType" AS ENUM ('TAX_INVOICE', 'BILL_OF_SUPPLY', 'INVOICE_CUM_BILL_OF_SUPPLY', 'INVOICE');

ALTER TABLE "businesses" ADD COLUMN "is_composition_taxpayer" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sales"
  ADD COLUMN "document_type" "InvoiceDocumentType",
  ADD COLUMN "seller_is_composition_taxpayer" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
