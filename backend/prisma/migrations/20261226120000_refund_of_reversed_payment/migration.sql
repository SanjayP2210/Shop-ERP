-- A payment can be reversed although part of it was refunded, for example after a bounced cheque. The refund stays, and
-- what the payment covered of it is owed by the customer or supplier (AD-67).
--
-- This replaces one function of payment_integrity, and changes no table, trigger or value. It allows more than before,
-- so no existing row can break it.

BEGIN;

CREATE OR REPLACE FUNCTION assert_settled(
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
      -- A refund pays out credits that it names, and nothing else. It lacks no more of them than payments covered
      -- that were reversed since. That part is owed again.
      OR (p.status = 'POSTED' AND p.payment_type IN ('CUSTOMER_REFUND', 'SUPPLIER_REFUND')
          AND p.amount - p.allocated_amount > (
            SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
            JOIN payments source ON source.id = a.source_payment_id
            WHERE a.target_refund_id = p.id AND a.released_at IS NOT NULL AND source.status = 'REVERSED'
          ))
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

COMMIT;
