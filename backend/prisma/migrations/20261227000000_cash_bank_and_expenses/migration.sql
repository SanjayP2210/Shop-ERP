-- Cash and bank accounts, transfers, account adjustments and expenses (Task 10). Every payment gets the account that its
-- money moved in.
--
-- It refuses, without changing anything, if a payment exists: nobody recorded which account it moved in (CB-26).
-- Tasks 9 and 10 are therefore deployed together. Then stop and decide on the accounts. Do not delete the payments.
--
-- 1. No payments       3. Uniqueness, CHECK constraints   5. Each document is in its account
-- 2. Tables            4. Unchangeable records            6. Grants and Row-Level Security

BEGIN;

-- ============================================================================
-- 1. No payments
-- ============================================================================

-- Nobody can add one between the check and the new column.
LOCK TABLE "payments" IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  business uuid;
  found bigint := 0;
BEGIN
  FOR business IN SELECT "id" FROM "businesses" LOOP
    -- Row-Level Security applies to the schema owner too. The filter also holds for a superuser.
    PERFORM set_config('app.tenant_id', business::text, true);
    found := found + (SELECT count(*) FROM "payments" WHERE "tenant_id" = business);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  IF found > 0 THEN
    RAISE EXCEPTION '% payment(s) exist without a cash or bank account. Nothing was changed (CB-26)', found;
  END IF;
END
$$;

-- ============================================================================
-- 2. Tables
-- ============================================================================

-- CreateEnum
CREATE TYPE "FinancialAccountKind" AS ENUM ('CASH', 'BANK');

-- CreateEnum
CREATE TYPE "AccountEntryType" AS ENUM ('OPENING_BALANCE', 'CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT', 'CUSTOMER_REFUND', 'SUPPLIER_REFUND', 'EXPENSE', 'TRANSFER', 'OWNER_CONTRIBUTION', 'OWNER_WITHDRAWAL', 'COUNT_DIFFERENCE', 'OTHER', 'REVERSAL');

-- CreateEnum
CREATE TYPE "AccountAdjustmentType" AS ENUM ('OPENING_BALANCE', 'OWNER_CONTRIBUTION', 'OWNER_WITHDRAWAL', 'COUNT_DIFFERENCE', 'OTHER');

-- CreateEnum
CREATE TYPE "MoneyDirection" AS ENUM ('IN', 'OUT');

-- AlterEnum

ALTER TYPE "DocumentType" ADD VALUE 'EXPENSE';
ALTER TYPE "DocumentType" ADD VALUE 'ACCOUNT_TRANSFER';
ALTER TYPE "DocumentType" ADD VALUE 'ACCOUNT_ADJUSTMENT';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "financial_account_id" UUID NOT NULL;

-- CreateTable
CREATE TABLE "financial_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "FinancialAccountKind" NOT NULL,
    "bank_name" VARCHAR(100),
    "account_number_last4" CHAR(4),
    "notes" TEXT,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "financial_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_method_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "financial_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "payment_method_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "posting_seq" BIGSERIAL NOT NULL,
    "financial_account_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "entry_type" "AccountEntryType" NOT NULL,
    "money_in" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "money_out" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "document_number" VARCHAR(50) NOT NULL,
    "reference_number" VARCHAR(100),
    "unique_reference" BOOLEAN NOT NULL DEFAULT false,
    "payment_id" UUID,
    "expense_id" UUID,
    "account_transfer_id" UUID,
    "account_adjustment_id" UUID,
    "reverses_entry_id" UUID,
    "money_moved" BOOLEAN,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "account_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_transfers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "transfer_number" VARCHAR(50) NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "transfer_date" DATE NOT NULL,
    "from_account_id" UUID NOT NULL,
    "to_account_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference_number" VARCHAR(100),
    "notes" TEXT,
    "status" "PostingStatus" NOT NULL DEFAULT 'POSTED',
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "account_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_adjustments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "adjustment_number" VARCHAR(50) NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "adjustment_date" DATE NOT NULL,
    "financial_account_id" UUID NOT NULL,
    "adjustment_type" "AccountAdjustmentType" NOT NULL,
    "direction" "MoneyDirection" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "status" "PostingStatus" NOT NULL DEFAULT 'POSTED',
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "account_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "expense_number" VARCHAR(50) NOT NULL,
    "financial_year_id" UUID NOT NULL,
    "expense_date" DATE NOT NULL,
    "bill_date" DATE,
    "category_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "payment_method_id" UUID NOT NULL,
    "financial_account_id" UUID NOT NULL,
    "payee_name" VARCHAR(200),
    "payee_gstin" VARCHAR(15),
    "bill_number" VARCHAR(50),
    "taxable_amount" DECIMAL(18,2),
    "cgst_amount" DECIMAL(18,2),
    "sgst_amount" DECIMAL(18,2),
    "igst_amount" DECIMAL(18,2),
    "round_off" DECIMAL(18,2),
    "reference_number" VARCHAR(100),
    "cheque_date" DATE,
    "description" VARCHAR(500),
    "notes" TEXT,
    "status" "PostingStatus" NOT NULL DEFAULT 'POSTED',
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "financial_accounts_tenant_id_id_key" ON "financial_accounts"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "payment_method_accounts_tenant_id_financial_account_id_idx" ON "payment_method_accounts"("tenant_id", "financial_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_method_accounts_tenant_id_payment_method_id_key" ON "payment_method_accounts"("tenant_id", "payment_method_id");

-- CreateIndex
CREATE INDEX "account_entries_tenant_id_financial_account_id_entry_date_p_idx" ON "account_entries"("tenant_id", "financial_account_id", "entry_date", "posting_seq");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_financial_account_id_id_key" ON "account_entries"("tenant_id", "financial_account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_payment_id_key" ON "account_entries"("tenant_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_expense_id_key" ON "account_entries"("tenant_id", "expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_account_transfer_id_financial_acc_key" ON "account_entries"("tenant_id", "account_transfer_id", "financial_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_account_adjustment_id_key" ON "account_entries"("tenant_id", "account_adjustment_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_entries_tenant_id_financial_account_id_reverses_ent_key" ON "account_entries"("tenant_id", "financial_account_id", "reverses_entry_id");

-- CreateIndex
CREATE INDEX "account_transfers_tenant_id_financial_year_id_idx" ON "account_transfers"("tenant_id", "financial_year_id");

-- CreateIndex
CREATE INDEX "account_transfers_tenant_id_transfer_date_idx" ON "account_transfers"("tenant_id", "transfer_date");

-- CreateIndex
CREATE INDEX "account_transfers_tenant_id_from_account_id_transfer_date_idx" ON "account_transfers"("tenant_id", "from_account_id", "transfer_date");

-- CreateIndex
CREATE INDEX "account_transfers_tenant_id_to_account_id_transfer_date_idx" ON "account_transfers"("tenant_id", "to_account_id", "transfer_date");

-- CreateIndex
CREATE UNIQUE INDEX "account_transfers_tenant_id_id_key" ON "account_transfers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "account_transfers_tenant_id_transfer_number_key" ON "account_transfers"("tenant_id", "transfer_number");

-- CreateIndex
CREATE INDEX "account_adjustments_tenant_id_financial_year_id_idx" ON "account_adjustments"("tenant_id", "financial_year_id");

-- CreateIndex
CREATE INDEX "account_adjustments_tenant_id_adjustment_date_idx" ON "account_adjustments"("tenant_id", "adjustment_date");

-- CreateIndex
CREATE INDEX "account_adjustments_tenant_id_financial_account_id_adjustme_idx" ON "account_adjustments"("tenant_id", "financial_account_id", "adjustment_date");

-- CreateIndex
CREATE UNIQUE INDEX "account_adjustments_tenant_id_id_key" ON "account_adjustments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "account_adjustments_tenant_id_adjustment_number_key" ON "account_adjustments"("tenant_id", "adjustment_number");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_tenant_id_id_key" ON "expense_categories"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_financial_year_id_idx" ON "expenses"("tenant_id", "financial_year_id");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_expense_date_idx" ON "expenses"("tenant_id", "expense_date");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_bill_date_idx" ON "expenses"("tenant_id", "bill_date");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_category_id_expense_date_idx" ON "expenses"("tenant_id", "category_id", "expense_date");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_payment_method_id_idx" ON "expenses"("tenant_id", "payment_method_id");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_financial_account_id_expense_date_idx" ON "expenses"("tenant_id", "financial_account_id", "expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_tenant_id_id_key" ON "expenses"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_tenant_id_expense_number_key" ON "expenses"("tenant_id", "expense_number");

-- CreateIndex
CREATE INDEX "payments_tenant_id_financial_account_id_payment_date_idx" ON "payments"("tenant_id", "financial_account_id", "payment_date");

-- AddForeignKey
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "financial_accounts" ADD CONSTRAINT "financial_accounts_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_tenant_id_payment_method_id_fkey" FOREIGN KEY ("tenant_id", "payment_method_id") REFERENCES "payment_methods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_tenant_id_financial_account_id_fkey" FOREIGN KEY ("tenant_id", "financial_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_financial_account_id_fkey" FOREIGN KEY ("tenant_id", "financial_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_expense_id_fkey" FOREIGN KEY ("tenant_id", "expense_id") REFERENCES "expenses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_account_transfer_id_fkey" FOREIGN KEY ("tenant_id", "account_transfer_id") REFERENCES "account_transfers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_account_adjustment_id_fkey" FOREIGN KEY ("tenant_id", "account_adjustment_id") REFERENCES "account_adjustments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_financial_account_id_reverses_en_fkey" FOREIGN KEY ("tenant_id", "financial_account_id", "reverses_entry_id") REFERENCES "account_entries"("tenant_id", "financial_account_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_entries" ADD CONSTRAINT "account_entries_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_financial_year_id_fkey" FOREIGN KEY ("tenant_id", "financial_year_id") REFERENCES "financial_years"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_from_account_id_fkey" FOREIGN KEY ("tenant_id", "from_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_to_account_id_fkey" FOREIGN KEY ("tenant_id", "to_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_reversed_by_id_fkey" FOREIGN KEY ("tenant_id", "reversed_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_tenant_id_financial_year_id_fkey" FOREIGN KEY ("tenant_id", "financial_year_id") REFERENCES "financial_years"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_tenant_id_financial_account_id_fkey" FOREIGN KEY ("tenant_id", "financial_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_tenant_id_reversed_by_id_fkey" FOREIGN KEY ("tenant_id", "reversed_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_adjustments" ADD CONSTRAINT "account_adjustments_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_updated_by_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_financial_year_id_fkey" FOREIGN KEY ("tenant_id", "financial_year_id") REFERENCES "financial_years"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "expense_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_payment_method_id_fkey" FOREIGN KEY ("tenant_id", "payment_method_id") REFERENCES "payment_methods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_financial_account_id_fkey" FOREIGN KEY ("tenant_id", "financial_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_reversed_by_id_fkey" FOREIGN KEY ("tenant_id", "reversed_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "business_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_financial_account_id_fkey" FOREIGN KEY ("tenant_id", "financial_account_id") REFERENCES "financial_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================
-- 3. Uniqueness and CHECK constraints
-- ============================================================================

-- Prisma cannot express these indexes, so they are not in its schema.
CREATE UNIQUE INDEX "financial_accounts_tenant_id_name_key"
  ON "financial_accounts" ("tenant_id", lower(btrim("name")));
CREATE UNIQUE INDEX "expense_categories_tenant_id_name_key"
  ON "expense_categories" ("tenant_id", lower(btrim("name")));
CREATE UNIQUE INDEX "account_adjustments_opening_balance_posted_key"
  ON "account_adjustments" ("tenant_id", "financial_account_id")
  WHERE "adjustment_type" = 'OPENING_BALANCE' AND "status" = 'POSTED';
CREATE INDEX "account_entries_unique_reference_idx"
  ON "account_entries" ("tenant_id", lower("reference_number")) WHERE "unique_reference";

ALTER TABLE "financial_accounts"
  ADD CONSTRAINT "financial_accounts_number_check" CHECK ("account_number_last4" ~ '^[0-9]{4}$'),
  ADD CONSTRAINT "financial_accounts_bank_check"
    CHECK ("kind" = 'BANK' OR num_nonnulls("bank_name", "account_number_last4") = 0);

ALTER TABLE "account_entries"
  -- An account may open with nothing in it, which still says from when its entries count.
  ADD CONSTRAINT "account_entries_amount_check" CHECK (
    "money_in" >= 0 AND "money_out" >= 0
    AND (("money_in" > 0) <> ("money_out" > 0)
      OR ("entry_type" IN ('OPENING_BALANCE', 'REVERSAL') AND "money_in" + "money_out" = 0))
  ),
  ADD CONSTRAINT "account_entries_side_check" CHECK (
    CASE
      WHEN "entry_type" IN ('CUSTOMER_RECEIPT', 'SUPPLIER_REFUND', 'OWNER_CONTRIBUTION') THEN "money_in" > 0
      WHEN "entry_type" IN ('SUPPLIER_PAYMENT', 'CUSTOMER_REFUND', 'EXPENSE', 'OWNER_WITHDRAWAL') THEN "money_out" > 0
      ELSE TRUE
    END
  ),
  ADD CONSTRAINT "account_entries_source_check" CHECK (
    num_nonnulls("payment_id", "expense_id", "account_transfer_id", "account_adjustment_id", "reverses_entry_id") = 1
    AND CASE
      WHEN "entry_type" IN ('CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT', 'CUSTOMER_REFUND', 'SUPPLIER_REFUND')
        THEN "payment_id" IS NOT NULL
      WHEN "entry_type" = 'EXPENSE' THEN "expense_id" IS NOT NULL
      WHEN "entry_type" = 'TRANSFER' THEN "account_transfer_id" IS NOT NULL
      WHEN "entry_type" = 'REVERSAL' THEN "reverses_entry_id" IS NOT NULL
      ELSE "account_adjustment_id" IS NOT NULL
    END
  ),
  ADD CONSTRAINT "account_entries_reference_check" CHECK (NOT "unique_reference" OR "reference_number" IS NOT NULL),
  ADD CONSTRAINT "account_entries_money_moved_check" CHECK ("money_moved" IS NULL OR "entry_type" = 'REVERSAL');

ALTER TABLE "account_transfers"
  ADD CONSTRAINT "account_transfers_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "account_transfers_accounts_check" CHECK ("from_account_id" <> "to_account_id");

ALTER TABLE "account_adjustments"
  ADD CONSTRAINT "account_adjustments_amount_check" CHECK (
    CASE WHEN "adjustment_type" = 'OPENING_BALANCE' THEN "amount" >= 0 ELSE "amount" > 0 END
  ),
  ADD CONSTRAINT "account_adjustments_direction_check" CHECK (
    CASE "adjustment_type"
      WHEN 'OPENING_BALANCE' THEN "direction" = 'IN' OR "amount" > 0
      WHEN 'OWNER_CONTRIBUTION' THEN "direction" = 'IN'
      WHEN 'OWNER_WITHDRAWAL' THEN "direction" = 'OUT'
      ELSE TRUE
    END
  ),
  ADD CONSTRAINT "account_adjustments_notes_check"
    CHECK ("adjustment_type" = 'OPENING_BALANCE' OR "notes" IS NOT NULL);

-- The details of GST are complete or absent, of one kind, and add up exactly to the amount (CB-11). They are counted
-- first, because a check that meets NULL passes.
ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "expenses_gstin_check" CHECK ("payee_gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$'),
  ADD CONSTRAINT "expenses_bill_check" CHECK ("bill_number" IS NULL OR "bill_date" IS NOT NULL),
  ADD CONSTRAINT "expenses_gst_check" CHECK (
    CASE num_nonnulls("taxable_amount", "cgst_amount", "sgst_amount", "igst_amount", "round_off")
      WHEN 0 THEN TRUE
      WHEN 5 THEN
        num_nonnulls("payee_gstin", "bill_number", "bill_date") = 3
        AND "taxable_amount" > 0 AND "round_off" BETWEEN -1 AND 1
        AND (("igst_amount" > 0 AND "cgst_amount" = 0 AND "sgst_amount" = 0)
          OR ("igst_amount" = 0 AND "cgst_amount" > 0 AND "sgst_amount" = "cgst_amount"))
        AND "amount" = "taxable_amount" + "cgst_amount" + "sgst_amount" + "igst_amount" + "round_off"
      ELSE FALSE
    END
  );

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_transfers', 'account_adjustments', 'expenses'] LOOP
    EXECUTE format($sql$
      ALTER TABLE %I ADD CONSTRAINT %I CHECK (
        num_nonnulls("reversed_at", "reversed_by_id", "reversal_reason") =
          CASE "status" WHEN 'REVERSED' THEN 3 ELSE 0 END
      )
      $sql$, t, t || '_reversal_check');
  END LOOP;
END
$$;

-- Cash is in a drawer. UPI, bank transfers and cheques go through a bank. Anything else may use either (CB-03).
CREATE FUNCTION check_account_fits_method() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  method text;
  account text;
BEGIN
  SELECT kind::text INTO method FROM payment_methods WHERE tenant_id = NEW.tenant_id AND id = NEW.payment_method_id;
  SELECT kind::text INTO account FROM financial_accounts
    WHERE tenant_id = NEW.tenant_id AND id = NEW.financial_account_id;
  -- Without one of them, the foreign key fails.
  IF method <> 'OTHER' AND (method = 'CASH') <> (account = 'CASH') THEN
    RAISE EXCEPTION 'a % method cannot use a % account', method, account USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "payment_method_accounts_fit" BEFORE INSERT OR UPDATE ON "payment_method_accounts"
  FOR EACH ROW EXECUTE FUNCTION check_account_fits_method();
CREATE TRIGGER "payments_account_fits" BEFORE INSERT ON "payments"
  FOR EACH ROW EXECUTE FUNCTION check_account_fits_method();
CREATE TRIGGER "expenses_account_fits" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION check_account_fits_method();

-- ============================================================================
-- 4. Unchangeable records
-- ============================================================================

-- payments_guard_posted already refuses to change the account of a payment.
CREATE TRIGGER "financial_accounts_guard" BEFORE UPDATE ON "financial_accounts"
  FOR EACH ROW EXECUTE FUNCTION allow_changes_only_to('name', 'bank_name', 'account_number_last4', 'notes', 'status',
    'updated_at', 'updated_by_id');

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_transfers', 'account_adjustments', 'expenses'] LOOP
    EXECUTE format($sql$
      CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW WHEN (OLD."status" = 'POSTED')
        EXECUTE FUNCTION allow_changes_only_to('status', 'reversed_at', 'reversed_by_id', 'reversal_reason', 'updated_at')
      $sql$, t || '_guard_posted', t);
    EXECUTE format($sql$
      CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW WHEN (OLD."status" = 'REVERSED')
        EXECUTE FUNCTION allow_changes_only_to()
      $sql$, t || '_guard_reversed', t);
  END LOOP;
END
$$;

-- ============================================================================
-- 5. Each document is in its account, and so is its reversal
-- ============================================================================

-- For one document and one of its accounts: the entry says the same as the document. A reversed document has the
-- opposite entry too, dated on the day of the reversal. Only two are dated like the original, and so never change what
-- counts: that of an opening balance, and that of a document from before the opening balance whose money did not move
-- (CB-24). The user was asked about the money exactly if the document is from before the opening balance.
CREATE FUNCTION assert_in_account(
  source_column text, source_id uuid, business uuid, account uuid, kind text, day date,
  amount_in numeric, amount_out numeric, reversed_at timestamptz
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  matches boolean;
  reversed_on date := (SELECT (reversed_at AT TIME ZONE timezone)::date FROM businesses WHERE id = business);
  asked boolean := kind <> 'OPENING_BALANCE' AND EXISTS (
    SELECT FROM account_adjustments o WHERE o.tenant_id = business AND o.financial_account_id = account
      AND o.adjustment_type = 'OPENING_BALANCE' AND o.status = 'POSTED' AND o.adjustment_date > day
  );
BEGIN
  EXECUTE format(
    'SELECT EXISTS (
       SELECT FROM account_entries e LEFT JOIN account_entries r
         ON r.tenant_id = e.tenant_id AND r.financial_account_id = e.financial_account_id AND r.reverses_entry_id = e.id
       WHERE e.tenant_id = $1 AND e.%I = $2 AND e.financial_account_id = $3 AND e.entry_type::text = $4
         AND (e.entry_date, e.money_in, e.money_out) = ($5, $6, $7)
         AND CASE WHEN $8 IS NULL THEN r.id IS NULL
           ELSE (r.money_in, r.money_out) = ($7, $6) AND (r.money_moved IS NOT NULL) = $9
             AND r.entry_date = CASE WHEN $4 = ''OPENING_BALANCE'' OR r.money_moved IS FALSE THEN $5 ELSE $8 END
         END)', source_column)
    INTO matches USING business, source_id, account, kind, day, amount_in, amount_out, reversed_on, asked;
  IF NOT matches THEN
    RAISE EXCEPTION '% % does not match its account entries', source_column, source_id
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- Runs at commit, so the service may write the document and its entries in any order. It fires for the entries too, so
-- none can be added that its document does not explain.
CREATE FUNCTION check_posted_to_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry account_entries;
  payment uuid;
  expense uuid;
  transfer uuid;
  adjustment uuid;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'payments' THEN payment := NEW.id;
    WHEN 'expenses' THEN expense := NEW.id;
    WHEN 'account_transfers' THEN transfer := NEW.id;
    WHEN 'account_adjustments' THEN adjustment := NEW.id;
    ELSE
      entry := NEW;
      IF entry.reverses_entry_id IS NOT NULL THEN
        SELECT * INTO entry FROM account_entries WHERE tenant_id = entry.tenant_id AND id = entry.reverses_entry_id;
      END IF;
      IF entry.reverses_entry_id IS NOT NULL THEN
        RAISE EXCEPTION 'a reversal cannot be reversed' USING ERRCODE = 'check_violation';
      END IF;
      payment := entry.payment_id;
      expense := entry.expense_id;
      transfer := entry.account_transfer_id;
      adjustment := entry.account_adjustment_id;
  END CASE;

  PERFORM assert_in_account('payment_id', p.id, p.tenant_id, p.financial_account_id, p.payment_type::text,
      p.payment_date, CASE WHEN is_in THEN p.amount ELSE 0 END, CASE WHEN is_in THEN 0 ELSE p.amount END, p.reversed_at)
    FROM payments p, LATERAL (SELECT p.payment_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_REFUND') AS is_in) x
    WHERE p.id = payment;
  PERFORM assert_in_account('expense_id', x.id, x.tenant_id, x.financial_account_id, 'EXPENSE', x.expense_date,
      0, x.amount, x.reversed_at)
    FROM expenses x WHERE x.id = expense;
  PERFORM assert_in_account('account_transfer_id', t.id, t.tenant_id, t.from_account_id, 'TRANSFER', t.transfer_date,
      0, t.amount, t.reversed_at),
    assert_in_account('account_transfer_id', t.id, t.tenant_id, t.to_account_id, 'TRANSFER', t.transfer_date,
      t.amount, 0, t.reversed_at)
    FROM account_transfers t WHERE t.id = transfer;
  IF transfer IS NOT NULL AND (SELECT count(*) FROM account_entries WHERE account_transfer_id = transfer) <> 2 THEN
    RAISE EXCEPTION 'account transfer % must have two entries', transfer USING ERRCODE = 'check_violation';
  END IF;
  PERFORM assert_in_account('account_adjustment_id', a.id, a.tenant_id, a.financial_account_id,
      a.adjustment_type::text, a.adjustment_date, CASE a.direction WHEN 'IN' THEN a.amount ELSE 0 END,
      CASE a.direction WHEN 'IN' THEN 0 ELSE a.amount END, a.reversed_at)
    FROM account_adjustments a WHERE a.id = adjustment;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "payments_account" AFTER INSERT OR UPDATE OF "status" ON "payments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_account();
CREATE CONSTRAINT TRIGGER "expenses_account" AFTER INSERT OR UPDATE OF "status" ON "expenses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_account();
CREATE CONSTRAINT TRIGGER "account_transfers_account" AFTER INSERT OR UPDATE OF "status" ON "account_transfers"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_account();
CREATE CONSTRAINT TRIGGER "account_adjustments_account" AFTER INSERT OR UPDATE OF "status" ON "account_adjustments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_account();
CREATE CONSTRAINT TRIGGER "account_entries_document" AFTER INSERT ON "account_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_posted_to_account();

-- ============================================================================
-- 6. Grants and Row-Level Security
-- ============================================================================

-- Append-only history: no UPDATE or DELETE.
GRANT SELECT, INSERT ON "account_entries" TO shop_erp_app;
GRANT USAGE ON SEQUENCE "account_entries_posting_seq_seq" TO shop_erp_app;
-- Never deleted: deactivated, replaced or reversed instead.
GRANT SELECT, INSERT, UPDATE ON
  "financial_accounts", "payment_method_accounts", "account_transfers", "account_adjustments",
  "expense_categories", "expenses"
  TO shop_erp_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['financial_accounts', 'payment_method_accounts', 'account_entries', 'account_transfers',
    'account_adjustments', 'expense_categories', 'expenses']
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

COMMIT;
