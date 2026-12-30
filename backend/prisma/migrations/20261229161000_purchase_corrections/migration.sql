-- Correcting a confirmed purchase bill in place: it keeps its number and dates, and every earlier version is kept in
-- its history. Stock, costs and the ledger get new records for the difference. None of the old ones changes.
--
-- Only new tables, new columns that are null or 0 for existing rows, and checks that existing rows fulfil. What
-- 20261229130000 prepared for another way of correcting is taken away again, as long as nobody has used it.

BEGIN;

-- ============================================================================
-- 0. Corrections no longer cancel a bill and confirm another one in its place
-- ============================================================================

-- Stops the migration if a bill was corrected in that way, because its link would be lost. A constraint checks every
-- row, while a query of the schema owner sees none, because Row-Level Security is forced.
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_never_amended" CHECK (
  "amends_purchase_id" IS NULL AND "first_entered_at" IS NULL
);

DROP TRIGGER "purchases_reversed" ON "purchases";
DROP FUNCTION check_purchase_reversed();
DROP TRIGGER "purchases_cancellation" ON "purchases";
DROP FUNCTION check_purchase_cancellation();
-- With them go their constraints and index.
ALTER TABLE "purchases" DROP COLUMN "amends_purchase_id", DROP COLUMN "first_entered_at";

ALTER TABLE "purchases"
  ADD COLUMN "revision" SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN "modified_bill_date" DATE,
  ADD CONSTRAINT "purchases_revision_check" CHECK (
    "revision" >= 0 AND ("revision" > 0) = ("modified_bill_date" IS NOT NULL)
  );

-- ============================================================================
-- 1. The history
-- ============================================================================

CREATE TABLE "purchase_corrections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "revision" SMALLINT NOT NULL,
    "purchase_number" VARCHAR(50) NOT NULL,
    "bill_date" DATE NOT NULL,
    "modified_bill_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "total_difference" DECIMAL(18,2) NOT NULL,
    "cost_difference" DECIMAL(18,2) NOT NULL,
    "stock_adjustment" DECIMAL(18,2) NOT NULL,
    "transaction_id" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "purchase_corrections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_corrections_revision_check" CHECK ("revision" > 0),
    CONSTRAINT "purchase_corrections_dates_check" CHECK ("modified_bill_date" >= "bill_date"),
    CONSTRAINT "purchase_corrections_reason_check" CHECK (btrim("reason") <> '')
);
CREATE UNIQUE INDEX "purchase_corrections_tenant_id_id_key" ON "purchase_corrections"("tenant_id", "id");
CREATE UNIQUE INDEX "purchase_corrections_tenant_id_purchase_id_revision_key" ON "purchase_corrections"("tenant_id", "purchase_id", "revision");
ALTER TABLE "purchase_corrections" ADD CONSTRAINT "purchase_corrections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_corrections" ADD CONSTRAINT "purchase_corrections_tenant_id_purchase_id_fkey" FOREIGN KEY ("tenant_id", "purchase_id") REFERENCES "purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_corrections" ADD CONSTRAINT "purchase_corrections_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- What a correction did to the goods of one line: how many were still there, and what of the difference went to them.
CREATE TABLE "purchase_correction_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "correction_id" UUID NOT NULL,
    "purchase_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "batch_id" UUID,
    "previous_quantity" DECIMAL(18,3) NOT NULL,
    "new_quantity" DECIMAL(18,3) NOT NULL,
    "previous_unit_cost" DECIMAL(18,4) NOT NULL,
    "new_unit_cost" DECIMAL(18,4) NOT NULL,
    "remaining_quantity" DECIMAL(18,3) NOT NULL,
    "cost_difference" DECIMAL(18,2) NOT NULL,
    "stock_adjustment" DECIMAL(18,2) NOT NULL,
    -- Where the correction stands among the stock movements: those with a higher posting_seq came after it.
    "stock_position" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_correction_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_correction_lines_quantity_check" CHECK (
      "previous_quantity" >= 0 AND "previous_unit_cost" >= 0 AND "new_unit_cost" >= 0
      AND "remaining_quantity" BETWEEN 0 AND "previous_quantity"
      -- What was sold or used stays covered by the bill.
      AND "new_quantity" >= "previous_quantity" - "remaining_quantity"
    )
);
CREATE UNIQUE INDEX "purchase_correction_lines_tenant_id_id_key" ON "purchase_correction_lines"("tenant_id", "id");
CREATE UNIQUE INDEX "purchase_correction_lines_tenant_id_correction_id_purchase__key" ON "purchase_correction_lines"("tenant_id", "correction_id", "purchase_item_id");
CREATE INDEX "purchase_correction_lines_tenant_id_purchase_item_id_idx" ON "purchase_correction_lines"("tenant_id", "purchase_item_id");
ALTER TABLE "purchase_correction_lines" ADD CONSTRAINT "purchase_correction_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_correction_lines" ADD CONSTRAINT "purchase_correction_lines_tenant_id_correction_id_fkey" FOREIGN KEY ("tenant_id", "correction_id") REFERENCES "purchase_corrections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_correction_lines" ADD CONSTRAINT "purchase_correction_lines_tenant_id_purchase_item_id_fkey" FOREIGN KEY ("tenant_id", "purchase_item_id") REFERENCES "purchase_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_correction_lines" ADD CONSTRAINT "purchase_correction_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "purchase_correction_lines" ADD CONSTRAINT "purchase_correction_lines_tenant_id_product_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "product_id", "batch_id") REFERENCES "product_batches"("tenant_id", "product_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================
-- 2. Stock movements and ledger entries of corrections
-- ============================================================================

ALTER TABLE "stock_movements" ADD COLUMN "purchase_correction_line_id" UUID;
CREATE UNIQUE INDEX "stock_movements_tenant_id_purchase_correction_line_id_key" ON "stock_movements"("tenant_id", "purchase_correction_line_id");
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_purchase_correction_line_id_fkey" FOREIGN KEY ("tenant_id", "purchase_correction_line_id") REFERENCES "purchase_correction_lines"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "stock_movements"
  DROP CONSTRAINT "stock_movements_quantity_check",
  ADD CONSTRAINT "stock_movements_quantity_check" CHECK (
    -- A correction of a price changes the cost of the goods, and not how many there are.
    ("quantity" <> 0 OR "movement_type" = 'PURCHASE_CORRECTION') AND "previous_quantity" >= 0 AND "new_quantity" >= 0
    AND "new_quantity" = "previous_quantity" + "quantity"
  ),
  DROP CONSTRAINT "stock_movements_source_check",
  ADD CONSTRAINT "stock_movements_source_check" CHECK (
    num_nonnulls("purchase_item_id", "sale_item_id", "purchase_return_item_id", "sales_return_item_id",
                 "stock_adjustment_id", "reverses_movement_id", "purchase_correction_line_id") = 1
    AND CASE "movement_type"
      WHEN 'PURCHASE' THEN "purchase_item_id" IS NOT NULL
      WHEN 'SALE' THEN "sale_item_id" IS NOT NULL
      WHEN 'PURCHASE_RETURN' THEN "purchase_return_item_id" IS NOT NULL
      WHEN 'SALES_RETURN' THEN "sales_return_item_id" IS NOT NULL
      WHEN 'REVERSAL' THEN "reverses_movement_id" IS NOT NULL
      WHEN 'PURCHASE_CORRECTION' THEN "purchase_correction_line_id" IS NOT NULL
      ELSE "stock_adjustment_id" IS NOT NULL
    END
  );

ALTER TABLE "supplier_ledger_entries" ADD COLUMN "purchase_correction_id" UUID;
CREATE UNIQUE INDEX "supplier_ledger_entries_tenant_id_purchase_correction_id_key" ON "supplier_ledger_entries"("tenant_id", "purchase_correction_id");
ALTER TABLE "supplier_ledger_entries" ADD CONSTRAINT "supplier_ledger_entries_tenant_id_purchase_correction_id_fkey" FOREIGN KEY ("tenant_id", "purchase_correction_id") REFERENCES "purchase_corrections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "supplier_ledger_entries"
  DROP CONSTRAINT "supplier_ledger_entries_source_check",
  ADD CONSTRAINT "supplier_ledger_entries_source_check" CHECK (
    num_nonnulls("opening_balance_id", "purchase_id", "payment_id", "purchase_return_id", "reverses_entry_id",
                 "purchase_correction_id") = 1
    AND CASE "entry_type"
      WHEN 'OPENING_BALANCE' THEN "opening_balance_id" IS NOT NULL
      WHEN 'PURCHASE' THEN "purchase_id" IS NOT NULL
      WHEN 'PURCHASE_RETURN' THEN "purchase_return_id" IS NOT NULL
      WHEN 'REVERSAL' THEN "reverses_entry_id" IS NOT NULL
      WHEN 'PURCHASE_CORRECTION' THEN "purchase_correction_id" IS NOT NULL
      ELSE "payment_id" IS NOT NULL
    END
  );

-- A line that a correction takes off the bill stays with a quantity of 0, because its stock movements name it.
ALTER TABLE "purchase_items"
  DROP CONSTRAINT "purchase_items_amounts_check",
  ADD CONSTRAINT "purchase_items_amounts_check" CHECK (
    "quantity" >= 0 AND "taxable_amount" >= 0 AND "cgst_amount" >= 0 AND "sgst_amount" >= 0 AND "igst_amount" >= 0
    AND "line_total" = "taxable_amount" + "cgst_amount" + "sgst_amount" + "igst_amount"
  );

-- ============================================================================
-- 3. A confirmed bill changes only together with its history
-- ============================================================================

-- Marks the transaction, so that nothing can be changed later with an old correction as the excuse. The time counts too,
-- because a server that was restored from a dump counts its transactions from the start again.
CREATE FUNCTION stamp_purchase_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.transaction_id := pg_current_xact_id()::text::bigint;
  NEW.created_at := transaction_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER "purchase_corrections_stamp" BEFORE INSERT ON "purchase_corrections"
  FOR EACH ROW EXECUTE FUNCTION stamp_purchase_correction();

-- Whether this transaction is making this revision of the bill.
CREATE FUNCTION is_correcting_purchase(purchase uuid, wanted integer) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT FROM purchase_corrections
    WHERE purchase_id = purchase AND revision = wanted AND transaction_id = pg_current_xact_id()::text::bigint
      AND created_at = transaction_timestamp()::timestamptz(3)
  )
$$;

-- As before, except for the part on corrections.
CREATE OR REPLACE FUNCTION guard_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_count bigint;
  totals_match boolean;
  allowed text[] := ARRAY['notes', 'updated_at', 'updated_by_id'];
  -- What a correction never touches: the identity of the bill, its dates, and what was paid.
  kept text[] := ARRAY['id', 'tenant_id', 'purchase_number', 'invoice_date', 'purchase_date', 'financial_year_id',
    'supplier_id', 'status', 'created_at', 'created_by_id', 'confirmed_at', 'confirmed_by_id', 'cancelled_at',
    'cancelled_by_id', 'cancellation_reason', 'paid_amount', 'credited_amount'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION '% must be created as a draft', TG_TABLE_NAME USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION '% % is % and cannot be deleted', TG_TABLE_NAME, OLD.id, OLD.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'DRAFT' THEN
    IF NEW.status = 'CANCELLED' THEN
      RAISE EXCEPTION 'a draft is deleted, not cancelled' USING ERRCODE = 'check_violation';
    ELSIF NEW.status = 'CONFIRMED' THEN
      EXECUTE format(
        'SELECT count(*), (coalesce(sum(taxable_amount), 0), coalesce(sum(cgst_amount), 0),
                           coalesce(sum(sgst_amount), 0), coalesce(sum(igst_amount), 0)) = ($2, $3, $4, $5)
         FROM %I WHERE %I = $1', TG_ARGV[0], TG_ARGV[1])
        INTO line_count, totals_match
        USING NEW.id, NEW.taxable_amount, NEW.cgst_amount, NEW.sgst_amount, NEW.igst_amount;
      IF line_count = 0 OR NOT totals_match THEN
        RAISE EXCEPTION '% % has no lines or its totals do not match them', TG_TABLE_NAME, NEW.id
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'purchases' AND OLD.status = 'CONFIRMED'
     AND (to_jsonb(NEW) ->> 'revision')::integer = (to_jsonb(OLD) ->> 'revision')::integer + 1
     AND is_correcting_purchase(OLD.id, (to_jsonb(NEW) ->> 'revision')::integer)
     AND NOT EXISTS (SELECT FROM unnest(kept) AS k WHERE to_jsonb(NEW) -> k IS DISTINCT FROM to_jsonb(OLD) -> k) THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'CONFIRMED' THEN
    -- The business never cancels a purchase bill. It is corrected instead.
    IF TG_TABLE_NAME = 'purchases' AND NEW.status = 'CANCELLED' THEN
      RAISE EXCEPTION 'a confirmed purchase is corrected, not cancelled' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'DRAFT' THEN
      RAISE EXCEPTION '% % cannot return to draft', TG_TABLE_NAME, OLD.id USING ERRCODE = 'check_violation';
    END IF;
    allowed := allowed
      || ARRAY['status', 'cancelled_at', 'cancelled_by_id', 'cancellation_reason']
      || TG_ARGV[2:];
  END IF;

  IF to_jsonb(NEW) - allowed IS DISTINCT FROM to_jsonb(OLD) - allowed THEN
    RAISE EXCEPTION '% % is % and cannot be edited', TG_TABLE_NAME, OLD.id, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- As before, except for the part on corrections.
CREATE OR REPLACE FUNCTION guard_document_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  parent_status text;
  parent_revision integer;
  allowed text[] := TG_ARGV[2:];
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) -> TG_ARGV[1] <> line -> TG_ARGV[1] THEN
    RAISE EXCEPTION 'a % row cannot move to another document', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;

  -- The lock makes a line change wait for a confirmation in progress.
  EXECUTE format('SELECT status::text FROM %I WHERE id = $1 FOR SHARE', TG_ARGV[0])
    INTO parent_status USING (line ->> TG_ARGV[1])::uuid;

  -- No parent: a draft is being deleted with its lines, or the foreign key will fail.
  IF parent_status IS NULL OR parent_status = 'DRAFT' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- After the bill itself got its new revision. The goods of a line stay the same goods, and no line disappears.
  IF TG_TABLE_NAME = 'purchase_items' AND parent_status = 'CONFIRMED' AND TG_OP <> 'DELETE' THEN
    SELECT revision INTO parent_revision FROM purchases WHERE id = (line ->> 'purchase_id')::uuid;
    IF is_correcting_purchase((line ->> 'purchase_id')::uuid, parent_revision)
       AND (TG_OP = 'INSERT' OR (line -> 'id', line -> 'product_id', line -> 'batch_id', line -> 'returned_quantity') IS NOT DISTINCT FROM
         (to_jsonb(OLD) -> 'id', to_jsonb(OLD) -> 'product_id', to_jsonb(OLD) -> 'batch_id', to_jsonb(OLD) -> 'returned_quantity')) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND parent_status = 'CONFIRMED' AND cardinality(allowed) > 0
     AND line - allowed = to_jsonb(OLD) - allowed THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'lines of a % document cannot change (%)', lower(parent_status), TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END
$$;

-- A line of the history belongs to a correction that is being made.
CREATE FUNCTION guard_purchase_correction_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM purchase_corrections c
    JOIN purchase_items i ON i.tenant_id = c.tenant_id AND i.purchase_id = c.purchase_id
    WHERE c.id = NEW.correction_id AND c.transaction_id = pg_current_xact_id()::text::bigint
      AND c.created_at = transaction_timestamp()::timestamptz(3)
      AND i.id = NEW.purchase_item_id AND i.product_id = NEW.product_id AND i.batch_id IS NOT DISTINCT FROM NEW.batch_id
  ) THEN
    RAISE EXCEPTION 'purchase correction % is complete, or has no such line', NEW.correction_id
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.stock_position := nextval('stock_movements_posting_seq_seq');
  RETURN NEW;
END
$$;
CREATE TRIGGER "purchase_correction_lines_guard" BEFORE INSERT ON "purchase_correction_lines"
  FOR EACH ROW EXECUTE FUNCTION guard_purchase_correction_line();

-- Runs at commit: the bill, its lines, its stock and what is owed say the same, and the history is complete.
CREATE FUNCTION assert_purchase_corrected(tenant uuid, correction uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  bill purchases%ROWTYPE;
  history purchase_corrections%ROWTYPE;
  problem text;
BEGIN
  SELECT * INTO history FROM purchase_corrections WHERE tenant_id = tenant AND id = correction;
  SELECT * INTO bill FROM purchases WHERE tenant_id = tenant AND id = history.purchase_id;
  IF bill.revision < history.revision THEN
    problem := 'the bill was not changed';
  ELSIF bill.revision > history.revision THEN
    RETURN; -- Corrected again in the same transaction, which checks the result.
  ELSIF (bill.purchase_number, bill.invoice_date, bill.modified_bill_date) IS DISTINCT FROM
        (history.purchase_number, history.bill_date, history.modified_bill_date) THEN
    problem := 'the history names another bill or date';
  ELSIF NOT EXISTS (SELECT FROM purchase_items WHERE tenant_id = bill.tenant_id AND purchase_id = bill.id AND quantity > 0)
     OR (SELECT (sum(taxable_amount), sum(cgst_amount), sum(sgst_amount), sum(igst_amount)) FROM purchase_items
         WHERE tenant_id = bill.tenant_id AND purchase_id = bill.id)
        IS DISTINCT FROM (bill.taxable_amount, bill.cgst_amount, bill.sgst_amount, bill.igst_amount) THEN
    problem := 'the totals do not match the lines';
  ELSIF bill.grand_total <> (
    SELECT coalesce(sum(e.credit - e.debit), 0) FROM supplier_ledger_entries e
    LEFT JOIN purchase_corrections c ON c.tenant_id = e.tenant_id AND c.id = e.purchase_correction_id
    WHERE e.tenant_id = bill.tenant_id AND e.supplier_id = bill.supplier_id
      AND bill.id IN (e.purchase_id, c.purchase_id)
  ) THEN
    problem := 'the ledger does not match the total';
  ELSIF EXISTS (
    SELECT FROM purchase_items i WHERE i.tenant_id = bill.tenant_id AND i.purchase_id = bill.id AND i.quantity <> (
      SELECT coalesce(sum(m.quantity), 0) FROM stock_movements m
      LEFT JOIN purchase_correction_lines l ON l.tenant_id = m.tenant_id AND l.id = m.purchase_correction_line_id
      WHERE m.tenant_id = i.tenant_id AND m.product_id = i.product_id AND i.id IN (m.purchase_item_id, l.purchase_item_id)
    )
  ) THEN
    problem := 'the stock does not match the lines';
  ELSIF (history.cost_difference, history.stock_adjustment) IS DISTINCT FROM (
    SELECT (coalesce(sum(cost_difference), 0), coalesce(sum(stock_adjustment), 0)) FROM purchase_correction_lines
    WHERE tenant_id = tenant AND correction_id = correction
  ) THEN
    problem := 'the history does not add up';
  END IF;
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'correction of purchase %: %', bill.id, problem USING ERRCODE = 'check_violation';
  END IF;
END
$$;

CREATE FUNCTION check_purchase_corrected() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_purchase_corrected(NEW.tenant_id, NEW.id);
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "purchase_corrections_complete" AFTER INSERT ON "purchase_corrections"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_purchase_corrected();

-- Again after a later change of a line, which can come after the check of the history has already run.
CREATE FUNCTION check_corrected_purchase_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  latest uuid;
BEGIN
  SELECT c.id INTO latest FROM purchases p
  JOIN purchase_corrections c ON c.tenant_id = p.tenant_id AND c.purchase_id = p.id AND c.revision = p.revision
  WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.purchase_id AND p.status = 'CONFIRMED';
  IF latest IS NOT NULL THEN
    PERFORM assert_purchase_corrected(NEW.tenant_id, latest);
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER "purchase_items_corrected" AFTER INSERT OR UPDATE ON "purchase_items"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_corrected_purchase_line();

-- ============================================================================
-- 4. Who may do what
-- ============================================================================

-- History: no UPDATE or DELETE.
GRANT SELECT, INSERT ON "purchase_corrections", "purchase_correction_lines" TO shop_erp_app;
ALTER TABLE "purchase_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_corrections" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "purchase_corrections"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE "purchase_correction_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_correction_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "purchase_correction_lines"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

COMMIT;
