-- Returned goods and dispatches (Task 8). Goods returned before they were dispatched are no longer dispatchable, and a
-- dispatch is not cancelled once goods of its lines were returned after it.
--
-- The totals of a line do not tell whether returned goods had been dispatched. Its documents do, so what can still be
-- dispatched is calculated from them, and kept here: sales are searched by it, the database can check it, and goods
-- that were taken off stay off when a dispatch is recorded late.

BEGIN;

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "dispatchable_quantity" DECIMAL(18,3);

-- Reaches the rows of every business. An UPDATE is limited by Row-Level Security.
ALTER TABLE "sale_items"
  ALTER COLUMN "dispatchable_quantity" TYPE DECIMAL(18,3) USING "quantity",
  ALTER COLUMN "dispatchable_quantity" SET NOT NULL;

DROP TRIGGER "sale_items_guard" ON "sale_items";
CREATE TRIGGER "sale_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sale_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line(
    'sales', 'sale_id', 'returned_quantity', 'dispatched_quantity', 'dispatchable_quantity', 'updated_at'
  );

-- Lines that already have dispatches or returns, by the rule of the service: in the order of their dates, and on one
-- day as they were entered, goods that came back had been dispatched as far as the customer had any.
DO $$
DECLARE
  business uuid;
BEGIN
  FOR business IN SELECT "id" FROM "businesses" LOOP
    PERFORM set_config('app.tenant_id', business::text, true);
    UPDATE "sale_items" s
      SET "dispatchable_quantity" = GREATEST(s."dispatched_quantity", s."quantity" - GREATEST(l."never_dispatched", 0))
      FROM (
        SELECT "sale_item_id", max("returned_beyond_dispatched") AS "never_dispatched"
        FROM (
          SELECT "sale_item_id",
            sum("returned") OVER (PARTITION BY "sale_item_id" ORDER BY "date", "entered_at") AS "returned_beyond_dispatched"
          FROM (
            SELECT i."sale_item_id", d."dispatch_date" AS "date", d."created_at" AS "entered_at", -i."quantity" AS "returned"
              FROM "dispatch_items" i JOIN "dispatches" d ON d."id" = i."dispatch_id" AND d."status" = 'ACTIVE'
              WHERE i."tenant_id" = business
            UNION ALL
            SELECT i."sale_item_id", r."return_date", r."created_at", i."quantity"
              FROM "sales_return_items" i
              JOIN "sales_returns" r ON r."id" = i."sales_return_id" AND r."status" = 'CONFIRMED'
              WHERE i."tenant_id" = business
          ) movements
        ) so_far
        GROUP BY "sale_item_id"
      ) l
      WHERE s."tenant_id" = business AND s."id" = l."sale_item_id";
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$$;

ALTER TABLE "sale_items"
  DROP CONSTRAINT "sale_items_dispatched_quantity_check",
  ADD CONSTRAINT "sale_items_dispatched_quantity_check" CHECK (
    "dispatched_quantity" BETWEEN 0 AND "dispatchable_quantity"
  ),
  -- What is no longer dispatchable was returned, and what was returned beyond it had been dispatched.
  ADD CONSTRAINT "sale_items_undispatched_return_check" CHECK (
    "quantity" - "dispatchable_quantity"
      BETWEEN GREATEST("returned_quantity" - "dispatched_quantity", 0) AND "returned_quantity"
  );

-- Whatever is dispatched, cancelled or returned later.
CREATE FUNCTION keep_returned_undispatchable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'returned goods of sale line % cannot become dispatchable again', OLD.id
    USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "sale_items_dispatchable" BEFORE UPDATE ON "sale_items" FOR EACH ROW
  WHEN (NEW."quantity" - NEW."dispatchable_quantity" < OLD."quantity" - OLD."dispatchable_quantity")
  EXECUTE FUNCTION keep_returned_undispatchable();

-- Goods that came back after a dispatch may have left with it, so it stays.
CREATE FUNCTION check_dispatch_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Waits for a return that is being confirmed, and makes a later one wait.
  PERFORM 1 FROM sale_items
    WHERE id IN (SELECT sale_item_id FROM dispatch_items WHERE dispatch_id = NEW.id) ORDER BY id FOR UPDATE;
  IF EXISTS (
    SELECT FROM dispatch_items d
    JOIN sales_return_items i ON i.sale_item_id = d.sale_item_id
    JOIN sales_returns r ON r.id = i.sales_return_id AND r.status = 'CONFIRMED'
    WHERE d.dispatch_id = NEW.id AND (r.return_date, r.confirmed_at) >= (NEW.dispatch_date, NEW.created_at)
  ) THEN
    RAISE EXCEPTION 'goods of dispatch % were returned, so it cannot be cancelled', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "dispatches_cancellation" BEFORE UPDATE OF "status" ON "dispatches"
  FOR EACH ROW WHEN (NEW."status" = 'CANCELLED') EXECUTE FUNCTION check_dispatch_cancellation();

COMMIT;
