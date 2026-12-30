-- Correcting a confirmed purchase bill: the bill is cancelled, its stock and ledger entries are reversed with new
-- records, and a new bill that names it takes its place. Nothing that is confirmed changes or disappears.
--
-- Only nullable columns and triggers. No released version cancels a purchase, so no row is affected.

BEGIN;

ALTER TABLE "purchases"
  ADD COLUMN "amends_purchase_id" UUID,
  ADD COLUMN "first_entered_at" TIMESTAMPTZ(3),
  ADD CONSTRAINT "purchases_amendment_check" CHECK (
    num_nonnulls("amends_purchase_id", "first_entered_at") IN (0, 2) AND "amends_purchase_id" <> "id"
  );

-- A bill is corrected once. The next correction is one of its replacement.
CREATE UNIQUE INDEX "purchases_tenant_id_amends_purchase_id_key" ON "purchases"("tenant_id", "amends_purchase_id");

ALTER TABLE "purchases" ADD CONSTRAINT "purchases_tenant_id_amends_purchase_id_fkey" FOREIGN KEY ("tenant_id", "amends_purchase_id") REFERENCES "purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- As for sales: goods that went back were bought on this bill, so it stays.
CREATE FUNCTION check_purchase_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM purchase_returns WHERE purchase_id = NEW.id AND status = 'CONFIRMED') THEN
    RAISE EXCEPTION 'purchase % has a return and cannot be cancelled', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "purchases_cancellation" BEFORE UPDATE OF "status" ON "purchases"
  FOR EACH ROW WHEN (NEW."status" = 'CANCELLED') EXECUTE FUNCTION check_purchase_cancellation();

-- Runs at commit: a cancelled purchase leaves neither stock nor debt, and a correction leaves no second valid bill.
CREATE FUNCTION check_purchase_reversed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'CANCELLED' AND (
    EXISTS (
      SELECT FROM purchase_items i
      JOIN stock_movements m ON m.tenant_id = i.tenant_id AND m.purchase_item_id = i.id
      LEFT JOIN stock_movements r ON r.tenant_id = m.tenant_id AND r.reverses_movement_id = m.id
      WHERE i.tenant_id = NEW.tenant_id AND i.purchase_id = NEW.id
        AND (r.id IS NULL OR r.product_id <> m.product_id OR r.batch_id IS DISTINCT FROM m.batch_id
          OR r.quantity <> -m.quantity)
    )
    OR EXISTS (
      SELECT FROM supplier_ledger_entries e
      LEFT JOIN supplier_ledger_entries r ON r.tenant_id = e.tenant_id AND r.reverses_entry_id = e.id
      WHERE e.tenant_id = NEW.tenant_id AND e.purchase_id = NEW.id
        AND (r.id IS NULL OR (r.debit, r.credit) IS DISTINCT FROM (e.credit, e.debit))
    )
  ) THEN
    RAISE EXCEPTION 'purchase % is cancelled, but its stock or ledger entries are not reversed', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.amends_purchase_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM purchases WHERE tenant_id = NEW.tenant_id AND id = NEW.amends_purchase_id AND status = 'CANCELLED'
  ) THEN
    RAISE EXCEPTION 'purchase % corrects one that is still valid', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "purchases_reversed" AFTER INSERT OR UPDATE OF "status" ON "purchases"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW."status" = 'CANCELLED' OR NEW."amends_purchase_id" IS NOT NULL)
  EXECUTE FUNCTION check_purchase_reversed();

COMMIT;
