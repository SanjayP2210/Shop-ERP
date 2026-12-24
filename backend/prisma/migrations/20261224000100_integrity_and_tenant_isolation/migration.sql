-- Rules Prisma cannot express. See docs/architecture/database-design.md.
--
-- 1. Uniqueness        4. Stock history
-- 2. CHECK constraints 5. Payments and allocations
-- 3. Documents         6. Application role, grants and Row-Level Security

-- ============================================================================
-- 1. Uniqueness
-- ============================================================================

-- One stock row per product when there is no batch: NULL batches must collide.
DROP INDEX "inventory_tenant_id_product_id_batch_id_key";
CREATE UNIQUE INDEX "inventory_tenant_id_product_id_batch_id_key"
  ON "inventory" ("tenant_id", "product_id", "batch_id") NULLS NOT DISTINCT;

-- BR-04: a supplier invoice is confirmed once per financial year, ignoring case and spaces.
CREATE UNIQUE INDEX "purchases_supplier_invoice_confirmed_key"
  ON "purchases" ("tenant_id", "supplier_id", "financial_year_id", lower(btrim("supplier_invoice_number")))
  WHERE "status" = 'CONFIRMED';

CREATE UNIQUE INDEX "opening_balances_customer_posted_key"
  ON "opening_balances" ("tenant_id", "customer_id") WHERE "status" = 'POSTED';
CREATE UNIQUE INDEX "opening_balances_supplier_posted_key"
  ON "opening_balances" ("tenant_id", "supplier_id") WHERE "status" = 'POSTED';

CREATE UNIQUE INDEX "stock_adjustments_opening_stock_key"
  ON "stock_adjustments" ("tenant_id", "product_id", "batch_id") NULLS NOT DISTINCT
  WHERE "adjustment_type" = 'OPENING_STOCK';

CREATE UNIQUE INDEX "customer_shipping_addresses_default_key"
  ON "customer_shipping_addresses" ("tenant_id", "customer_id") WHERE "is_default";

-- ============================================================================
-- 2. CHECK constraints
-- ============================================================================

-- GSTIN: two-digit state code and 13 letters or digits. The stricter pattern for
-- regular taxpayers is not used because special registrations differ from it.
ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "businesses_state_code_check" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "businesses_gstin_check" CHECK ("gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$');

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lower_check" CHECK ("email" = lower("email")),
  ADD CONSTRAINT "users_contact_check" CHECK (num_nonnulls("email", "phone") > 0);

ALTER TABLE "financial_years"
  ADD CONSTRAINT "financial_years_dates_check" CHECK ("end_date" > "start_date");
ALTER TABLE "document_sequences"
  ADD CONSTRAINT "document_sequences_next_number_check" CHECK ("next_number" > 0);

ALTER TABLE "suppliers"
  ADD CONSTRAINT "suppliers_state_code_check" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "suppliers_gstin_check" CHECK ("gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$');
ALTER TABLE "customers"
  ADD CONSTRAINT "customers_state_code_check" CHECK ("state_code" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "customers_gstin_check" CHECK ("gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$');
ALTER TABLE "customer_shipping_addresses"
  ADD CONSTRAINT "customer_shipping_addresses_state_code_check" CHECK ("state_code" ~ '^[0-9]{2}$');

ALTER TABLE "units"
  ADD CONSTRAINT "units_decimal_places_check" CHECK ("decimal_places" BETWEEN 0 AND 3);
ALTER TABLE "products"
  ADD CONSTRAINT "products_gst_rate_check" CHECK ("gst_rate" BETWEEN 0 AND 100),
  ADD CONSTRAINT "products_prices_check"
    CHECK ("purchase_price" >= 0 AND "selling_price" >= 0 AND "mrp" >= 0),
  ADD CONSTRAINT "products_minimum_stock_level_check" CHECK ("minimum_stock_level" >= 0);
ALTER TABLE "product_batches"
  ADD CONSTRAINT "product_batches_mrp_check" CHECK ("mrp" >= 0);

-- Backstop against overselling; the service also locks the row and checks first.
ALTER TABLE "inventory"
  ADD CONSTRAINT "inventory_quantity_check" CHECK ("quantity" >= 0);

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_quantity_check" CHECK (
    "quantity" <> 0 AND "previous_quantity" >= 0 AND "new_quantity" >= 0
    AND "new_quantity" = "previous_quantity" + "quantity"
  ),
  ADD CONSTRAINT "stock_movements_unit_cost_check" CHECK ("unit_cost" >= 0),
  ADD CONSTRAINT "stock_movements_direction_check" CHECK (
    CASE
      WHEN "movement_type" IN ('OPENING_STOCK', 'PURCHASE', 'SALES_RETURN') THEN "quantity" > 0
      WHEN "movement_type" IN ('SALE', 'PURCHASE_RETURN') THEN "quantity" < 0
      ELSE TRUE
    END
  ),
  ADD CONSTRAINT "stock_movements_source_check" CHECK (
    num_nonnulls("purchase_item_id", "sale_item_id", "purchase_return_item_id",
                 "sales_return_item_id", "stock_adjustment_id", "reverses_movement_id") = 1
    AND CASE "movement_type"
      WHEN 'PURCHASE' THEN "purchase_item_id" IS NOT NULL
      WHEN 'SALE' THEN "sale_item_id" IS NOT NULL
      WHEN 'PURCHASE_RETURN' THEN "purchase_return_item_id" IS NOT NULL
      WHEN 'SALES_RETURN' THEN "sales_return_item_id" IS NOT NULL
      WHEN 'REVERSAL' THEN "reverses_movement_id" IS NOT NULL
      ELSE "stock_adjustment_id" IS NOT NULL
    END
  );

ALTER TABLE "stock_adjustments"
  ADD CONSTRAINT "stock_adjustments_quantity_check"
    CHECK (CASE WHEN "adjustment_type" = 'OPENING_STOCK' THEN "quantity" > 0 ELSE "quantity" <> 0 END),
  ADD CONSTRAINT "stock_adjustments_unit_cost_check" CHECK ("unit_cost" >= 0),
  ADD CONSTRAINT "stock_adjustments_reason_check"
    CHECK ("adjustment_type" = 'OPENING_STOCK' OR "reason" IS NOT NULL);

-- Purchases, sales and their returns share the same amount rules.
DO $$
DECLARE
  t text;
  number_column text;
BEGIN
  FOR t, number_column IN VALUES
    ('purchases', 'purchase_number'), ('sales', 'invoice_number'),
    ('purchase_returns', 'return_number'), ('sales_returns', 'return_number')
  LOOP
    EXECUTE format($sql$
      ALTER TABLE %1$I
        ADD CONSTRAINT %2$I CHECK (
          "taxable_amount" >= 0 AND "cgst_amount" >= 0 AND "sgst_amount" >= 0
          AND "igst_amount" >= 0 AND "grand_total" >= 0
          AND "total_tax" = "cgst_amount" + "sgst_amount" + "igst_amount"
          AND "grand_total" = "taxable_amount" + "total_tax" + "round_off"
        ),
        ADD CONSTRAINT %3$I CHECK (
          CASE "supply_type"
            WHEN 'INTRA_STATE' THEN "igst_amount" = 0
            ELSE "cgst_amount" = 0 AND "sgst_amount" = 0
          END
        ),
        ADD CONSTRAINT %4$I CHECK (
          CASE "status"
            WHEN 'DRAFT' THEN
              num_nonnulls(%5$I, "confirmed_at", "confirmed_by_id",
                           "cancelled_at", "cancelled_by_id", "cancellation_reason") = 0
            WHEN 'CONFIRMED' THEN
              num_nonnulls(%5$I, "financial_year_id", "confirmed_at", "confirmed_by_id") = 4
              AND num_nonnulls("cancelled_at", "cancelled_by_id", "cancellation_reason") = 0
            ELSE
              num_nonnulls(%5$I, "financial_year_id", "confirmed_at", "confirmed_by_id",
                           "cancelled_at", "cancelled_by_id", "cancellation_reason") = 7
          END
        )
      $sql$, t, t || '_totals_check', t || '_supply_type_check', t || '_lifecycle_check', number_column);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['purchases', 'sales'] LOOP
    EXECUTE format($sql$
      ALTER TABLE %1$I
        ADD CONSTRAINT %2$I CHECK (
          "subtotal" >= 0 AND "invoice_discount_amount" >= 0
          AND "discount_amount" BETWEEN "invoice_discount_amount" AND "subtotal"
          AND "subtotal" - "discount_amount" =
            "taxable_amount" + CASE WHEN "prices_include_tax" THEN "total_tax" ELSE 0 END
        ),
        ADD CONSTRAINT %3$I CHECK (
          "paid_amount" >= 0 AND "credited_amount" >= 0 AND "outstanding_amount" >= 0
          AND CASE
            WHEN "status" <> 'CONFIRMED' THEN
              "paid_amount" = 0 AND "credited_amount" = 0 AND "outstanding_amount" = 0
              AND "payment_status" = 'UNPAID'
            ELSE
              "outstanding_amount" = "grand_total" - "paid_amount" - "credited_amount"
              AND "payment_status" = CASE
                WHEN "outstanding_amount" = 0 THEN 'PAID'
                WHEN "paid_amount" + "credited_amount" = 0 THEN 'UNPAID'
                ELSE 'PARTIALLY_PAID'
              END::"PaymentStatus"
          END
        )
      $sql$, t, t || '_discount_check', t || '_settlement_check');
  END LOOP;

  FOREACH t IN ARRAY ARRAY['purchase_returns', 'sales_returns'] LOOP
    EXECUTE format($sql$
      ALTER TABLE %1$I
        ADD CONSTRAINT %2$I CHECK (
          "applied_amount" >= 0 AND "allocated_amount" >= 0
          AND "applied_amount" + "allocated_amount" <=
            CASE WHEN "status" = 'CONFIRMED' THEN "grand_total" ELSE 0 END
        )
      $sql$, t, t || '_credit_check');
  END LOOP;

  FOREACH t IN ARRAY ARRAY['purchase_items', 'sale_items', 'purchase_return_items', 'sales_return_items'] LOOP
    EXECUTE format($sql$
      ALTER TABLE %1$I
        ADD CONSTRAINT %2$I CHECK (
          "quantity" > 0 AND "taxable_amount" >= 0 AND "cgst_amount" >= 0
          AND "sgst_amount" >= 0 AND "igst_amount" >= 0
          AND "line_total" = "taxable_amount" + "cgst_amount" + "sgst_amount" + "igst_amount"
        )
      $sql$, t, t || '_amounts_check');
  END LOOP;

  -- The gross amount may differ from quantity x price by rounding only. The rounding
  -- rule itself (OQ-07) is the service's. After discounts, the line equals its
  -- taxable amount (tax-exclusive prices) or its total (tax-inclusive prices).
  FOREACH t IN ARRAY ARRAY['purchase_items', 'sale_items'] LOOP
    EXECUTE format($sql$
      ALTER TABLE %1$I
        ADD CONSTRAINT %2$I CHECK (
          "unit_price" >= 0 AND "mrp" >= 0 AND "gst_rate" BETWEEN 0 AND 100
          AND "line_discount_amount" >= 0 AND "invoice_discount_share" >= 0
          AND abs("gross_amount" - "quantity" * "unit_price") < 0.01
          AND "gross_amount" - "line_discount_amount" - "invoice_discount_share"
            IN ("taxable_amount", "line_total")
        ),
        ADD CONSTRAINT %3$I CHECK ("returned_quantity" BETWEEN 0 AND "quantity")
      $sql$, t, t || '_pricing_check', t || '_returned_quantity_check');
  END LOOP;
END
$$;

ALTER TABLE "sale_items"
  ADD CONSTRAINT "sale_items_unit_cost_check" CHECK ("unit_cost" >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_check"
    CHECK ("amount" > 0 AND "allocated_amount" BETWEEN 0 AND "amount"),
  ADD CONSTRAINT "payments_party_check" CHECK (
    CASE
      WHEN "payment_type" IN ('CUSTOMER_RECEIPT', 'CUSTOMER_REFUND')
        THEN "customer_id" IS NOT NULL AND "supplier_id" IS NULL
      ELSE "supplier_id" IS NOT NULL AND "customer_id" IS NULL
    END
  ),
  ADD CONSTRAINT "payments_reversal_check" CHECK (
    num_nonnulls("reversed_at", "reversed_by_id", "reversal_reason") =
      CASE "status" WHEN 'REVERSED' THEN 3 ELSE 0 END
    AND ("status" = 'POSTED' OR "allocated_amount" = 0)
  );

ALTER TABLE "opening_balances"
  ADD CONSTRAINT "opening_balances_amount_check"
    CHECK ("amount" > 0 AND "allocated_amount" BETWEEN 0 AND "amount"),
  ADD CONSTRAINT "opening_balances_party_check"
    CHECK (num_nonnulls("customer_id", "supplier_id") = 1),
  ADD CONSTRAINT "opening_balances_reversal_check" CHECK (
    num_nonnulls("reversed_at", "reversed_by_id", "reversal_reason") =
      CASE "status" WHEN 'REVERSED' THEN 3 ELSE 0 END
    AND ("status" = 'POSTED' OR "allocated_amount" = 0)
  );

ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "payment_allocations_source_check" CHECK (
    num_nonnulls("source_payment_id", "source_sales_return_id",
                 "source_purchase_return_id", "source_opening_balance_id") = 1
  ),
  ADD CONSTRAINT "payment_allocations_target_check" CHECK (
    num_nonnulls("target_sale_id", "target_purchase_id",
                 "target_refund_id", "target_opening_balance_id") = 1
  ),
  ADD CONSTRAINT "payment_allocations_release_check"
    CHECK (num_nonnulls("released_at", "released_by_id", "release_reason") IN (0, 3));

-- Debit and credit follow the business's own books (module-requirements.md).
ALTER TABLE "customer_ledger_entries"
  ADD CONSTRAINT "customer_ledger_entries_amount_check"
    CHECK ("debit" >= 0 AND "credit" >= 0 AND ("debit" > 0) <> ("credit" > 0)),
  ADD CONSTRAINT "customer_ledger_entries_side_check" CHECK (
    CASE
      WHEN "entry_type" IN ('SALE', 'REFUND') THEN "debit" > 0
      WHEN "entry_type" IN ('RECEIPT', 'SALES_RETURN') THEN "credit" > 0
      ELSE TRUE
    END
  ),
  ADD CONSTRAINT "customer_ledger_entries_source_check" CHECK (
    num_nonnulls("opening_balance_id", "sale_id", "payment_id", "sales_return_id", "reverses_entry_id") = 1
    AND CASE "entry_type"
      WHEN 'OPENING_BALANCE' THEN "opening_balance_id" IS NOT NULL
      WHEN 'SALE' THEN "sale_id" IS NOT NULL
      WHEN 'SALES_RETURN' THEN "sales_return_id" IS NOT NULL
      WHEN 'REVERSAL' THEN "reverses_entry_id" IS NOT NULL
      ELSE "payment_id" IS NOT NULL
    END
  );

ALTER TABLE "supplier_ledger_entries"
  ADD CONSTRAINT "supplier_ledger_entries_amount_check"
    CHECK ("debit" >= 0 AND "credit" >= 0 AND ("debit" > 0) <> ("credit" > 0)),
  ADD CONSTRAINT "supplier_ledger_entries_side_check" CHECK (
    CASE
      WHEN "entry_type" IN ('PAYMENT', 'PURCHASE_RETURN') THEN "debit" > 0
      WHEN "entry_type" IN ('PURCHASE', 'REFUND') THEN "credit" > 0
      ELSE TRUE
    END
  ),
  ADD CONSTRAINT "supplier_ledger_entries_source_check" CHECK (
    num_nonnulls("opening_balance_id", "purchase_id", "payment_id", "purchase_return_id", "reverses_entry_id") = 1
    AND CASE "entry_type"
      WHEN 'OPENING_BALANCE' THEN "opening_balance_id" IS NOT NULL
      WHEN 'PURCHASE' THEN "purchase_id" IS NOT NULL
      WHEN 'PURCHASE_RETURN' THEN "purchase_return_id" IS NOT NULL
      WHEN 'REVERSAL' THEN "reverses_entry_id" IS NOT NULL
      ELSE "payment_id" IS NOT NULL
    END
  );

-- ============================================================================
-- 3. Documents: only drafts are editable or deletable
-- ============================================================================

-- Arguments: line table, its foreign key to this table, then the columns that may
-- still change while the document is confirmed.
CREATE FUNCTION guard_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_count bigint;
  totals_match boolean;
  allowed text[] := ARRAY['notes', 'updated_at', 'updated_by_id'];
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

  IF OLD.status = 'CONFIRMED' THEN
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

-- Arguments: parent table, foreign key column, then the columns that may still
-- change while the parent is confirmed.
CREATE FUNCTION guard_document_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  parent_status text;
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

  IF TG_OP = 'UPDATE' AND parent_status = 'CONFIRMED' AND cardinality(allowed) > 0
     AND line - allowed = to_jsonb(OLD) - allowed THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'lines of a % document cannot change (%)', lower(parent_status), TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END
$$;

CREATE TRIGGER "purchases_guard" BEFORE INSERT OR UPDATE OR DELETE ON "purchases"
  FOR EACH ROW EXECUTE FUNCTION guard_document('purchase_items', 'purchase_id',
    'paid_amount', 'credited_amount', 'outstanding_amount', 'payment_status');
CREATE TRIGGER "sales_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sales"
  FOR EACH ROW EXECUTE FUNCTION guard_document('sale_items', 'sale_id',
    'paid_amount', 'credited_amount', 'outstanding_amount', 'payment_status');
CREATE TRIGGER "purchase_returns_guard" BEFORE INSERT OR UPDATE OR DELETE ON "purchase_returns"
  FOR EACH ROW EXECUTE FUNCTION guard_document('purchase_return_items', 'purchase_return_id',
    'applied_amount', 'allocated_amount', 'supplier_credit_note_number');
CREATE TRIGGER "sales_returns_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sales_returns"
  FOR EACH ROW EXECUTE FUNCTION guard_document('sales_return_items', 'sales_return_id',
    'applied_amount', 'allocated_amount');

CREATE TRIGGER "purchase_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "purchase_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line('purchases', 'purchase_id', 'returned_quantity', 'updated_at');
CREATE TRIGGER "sale_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sale_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line('sales', 'sale_id', 'returned_quantity', 'updated_at');
CREATE TRIGGER "purchase_return_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "purchase_return_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line('purchase_returns', 'purchase_return_id');
CREATE TRIGGER "sales_return_items_guard" BEFORE INSERT OR UPDATE OR DELETE ON "sales_return_items"
  FOR EACH ROW EXECUTE FUNCTION guard_document_line('sales_returns', 'sales_return_id');

-- ============================================================================
-- 4. Stock history: a balance can only change together with a movement
-- ============================================================================

-- Runs at commit, so the service may write the movement and the balance in any order.
CREATE FUNCTION check_stock_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  balance numeric;
  latest numeric;
  preceding numeric;
BEGIN
  SELECT quantity INTO balance FROM inventory
    WHERE tenant_id = NEW.tenant_id AND product_id = NEW.product_id
      AND batch_id IS NOT DISTINCT FROM NEW.batch_id;
  SELECT new_quantity INTO latest FROM stock_movements
    WHERE tenant_id = NEW.tenant_id AND product_id = NEW.product_id
      AND batch_id IS NOT DISTINCT FROM NEW.batch_id
    ORDER BY posting_seq DESC LIMIT 1;

  IF balance IS DISTINCT FROM coalesce(latest, 0) THEN
    RAISE EXCEPTION 'stock balance % of product % does not match its latest movement (%)',
      balance, NEW.product_id, coalesce(latest, 0) USING ERRCODE = 'check_violation';
  END IF;

  IF TG_TABLE_NAME = 'stock_movements' THEN
    SELECT new_quantity INTO preceding FROM stock_movements
      WHERE tenant_id = NEW.tenant_id AND product_id = NEW.product_id
        AND batch_id IS NOT DISTINCT FROM NEW.batch_id AND posting_seq < NEW.posting_seq
      ORDER BY posting_seq DESC LIMIT 1;
    IF NEW.previous_quantity <> coalesce(preceding, 0) THEN
      RAISE EXCEPTION 'stock movement % does not continue from the preceding quantity %',
        NEW.id, coalesce(preceding, 0) USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "inventory_consistency" AFTER INSERT OR UPDATE ON "inventory"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_stock_consistency();
CREATE CONSTRAINT TRIGGER "stock_movements_consistency" AFTER INSERT ON "stock_movements"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_stock_consistency();

-- ============================================================================
-- 5. Payments and allocations
-- ============================================================================

-- Arguments: the columns that may change, or none to reject every change.
CREATE FUNCTION allow_changes_only_to() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- TG_ARGV is NULL without arguments, which would make the comparison pass.
  allowed text[] := coalesce(TG_ARGV[0:], '{}');
BEGIN
  IF to_jsonb(NEW) - allowed IS DISTINCT FROM to_jsonb(OLD) - allowed THEN
    RAISE EXCEPTION '% % is posted and cannot be edited', TG_TABLE_NAME, OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "payments_guard_posted" BEFORE UPDATE ON "payments"
  FOR EACH ROW WHEN (OLD."status" = 'POSTED')
  EXECUTE FUNCTION allow_changes_only_to('notes', 'allocated_amount', 'status', 'reversed_at',
    'reversed_by_id', 'reversal_reason', 'updated_at');
CREATE TRIGGER "payments_guard_reversed" BEFORE UPDATE ON "payments"
  FOR EACH ROW WHEN (OLD."status" = 'REVERSED')
  EXECUTE FUNCTION allow_changes_only_to('notes', 'updated_at');

CREATE TRIGGER "opening_balances_guard_posted" BEFORE UPDATE ON "opening_balances"
  FOR EACH ROW WHEN (OLD."status" = 'POSTED')
  EXECUTE FUNCTION allow_changes_only_to('notes', 'allocated_amount', 'status', 'reversed_at',
    'reversed_by_id', 'reversal_reason', 'updated_at');
CREATE TRIGGER "opening_balances_guard_reversed" BEFORE UPDATE ON "opening_balances"
  FOR EACH ROW WHEN (OLD."status" = 'REVERSED')
  EXECUTE FUNCTION allow_changes_only_to('notes', 'updated_at');

CREATE TRIGGER "payment_allocations_guard_active" BEFORE UPDATE ON "payment_allocations"
  FOR EACH ROW WHEN (OLD."released_at" IS NULL)
  EXECUTE FUNCTION allow_changes_only_to('released_at', 'released_by_id', 'release_reason');
CREATE TRIGGER "payment_allocations_guard_released" BEFORE UPDATE ON "payment_allocations"
  FOR EACH ROW WHEN (OLD."released_at" IS NOT NULL)
  EXECUTE FUNCTION allow_changes_only_to();

-- Source and target must be in effect, be of the right kind and belong to one party.
CREATE FUNCTION check_allocation_parties() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_party uuid;
  target_party uuid;
BEGIN
  SELECT party INTO source_party FROM (
    SELECT coalesce(customer_id, supplier_id) AS party FROM payments
      WHERE id = NEW.source_payment_id AND status = 'POSTED'
        AND payment_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT')
    UNION ALL
    SELECT customer_id FROM sales_returns WHERE id = NEW.source_sales_return_id AND status = 'CONFIRMED'
    UNION ALL
    SELECT supplier_id FROM purchase_returns WHERE id = NEW.source_purchase_return_id AND status = 'CONFIRMED'
    UNION ALL -- An advance: customer credit or supplier debit.
    SELECT coalesce(customer_id, supplier_id) FROM opening_balances
      WHERE id = NEW.source_opening_balance_id AND status = 'POSTED'
        AND side = CASE WHEN customer_id IS NOT NULL THEN 'CREDIT' ELSE 'DEBIT' END::"BalanceSide"
  ) AS sources;

  SELECT party INTO target_party FROM (
    SELECT customer_id AS party FROM sales WHERE id = NEW.target_sale_id AND status = 'CONFIRMED'
    UNION ALL
    SELECT supplier_id FROM purchases WHERE id = NEW.target_purchase_id AND status = 'CONFIRMED'
    UNION ALL
    SELECT coalesce(customer_id, supplier_id) FROM payments
      WHERE id = NEW.target_refund_id AND status = 'POSTED'
        AND payment_type IN ('CUSTOMER_REFUND', 'SUPPLIER_REFUND')
    UNION ALL -- An amount due: customer debit or supplier credit.
    SELECT coalesce(customer_id, supplier_id) FROM opening_balances
      WHERE id = NEW.target_opening_balance_id AND status = 'POSTED'
        AND side = CASE WHEN customer_id IS NOT NULL THEN 'DEBIT' ELSE 'CREDIT' END::"BalanceSide"
  ) AS targets;

  IF source_party IS NULL OR source_party IS DISTINCT FROM target_party THEN
    RAISE EXCEPTION 'allocation source and target must be in effect and belong to the same party'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "payment_allocations_parties" BEFORE INSERT ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION check_allocation_parties();

-- ============================================================================
-- 6. Application role, grants and Row-Level Security
-- ============================================================================

-- Group role without login or password. Each environment creates its own login
-- user and grants it this role. Roles are shared by all databases on a server.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'shop_erp_app') THEN
    CREATE ROLE shop_erp_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- Created meanwhile by a migration of another database on this server.
END
$$;

DO $$ BEGIN EXECUTE format('GRANT USAGE ON SCHEMA %I TO shop_erp_app', current_schema()); END $$;

-- Read-only definitions.
GRANT SELECT ON "permissions" TO shop_erp_app;

-- Append-only history: no UPDATE or DELETE.
GRANT SELECT, INSERT ON
  "stock_movements", "stock_adjustments", "customer_ledger_entries", "supplier_ledger_entries", "audit_logs"
  TO shop_erp_app;
GRANT USAGE ON SEQUENCE
  "stock_movements_posting_seq_seq", "customer_ledger_entries_posting_seq_seq",
  "supplier_ledger_entries_posting_seq_seq"
  TO shop_erp_app;

-- Never deleted: deactivated, reversed or released instead.
GRANT SELECT, INSERT, UPDATE ON
  "businesses", "users", "business_memberships", "financial_years", "document_sequences",
  "inventory", "payments", "payment_allocations", "opening_balances"
  TO shop_erp_app;

-- Deletable where a foreign key or trigger does not object: unreferenced master
-- data, drafts with their lines, role permissions and expired idempotency keys.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "roles", "role_permissions", "payment_methods", "idempotency_keys",
  "suppliers", "customers", "customer_shipping_addresses",
  "product_categories", "brands", "units", "products", "product_batches",
  "purchases", "purchase_items", "purchase_returns", "purchase_return_items",
  "sales", "sale_items", "sales_returns", "sales_return_items"
  TO shop_erp_app;

-- Every table with a tenant_id, except memberships, which are read to find the
-- tenant. A missing setting yields NULL, which matches nothing.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r'
      AND a.attname = 'tenant_id' AND NOT a.attisdropped AND c.relname <> 'business_memberships'
  LOOP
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
