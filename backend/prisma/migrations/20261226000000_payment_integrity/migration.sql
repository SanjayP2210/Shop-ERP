-- Payments, allocations and opening balances get their first service (Task 9). Their tables exist since the
-- first migration. This adds what the database checks about them, and changes no table or value.
--
-- It fails without changing anything if existing rows break a rule. No released version writes payments,
-- allocations or opening balances, so only data that was entered by hand can.

BEGIN;

-- ============================================================================
-- 1. Payment methods: one name, whatever its case and surrounding spaces
-- ============================================================================

-- Prisma cannot express an index on an expression, so it is not in its schema (as in case_insensitive_uniqueness).
DROP INDEX "payment_methods_tenant_id_name_key";
CREATE UNIQUE INDEX "payment_methods_tenant_id_name_key"
  ON "payment_methods" ("tenant_id", lower(btrim("name")));

-- ============================================================================
-- 2. Settled amounts equal the allocations behind them
-- ============================================================================

-- Raises an error if a stored total of one of these records differs from its rows. Each argument may be NULL.
CREATE FUNCTION assert_settled(
  payment uuid, sale uuid, purchase uuid, sales_return uuid, purchase_return uuid, opening uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  wrong text;
BEGIN
  SELECT 'payment ' || p.id INTO wrong FROM payments p
    WHERE p.id = payment AND (
      p.allocated_amount <> (
        SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
        WHERE a.released_at IS NULL AND payment IN (a.source_payment_id, a.target_refund_id)
      )
      -- A refund pays out credits that it names, and nothing else.
      OR (p.status = 'POSTED' AND p.payment_type IN ('CUSTOMER_REFUND', 'SUPPLIER_REFUND')
          AND p.allocated_amount <> p.amount)
    );
  IF wrong IS NULL THEN
    SELECT 'sale ' || s.id INTO wrong FROM sales s
      WHERE s.id = sale AND (s.paid_amount, s.credited_amount) <> (
        SELECT coalesce(sum(a.amount) FILTER (WHERE a.source_sales_return_id IS NULL), 0),
          coalesce(sum(a.amount) FILTER (WHERE a.source_sales_return_id IS NOT NULL), 0) + (
            SELECT coalesce(sum(r.applied_amount), 0) FROM sales_returns r
            WHERE r.sale_id = s.id AND r.status = 'CONFIRMED'
          )
        FROM payment_allocations a WHERE a.target_sale_id = s.id AND a.released_at IS NULL
      );
  END IF;
  IF wrong IS NULL THEN
    SELECT 'purchase ' || s.id INTO wrong FROM purchases s
      WHERE s.id = purchase AND (s.paid_amount, s.credited_amount) <> (
        SELECT coalesce(sum(a.amount) FILTER (WHERE a.source_purchase_return_id IS NULL), 0),
          coalesce(sum(a.amount) FILTER (WHERE a.source_purchase_return_id IS NOT NULL), 0) + (
            SELECT coalesce(sum(r.applied_amount), 0) FROM purchase_returns r
            WHERE r.purchase_id = s.id AND r.status = 'CONFIRMED'
          )
        FROM payment_allocations a WHERE a.target_purchase_id = s.id AND a.released_at IS NULL
      );
  END IF;
  IF wrong IS NULL THEN
    SELECT 'sales return ' || r.id INTO wrong FROM sales_returns r
      WHERE r.id = sales_return AND r.allocated_amount <> (
        SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
        WHERE a.source_sales_return_id = r.id AND a.released_at IS NULL
      );
  END IF;
  IF wrong IS NULL THEN
    SELECT 'purchase return ' || r.id INTO wrong FROM purchase_returns r
      WHERE r.id = purchase_return AND r.allocated_amount <> (
        SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
        WHERE a.source_purchase_return_id = r.id AND a.released_at IS NULL
      );
  END IF;
  IF wrong IS NULL THEN
    SELECT 'opening balance ' || o.id INTO wrong FROM opening_balances o
      WHERE o.id = opening AND o.allocated_amount <> (
        SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
        WHERE a.released_at IS NULL AND opening IN (a.source_opening_balance_id, a.target_opening_balance_id)
      );
  END IF;
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'the settled amount of % does not match its allocations', wrong
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- Runs at commit, so the service may write the allocations and the totals in any order.
CREATE FUNCTION check_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'payment_allocations' THEN
      PERFORM assert_settled(NEW.source_payment_id, NEW.target_sale_id, NEW.target_purchase_id,
        NEW.source_sales_return_id, NEW.source_purchase_return_id, NEW.source_opening_balance_id);
      PERFORM assert_settled(NEW.target_refund_id, NULL, NULL, NULL, NULL, NEW.target_opening_balance_id);
    WHEN 'payments' THEN PERFORM assert_settled(NEW.id, NULL, NULL, NULL, NULL, NULL);
    WHEN 'sales' THEN PERFORM assert_settled(NULL, NEW.id, NULL, NULL, NULL, NULL);
    WHEN 'purchases' THEN PERFORM assert_settled(NULL, NULL, NEW.id, NULL, NULL, NULL);
    WHEN 'sales_returns' THEN PERFORM assert_settled(NULL, NEW.sale_id, NULL, NEW.id, NULL, NULL);
    WHEN 'purchase_returns' THEN PERFORM assert_settled(NULL, NULL, NEW.purchase_id, NULL, NEW.id, NULL);
    ELSE PERFORM assert_settled(NULL, NULL, NULL, NULL, NULL, NEW.id);
  END CASE;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "payment_allocations_settlement" AFTER INSERT OR UPDATE ON "payment_allocations"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "payments_settlement" AFTER INSERT OR UPDATE ON "payments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "opening_balances_settlement" AFTER INSERT OR UPDATE ON "opening_balances"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "sales_settlement" AFTER UPDATE OF "paid_amount", "credited_amount" ON "sales"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "purchases_settlement" AFTER UPDATE OF "paid_amount", "credited_amount" ON "purchases"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "sales_returns_settlement"
  AFTER UPDATE OF "applied_amount", "allocated_amount" ON "sales_returns"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();
CREATE CONSTRAINT TRIGGER "purchase_returns_settlement"
  AFTER UPDATE OF "applied_amount", "allocated_amount" ON "purchase_returns"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_settlement();

-- ============================================================================
-- 3. Payments and opening balances are in the ledger, and so are their reversals
-- ============================================================================

-- For one payment or opening balance: its entry has its amount, and a reversed one has the opposite entry.
CREATE FUNCTION assert_in_ledger(
  source_column text, source_id uuid, customer uuid, total numeric, is_debit boolean, is_reversed boolean
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  matches boolean;
BEGIN
  EXECUTE format(
    'SELECT EXISTS (
       SELECT FROM %1$I e LEFT JOIN %1$I r ON r.reverses_entry_id = e.id
       WHERE e.%2$I = $1 AND (e.debit, e.credit) = ($2, $3)
         AND CASE WHEN $4 THEN (r.debit, r.credit) = ($3, $2) ELSE r.id IS NULL END)',
    CASE WHEN customer IS NULL THEN 'supplier_ledger_entries' ELSE 'customer_ledger_entries' END, source_column)
    INTO matches
    USING source_id, CASE WHEN is_debit THEN total ELSE 0 END, CASE WHEN is_debit THEN 0 ELSE total END, is_reversed;
  IF NOT matches THEN
    RAISE EXCEPTION '% % does not match its ledger entries', source_column, source_id
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

CREATE FUNCTION check_posted_to_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'payments' THEN
    PERFORM assert_in_ledger('payment_id', NEW.id, NEW.customer_id, NEW.amount,
      NEW.payment_type IN ('SUPPLIER_PAYMENT', 'CUSTOMER_REFUND'), NEW.status = 'REVERSED');
  ELSE
    PERFORM assert_in_ledger('opening_balance_id', NEW.id, NEW.customer_id, NEW.amount,
      NEW.side = 'DEBIT', NEW.status = 'REVERSED');
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "payments_ledger" AFTER INSERT OR UPDATE OF "status" ON "payments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_ledger();
CREATE CONSTRAINT TRIGGER "opening_balances_ledger" AFTER INSERT OR UPDATE OF "status" ON "opening_balances"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_ledger();

-- ============================================================================
-- 4. The rows that exist already
-- ============================================================================

DO $$
DECLARE
  business uuid;
BEGIN
  FOR business IN SELECT "id" FROM "businesses" LOOP
    -- Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
    PERFORM set_config('app.tenant_id', business::text, true);
    PERFORM assert_settled("id", NULL, NULL, NULL, NULL, NULL) FROM "payments" WHERE "tenant_id" = business;
    PERFORM assert_settled(NULL, "id", NULL, NULL, NULL, NULL) FROM "sales" WHERE "tenant_id" = business;
    PERFORM assert_settled(NULL, NULL, "id", NULL, NULL, NULL) FROM "purchases" WHERE "tenant_id" = business;
    PERFORM assert_settled(NULL, NULL, NULL, "id", NULL, NULL) FROM "sales_returns" WHERE "tenant_id" = business;
    PERFORM assert_settled(NULL, NULL, NULL, NULL, "id", NULL) FROM "purchase_returns" WHERE "tenant_id" = business;
    PERFORM assert_settled(NULL, NULL, NULL, NULL, NULL, "id") FROM "opening_balances" WHERE "tenant_id" = business;
    PERFORM assert_in_ledger('payment_id', "id", "customer_id", "amount",
      "payment_type" IN ('SUPPLIER_PAYMENT', 'CUSTOMER_REFUND'), "status" = 'REVERSED')
      FROM "payments" WHERE "tenant_id" = business;
    PERFORM assert_in_ledger('opening_balance_id', "id", "customer_id", "amount",
      "side" = 'DEBIT', "status" = 'REVERSED')
      FROM "opening_balances" WHERE "tenant_id" = business;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END
$$;

COMMIT;
