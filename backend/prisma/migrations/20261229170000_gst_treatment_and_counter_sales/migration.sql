-- Why goods have no GST, which their rate of 0 does not say, and which sales were made at the counter.
--
-- Existing rows are not rewritten or classified: nobody has said yet whether goods at 0% are nil-rated, exempt or
-- outside GST. Whoever sells them next is asked.

BEGIN;

CREATE TYPE "GstTreatment" AS ENUM ('TAXABLE', 'NIL_RATED', 'EXEMPT', 'NON_GST');

ALTER TABLE "products"
  ADD COLUMN "gst_treatment" "GstTreatment",
  ADD CONSTRAINT "products_gst_treatment_check" CHECK (("gst_treatment" = 'TAXABLE') = ("gst_rate" > 0));
ALTER TABLE "sale_items"
  ADD COLUMN "gst_treatment" "GstTreatment",
  -- What the product said when the line was saved, to tell a reason that was entered on the line from a copied one.
  ADD COLUMN "list_gst_treatment" "GstTreatment",
  ADD CONSTRAINT "sale_items_gst_treatment_check" CHECK (("gst_treatment" = 'TAXABLE') = ("gst_rate" > 0));
ALTER TABLE "sales" ADD COLUMN "is_counter_sale" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
