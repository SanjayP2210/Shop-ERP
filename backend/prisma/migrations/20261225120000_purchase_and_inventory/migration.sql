-- Purchases and stock (Task 7): the average cost on every movement, drafts of stock adjustments, and
-- batch numbers that ignore case and surrounding spaces.
--
-- No released version writes stock_movements or stock_adjustments, so both are expected to be empty.
-- If one has rows, the new NOT NULL columns make this fail, and nothing changes: it is one transaction.
-- Then stop and decide on their values. Do not delete the rows.

BEGIN;

-- ============================================================================
-- 1. Moving weighted average cost
-- ============================================================================

ALTER TABLE "stock_movements"
  ADD COLUMN "average_cost" DECIMAL(18,4) NOT NULL,
  ADD CONSTRAINT "stock_movements_average_cost_check" CHECK ("average_cost" >= 0);

-- ============================================================================
-- 2. Batch numbers: "ab-1" and " AB-1" are the same batch
-- ============================================================================

DROP INDEX "product_batches_tenant_id_product_id_batch_number_key";
CREATE UNIQUE INDEX "product_batches_tenant_id_product_id_batch_number_key"
  ON "product_batches" ("tenant_id", "product_id", lower(btrim("batch_number")));

-- ============================================================================
-- 3. Stock adjustments are drafted, then confirmed
-- ============================================================================

ALTER TABLE "stock_adjustments"
  ADD COLUMN "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "counted_quantity" DECIMAL(18,3),
  ADD COLUMN "confirmed_at" TIMESTAMPTZ(3),
  ADD COLUMN "confirmed_by_id" UUID,
  ADD COLUMN "updated_at" TIMESTAMPTZ(3) NOT NULL,
  ADD COLUMN "updated_by_id" UUID,
  ALTER COLUMN "adjustment_number" DROP NOT NULL,
  ALTER COLUMN "financial_year_id" DROP NOT NULL,
  ALTER COLUMN "unit_cost" DROP NOT NULL;

ALTER TABLE "stock_adjustments"
  ADD CONSTRAINT "stock_adjustments_tenant_id_confirmed_by_id_fkey" FOREIGN KEY ("tenant_id", "confirmed_by_id")
    REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "stock_adjustments_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id")
    REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "stock_adjustments_lifecycle_check" CHECK (
    CASE "status"
      WHEN 'DRAFT' THEN num_nonnulls("adjustment_number", "financial_year_id", "confirmed_at", "confirmed_by_id") = 0
      WHEN 'CONFIRMED' THEN
        num_nonnulls("adjustment_number", "financial_year_id", "confirmed_at", "confirmed_by_id", "unit_cost") = 5
      ELSE FALSE
    END
  ),
  -- The stock before the count, which cannot have been negative.
  ADD CONSTRAINT "stock_adjustments_counted_quantity_check"
    CHECK ("counted_quantity" >= 0 AND "counted_quantity" - "quantity" >= 0);

-- Several drafts of opening stock may exist, but only one is ever confirmed.
DROP INDEX "stock_adjustments_opening_stock_key";
CREATE UNIQUE INDEX "stock_adjustments_opening_stock_key"
  ON "stock_adjustments" ("tenant_id", "product_id", "batch_id") NULLS NOT DISTINCT
  WHERE "adjustment_type" = 'OPENING_STOCK' AND "status" = 'CONFIRMED';

-- Until now the application role could not change this table at all. It now may, but only drafts. An
-- adjustment has no lines, so guard_document() does not fit.
CREATE FUNCTION guard_stock_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'stock_adjustments must be created as a draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'stock adjustment % is % and cannot be changed', OLD.id, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER "stock_adjustments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "stock_adjustments"
  FOR EACH ROW EXECUTE FUNCTION guard_stock_adjustment();

-- Runs at commit: an adjustment is confirmed together with exactly the movement it describes, or not at all.
-- It fires for the movement too, so none can be posted for a draft.
CREATE FUNCTION check_adjustment_posted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  adjustment uuid := CASE TG_TABLE_NAME WHEN 'stock_movements' THEN (to_jsonb(NEW) ->> 'stock_adjustment_id')::uuid ELSE NEW.id END;
BEGIN
  IF NOT EXISTS (
    SELECT FROM stock_adjustments a
    JOIN stock_movements m ON m.tenant_id = a.tenant_id AND m.stock_adjustment_id = a.id
    WHERE a.id = adjustment AND a.status = 'CONFIRMED'
      AND m.movement_type::text = a.adjustment_type::text AND m.product_id = a.product_id
      AND m.batch_id IS NOT DISTINCT FROM a.batch_id
      AND (m.quantity, m.unit_cost, m.movement_date) = (a.quantity, a.unit_cost, a.adjustment_date)
  ) THEN
    RAISE EXCEPTION 'stock adjustment % and its movement do not match', adjustment USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "stock_adjustments_posted" AFTER UPDATE ON "stock_adjustments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."status" = 'CONFIRMED')
  EXECUTE FUNCTION check_adjustment_posted();
CREATE CONSTRAINT TRIGGER "stock_movements_adjustment_posted" AFTER INSERT ON "stock_movements"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."stock_adjustment_id" IS NOT NULL)
  EXECUTE FUNCTION check_adjustment_posted();

GRANT UPDATE, DELETE ON "stock_adjustments" TO shop_erp_app;

COMMIT;
