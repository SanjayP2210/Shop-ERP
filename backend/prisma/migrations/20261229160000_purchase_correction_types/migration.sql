-- Kinds of stock movements and ledger entries for corrected purchase bills. Apart from the migration that uses them,
-- because PostgreSQL does not allow a new value to be used in the transaction that adds it.
ALTER TYPE "StockMovementType" ADD VALUE 'PURCHASE_CORRECTION';
ALTER TYPE "SupplierLedgerEntryType" ADD VALUE 'PURCHASE_CORRECTION';
