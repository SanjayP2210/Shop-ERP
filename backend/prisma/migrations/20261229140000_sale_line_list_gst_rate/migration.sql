-- The GST rate of the product, next to its list price, because a sales line can now have another rate. Both together say
-- what the goods cost without GST, against which a discount is measured.
--
-- Null for existing lines. All of them have the rate of their product, which is on the line already. No row is rewritten.
ALTER TABLE "sale_items"
  ADD COLUMN "list_gst_rate" DECIMAL(7,4),
  ADD CONSTRAINT "sale_items_list_gst_rate_check" CHECK ("list_gst_rate" BETWEEN 0 AND 100);
