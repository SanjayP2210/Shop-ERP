-- For the ledgers of all customers or suppliers together, which are read by date.
CREATE INDEX "customer_ledger_entries_tenant_id_entry_date_posting_seq_idx" ON "customer_ledger_entries"("tenant_id", "entry_date", "posting_seq");
CREATE INDEX "supplier_ledger_entries_tenant_id_entry_date_posting_seq_idx" ON "supplier_ledger_entries"("tenant_id", "entry_date", "posting_seq");
