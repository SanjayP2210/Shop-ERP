-- Whether the GST rate of a sales line was entered for it. Every existing line has the rate of its product, so the
-- default is right for all of them. A constant default does not rewrite the table.
ALTER TABLE "sale_items" ADD COLUMN "gst_rate_entered" BOOLEAN NOT NULL DEFAULT false;
