-- Sales and dispatch (Task 8): dispatch documents, what a discount is measured against, and why returned
-- goods did not go back to stock.
--
-- No released version writes sales or their returns, so those tables are expected to be empty. If
-- sales_return_items has rows, the new NOT NULL column makes this fail, and nothing changes: it is one
-- transaction. Then stop and decide on their values. Do not delete the rows.

BEGIN;

-- CreateEnum
CREATE TYPE "ReturnDisposition" AS ENUM ('SELLABLE', 'DAMAGED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "DispatchStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'DISPATCH';

-- DropIndex
DROP INDEX "sales_return_items_tenant_id_sales_return_id_sale_item_id_i_key";

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "discount_authorized_by_id" UUID,
ADD COLUMN     "effective_discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "dispatched_quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
ADD COLUMN     "list_price" DECIMAL(18,4);

-- AlterTable
ALTER TABLE "sales_return_items" ADD COLUMN     "disposition" "ReturnDisposition" NOT NULL;

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "sales_prices_include_tax" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "dispatches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "dispatch_number" VARCHAR(50) NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "dispatch_date" DATE NOT NULL,
    "remarks" TEXT,
    "status" "DispatchStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancellation_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dispatches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispatch_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "dispatch_id" UUID NOT NULL,
    "sale_item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispatch_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dispatches_tenant_id_financial_year_id_idx" ON "dispatches"("tenant_id", "financial_year_id");

-- CreateIndex
CREATE INDEX "dispatches_tenant_id_dispatch_date_idx" ON "dispatches"("tenant_id", "dispatch_date");

-- CreateIndex
CREATE UNIQUE INDEX "dispatches_tenant_id_id_key" ON "dispatches"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dispatches_tenant_id_sale_id_id_key" ON "dispatches"("tenant_id", "sale_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dispatches_tenant_id_dispatch_number_key" ON "dispatches"("tenant_id", "dispatch_number");

-- CreateIndex
CREATE INDEX "dispatch_items_tenant_id_sale_item_id_idx" ON "dispatch_items"("tenant_id", "sale_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispatch_items_tenant_id_dispatch_id_sale_item_id_key" ON "dispatch_items"("tenant_id", "dispatch_id", "sale_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_return_items_tenant_id_sales_return_id_sale_item_id_d_key" ON "sales_return_items"("tenant_id", "sales_return_id", "sale_item_id", "disposition");

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_discount_authorized_by_id_fkey" FOREIGN KEY ("tenant_id", "discount_authorized_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_tenant_id_financial_year_id_fkey" FOREIGN KEY ("tenant_id", "financial_year_id") REFERENCES "financial_years"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_tenant_id_sale_id_fkey" FOREIGN KEY ("tenant_id", "sale_id") REFERENCES "sales"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_tenant_id_cancelled_by_id_fkey" FOREIGN KEY ("tenant_id", "cancelled_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatch_items" ADD CONSTRAINT "dispatch_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatch_items" ADD CONSTRAINT "dispatch_items_tenant_id_sale_id_dispatch_id_fkey" FOREIGN KEY ("tenant_id", "sale_id", "dispatch_id") REFERENCES "dispatches"("tenant_id", "sale_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dispatch_items" ADD CONSTRAINT "dispatch_items_tenant_id_sale_id_sale_item_id_fkey" FOREIGN KEY ("tenant_id", "sale_id", "sale_item_id") REFERENCES "sale_items"("tenant_id", "sale_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================
-- Rules of the new columns and tables
-- ============================================================================

ALTER TABLE "sales"
  ADD CONSTRAINT "sales_effective_discount_check" CHECK ("effective_discount_percent" BETWEEN 0 AND 100),
  -- The last protection of OQ-29: an exceptional discount is never confirmed without who allowed it.
  ADD CONSTRAINT "sales_discount_authorization_check" CHECK (
    "status" = 'DRAFT' OR "effective_discount_percent" <= 5 OR "discount_authorized_by_id" IS NOT NULL
  ),
  -- The total is in whole rupees, and the difference is all that the round-off covers (OQ-07).
  ADD CONSTRAINT "sales_whole_rupee_check" CHECK (abs("round_off") <= 0.5 AND "grand_total" = round("grand_total"));

ALTER TABLE "sale_items"
  ADD CONSTRAINT "sale_items_list_price_check" CHECK ("list_price" >= 0),
  ADD CONSTRAINT "sale_items_dispatched_quantity_check" CHECK ("dispatched_quantity" BETWEEN 0 AND "quantity");

ALTER TABLE "sales_return_items"
  ADD CONSTRAINT "sales_return_items_disposition_check" CHECK ("is_sellable" = ("disposition" = 'SELLABLE'));

ALTER TABLE "dispatches"
  ADD CONSTRAINT "dispatches_lifecycle_check" CHECK (
    num_nonnulls("cancelled_at", "cancelled_by_id", "cancellation_reason") =
      CASE "status" WHEN 'CANCELLED' THEN 3 ELSE 0 END
  );

ALTER TABLE "dispatch_items"
  ADD CONSTRAINT "dispatch_items_quantity_check" CHECK ("quantity" > 0);

-- The quantity dispatched of a line of a confirmed sale may now change, like the quantity returned.
DROP TRIGGER "sale_items_guard" ON "sale_items";
CREATE TRIGGER "sale_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sale_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line(
    'sales', 'sale_id', 'returned_quantity', 'dispatched_quantity', 'updated_at'
  );

-- A dispatch is created for a confirmed sale, and afterwards can only be cancelled.
CREATE FUNCTION guard_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allowed text[] := ARRAY['status', 'cancelled_at', 'cancelled_by_id', 'cancellation_reason', 'updated_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM sales WHERE id = NEW.sale_id AND status = 'CONFIRMED' FOR SHARE;
    IF NOT FOUND OR NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a dispatch is created as active, for a confirmed sale' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'ACTIVE' AND NEW.status = 'CANCELLED'
     AND to_jsonb(NEW) - allowed = to_jsonb(OLD) - allowed THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'dispatch % cannot be edited or deleted', OLD.id USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "dispatches_guard" BEFORE INSERT OR UPDATE OR DELETE ON "dispatches"
  FOR EACH ROW EXECUTE FUNCTION guard_dispatch();

CREATE TRIGGER "dispatch_items_guard" BEFORE UPDATE ON "dispatch_items"
  FOR EACH ROW EXECUTE FUNCTION allow_changes_only_to();

-- Lines are written with their dispatch. A cancelled one takes no more, which would count for nothing.
CREATE FUNCTION guard_new_dispatch_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM dispatches WHERE id = NEW.dispatch_id AND status = 'ACTIVE' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lines are added only to an active dispatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "dispatch_items_parent" BEFORE INSERT ON "dispatch_items"
  FOR EACH ROW EXECUTE FUNCTION guard_new_dispatch_item();

-- Runs at commit: the quantity dispatched of a sale line is exactly that of its active dispatches.
CREATE FUNCTION check_dispatched_quantity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(NEW);
  items uuid[];
BEGIN
  items := CASE TG_TABLE_NAME
    WHEN 'sale_items' THEN ARRAY[(line ->> 'id')::uuid]
    WHEN 'dispatch_items' THEN ARRAY[(line ->> 'sale_item_id')::uuid]
    ELSE ARRAY(SELECT sale_item_id FROM dispatch_items WHERE dispatch_id = (line ->> 'id')::uuid)
  END;
  IF EXISTS (
    SELECT FROM sale_items s
    WHERE s.id = ANY(items) AND s.dispatched_quantity <> (
      SELECT coalesce(sum(i.quantity), 0) FROM dispatch_items i
      JOIN dispatches d ON d.id = i.dispatch_id AND d.status = 'ACTIVE'
      WHERE i.sale_item_id = s.id
    )
  ) THEN
    RAISE EXCEPTION 'the dispatched quantity of a sale line does not match its dispatches'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "sale_items_dispatched" AFTER INSERT OR UPDATE OF "dispatched_quantity" ON "sale_items"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_dispatched_quantity();
CREATE CONSTRAINT TRIGGER "dispatch_items_dispatched" AFTER INSERT ON "dispatch_items"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_dispatched_quantity();
CREATE CONSTRAINT TRIGGER "dispatches_dispatched" AFTER UPDATE ON "dispatches"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_dispatched_quantity();

-- A sale with goods dispatched or returned is not cancelled.
CREATE FUNCTION check_sale_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM dispatches WHERE sale_id = NEW.id AND status = 'ACTIVE')
     OR EXISTS (SELECT FROM sales_returns WHERE sale_id = NEW.id AND status = 'CONFIRMED') THEN
    RAISE EXCEPTION 'sale % has a dispatch or a return and cannot be cancelled', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "sales_cancellation" BEFORE UPDATE OF "status" ON "sales"
  FOR EACH ROW WHEN (NEW."status" = 'CANCELLED') EXECUTE FUNCTION check_sale_cancellation();

-- ============================================================================
-- Application role and Row-Level Security
-- ============================================================================

GRANT SELECT, INSERT, UPDATE ON "dispatches" TO shop_erp_app;
GRANT SELECT, INSERT ON "dispatch_items" TO shop_erp_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dispatches', 'dispatch_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($sql$
      CREATE POLICY "tenant_isolation" ON %I
        USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      $sql$, t);
  END LOOP;
END
$$;

COMMIT;
