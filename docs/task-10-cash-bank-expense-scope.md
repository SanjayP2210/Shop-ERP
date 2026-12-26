# Task 10: Cash, Bank and Expense Management (scope)

**Status: APPROVED, implemented and MERGED. NOT DEPLOYED.**

| | |
| --- | --- |
| Decisions | All made by 2026-12-26. The approved ones, including the technical decisions AD-77 and AD-78, are implemented, and recorded as AD-68 to AD-78 in [Architecture decisions](ARCHITECTURE_DECISIONS.md). TDS, reconciliation and attachments are deferred |
| Implementation | Complete. Backend only |
| Pull request | **MERGED** on 2026-12-26: [PR #21](https://github.com/SanjayP2210/Shop-ERP/pull/21), merge commit `5e2d294` |
| Deployment | **NOT DEPLOYED.** Tasks 9 and 10 must be [deployed together](#cb-26-deploying-tasks-9-and-10) |
| Still open | The [questions for the accountant](#for-the-accountant) |

This document records what was decided and why. It was written before the implementation, so [section 5](#5-proposed-features) and sections 7 to 17 describe the plan. What was built is in the [module guide](modules/cash-bank-expense-management.md), and [section 19](#19-differences-from-the-proposal) lists where it differs.

| Label | Meaning |
| --- | --- |
| **APPROVED** | Already decided, with its source |
| **RECOMMENDED** | Design advice of the proposal, followed except for [these differences](#19-differences-from-the-proposal) |
| **OPEN – BUSINESS DECISION REQUIRED** | Needs an answer from the business owner or project maintainer |
| **OPEN – ACCOUNTANT REVIEW REQUIRED** | Nothing is assumed until an accountant answers |
| **DEFERRED** | Not in Task 10 |

## 1. Business objective

Show how much money the business has, where it is, and why it changed: in the cash drawer and in each bank account. Record what the business spends besides goods. Net profit needs expenses ([OQ-01](requirements/open-questions.md#oq-01-expenses-cash-and-bank-accounts)); knowing where money is needs accounts.

### Payments happen outside Shop ERP

**Confirmed business requirement**, business owner, 2026-12-26. Shop ERP records and manages financial transactions. It is not a payment processing platform.

- Every payment happens outside Shop ERP: customers pay by cash, UPI, bank transfer or cheque, and the business pays its suppliers, rent, electricity and other expenses.
- After the transaction has happened, a user records it by hand: a customer receipt, a supplier payment, a refund or an expense.
- The **payment method** describes how the money was received or paid outside the system. UPI and bank transfer stay available as methods.
- The **financial account** describes where the money was received or paid: which cash or bank account.
- Account balances, statements and the transaction history come from these recorded transactions, with their audit history. Shop ERP never asks a bank or a payment provider.

**Explicitly excluded.** None of these may be built in Task 10:

- Payment gateways: Razorpay, PhonePe, Paytm or any other.
- Payment links, online checkout and automatic payment collection.
- Webhooks that confirm payments.
- Automatic synchronization of bank or UPI transactions.
- Automatic bank reconciliation.

## 2. Existing functionality

| Exists | Use in Task 10 |
| --- | --- |
| `payments`: receipts, supplier payments and refunds, posted at once, reversed as a whole and dated today | Stays the only record of these. It gains the account that the money moved in |
| `payment_methods` with a kind (`CASH`, `UPI`, `BANK_TRANSFER`, `CHEQUE`, `OTHER`) | Reused, also for expenses. A method says **how** money moves, an account says **where** it is |
| Customer and supplier ledgers: append-only, one source per entry, checked at commit | The pattern for account entries |
| `opening_balances` | **Not reusable.** Each needs exactly one customer or supplier, and must be in a party ledger |
| Idempotency keys, document numbers, dates and financial years, audit, `TenantDatabase` | Reused as they are |

The `stock_adjustments` table already treats opening stock as a type of adjustment. Account adjustments below do the same.

## 3. Missing functionality

There are no accounts, balances, transfers, owner withdrawals, expenses or expense categories. A payment records its method only, so nobody can tell which bank account a UPI receipt went to.

## 4. Approved scope

These decisions bind Task 10.

| Rule | Source |
| --- | --- |
| Accounts and expenses come together, after Task 9 | AD-55, FD-01 |
| `cash-bank` and `expenses` are separate modules. `payments` and `expenses` call `cash-bank` | [Module boundaries](architecture/backend-architecture.md#module-boundaries) |
| A payment holds its "receiving or paying account if accounts are in scope" | [Payment management](requirements/module-requirements.md#payment-management) |
| The account movement is saved in the transaction of the payment | [Atomicity](requirements/business-rules.md#atomicity) |
| A stored balance, if there is one, equals the sum of its transactions | [Reconciliation](architecture/transaction-architecture.md#reconciliation) |
| Posted records are never edited or deleted. They are reversed, with a reason | BR-26, AD-56 |
| A cheque counts when it is received. If it bounces, its receipt is reversed | AD-58, OQ-21 |
| No future dates. Only the owner enters a date more than 7 days back | AD-35, OQ-09 |
| Purchases, returns and adjustments have no approval step | OQ-04. It does not mention expenses |
| No double entry, chart of accounts or journals. Bank reconciliation is out of the first release | [Out of scope](requirements/business-requirements.md#out-of-scope), [Not included](accounting-financial-management.md#not-included) |
| Payments happen outside Shop ERP, and users record them by hand afterwards. No payment gateway, automatic collection, or automatic bank or UPI connection | Confirmed business requirement, 2026-12-26 ([section 1](#payments-happen-outside-shop-erp)) |
| Net profit = gross profit − stock write-offs − operating expenses + other income | [Profit definitions](requirements/module-requirements.md#profit-definitions) |
| Expenses store GST details for manual entry in external GST software. No GST filing or portal connection, no input tax credit | Confirmed business requirement, 2026-12-26 ([CB-11](#cb-11-gst-on-expenses)) |
| An expense has a bill date, which is the date on the bill, and an expense date, which is the day of payment and the date in the account. One never stands in for the other | Confirmed business requirement, 2026-12-26 ([CB-09](#cb-09-expenses-without-immediate-payment)) |
| Cash and bank accounts: number, default per payment method, deactivation, opening balances, negative balances, adjustments, who sees balances, account numbers | Approved by the business/project owner, 2026-12-26 (CB-01 to CB-05, CB-17, CB-18, CB-21, CB-23, CB-25 and CB-27 in [section 14](#14-decisions)) |
| A cheque changes the bank balance when it is recorded. No clearance tracking | Approved by the business/project owner, 2026-12-26 ([CB-22](#cb-22-cheques)) |
| When a payment from before the opening balance is reversed, the user says whether money moved | Approved by the business/project owner, 2026-12-26 ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)) |
| Transfers, expenses, their permissions and warnings, and what is deferred | Approved by the business/project owner, 2026-12-26 ([section 14](#14-decisions)) |
| Tasks 9 and 10 are deployed together | Approved by the business/project owner, 2026-12-26 ([CB-26](#cb-26-deploying-tasks-9-and-10)) |

## 5. Proposed features

All approved with the [decisions](#14-decisions) of 2026-12-26:

1. Any number of cash and bank accounts: create, edit, activate, deactivate.
2. An opening balance per account.
3. An account on every receipt, supplier payment and refund, taken from a default per payment method unless the user names one.
4. A balance and a statement per account.
5. Transfers between accounts, including bank deposits and withdrawals.
6. Other money in and out: owner contributions and withdrawals, count differences.
7. Expense categories, and paid expenses with their reversal, a bill date and optional GST details.

## 6. Deferred features

Deferred with the [decisions](#14-decisions) of 2026-12-26.

| Feature | Why |
| --- | --- |
| Bank reconciliation, statement import, cheque clearance | Out of the first release; OQ-21 has no clearance tracking |
| Payment gateways, payment links, online checkout, automatic collection, payment webhooks, automatic bank or UPI synchronization, automatic bank reconciliation | Not deferred but explicitly excluded by the confirmed requirement ([section 1](#payments-happen-outside-shop-erp)) |
| Unpaid and partly paid expenses, expenses on credit from a supplier | [CB-09](#cb-09-expenses-without-immediate-payment), [CB-10](#cb-10-partly-paid-expenses) |
| Attachments | No file storage exists, and hosting is not decided |
| GST filing and portal connection, input tax credit | Explicitly excluded by the confirmed requirement ([CB-11](#explicitly-excluded-from-task-10)) |
| TDS in any form | Not applicable to the business today ([CB-30](#cb-30-tds-on-expenses)) |
| Reports by category, profit and loss, balances of all accounts on a past date | Phase 6 |
| Sale and payment in one request, write-offs, credit limits, closing a financial year | Deferred by Task 9, unchanged |
| Recurring expenses, budgets, payroll | Not requested; payroll is out of scope |
| Screens | No frontend exists yet |

## 7. Business workflows

RECOMMENDED. Every operation is one database transaction with its audit record.

| Event | Account entry |
| --- | --- |
| Customer receipt, supplier refund | Money in |
| Supplier payment, customer refund | Money out |
| Expense | Money out: the full amount of the expense, on the expense date |
| Transfer | Money out of one account and into the other, same date and amount |
| Opening balance, owner contribution, surplus in a count | Money in (an overdrawn bank account opens with money out) |
| Owner withdrawal, shortage in a count | Money out |
| Reversal of any of them | The opposite entry in the **same** account |

**Bounced cheque.** The receipt put 1,000.00 into the bank account on the day it was recorded, without waiting for deposit or clearance ([CB-22](#cb-22-cheques)). Its reversal takes 1,000.00 out, dated today. If 400.00 of it had been refunded in cash, that refund stays (AD-67). The bank account is then unchanged overall, the cash account is 400.00 lower, and the customer owes 400.00. The charge of the bank is a separate expense.

**Money that comes back another way.** If a refund was paid in cash and comes back by UPI, reversing the refund would put it into the cash account. Reverse it, then record a transfer from cash to the bank account. If the refund is owed again under AD-67, record a receipt into the bank account instead. Never do both.

**Wrong account.** Reverse the payment or expense and enter it again (AD-56). A transfer would record a movement that never happened.

**Old receipts.** [Task 9](accounting-financial-management.md#invoices-and-bills-from-before-the-deployment) asks the business to enter older receipts with their real dates. The opening balance of an account already contains that money. So an account counts only entries dated on or after its opening balance, which is the balance at the start of that day. Earlier entries stay in the history, marked as not counted.

**Reversing an old payment.** A cheque of 1,000.00 was received on 20 March, and the opening balance of the bank account is dated 1 April. The receipt is reversed on 10 April, and the user must say whether money moved ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)):

- **The cheque bounced:** the entry is dated 10 April, and the balance falls by 1,000.00.
- **The receipt was a mistake:** the entry is dated 20 March, and the balance stays the same.

In both cases the ledger of the customer is reversed on 10 April, and the customer owes 1,000.00 again.

## 8. Data model proposal

RECOMMENDED. Seven new tables and one new column. Every table has `id`, `tenant_id`, and who created it and when.

| Table | Purpose and main fields | Rows change? |
| --- | --- | --- |
| `financial_accounts` | An account: `name`, `kind` (`CASH`, `BANK`), `bank_name`, `account_number_last4`, `ifsc`, `notes`, `status` | Edited, deactivated. The kind is fixed |
| `payment_method_accounts` | Default account of a payment method: `payment_method_id`, `financial_account_id` | Replaced |
| `account_entries` | What moved: `financial_account_id`, `entry_date`, `entry_type`, `money_in`, `money_out`, `description`, `reference_number`, `posting_seq`, and one source: `payment_id`, `expense_id`, `account_transfer_id`, `account_adjustment_id` or `reverses_entry_id` | Append-only |
| `account_transfers` | `transfer_number`, `financial_year_id`, `transfer_date`, `from_account_id`, `to_account_id`, `amount`, `reference_number`, `notes`, status and reversal fields | Reversed only |
| `account_adjustments` | `adjustment_number`, `financial_year_id`, `adjustment_date`, `financial_account_id`, `adjustment_type`, `direction`, `amount`, `notes`, status and reversal fields | Reversed only |
| `expense_categories` | `name`, `status` | Edited, deactivated |
| `expenses` | `expense_number`, `financial_year_id`, `expense_date`, `bill_date`, `category_id`, `amount`, `payment_method_id`, `financial_account_id`, `payee_name`, `payee_gstin`, `bill_number`, `taxable_amount`, `cgst_amount`, `sgst_amount`, `igst_amount`, `round_off`, `reference_number`, `cheque_date`, `description`, `notes`, status and reversal fields | Reversed only |
| `payments` (existing) | New column `financial_account_id`, `NOT NULL` ([CB-26](#cb-26-deploying-tasks-9-and-10)) | The existing guard trigger already refuses changes to it |

**Why `account_entries` does not duplicate payments.** The payment stays the only record of the receipt. Its entry says what that did to one account, as its ledger entry says what it did to one customer. A customer balance and a bank balance are different facts, and each entry names its payment.

**Types of account adjustment.** The type decides the direction, except where both are possible.

| `adjustment_type` | Direction | Status of the type |
| --- | --- | --- |
| `OPENING_BALANCE` | In; out for an overdrawn bank account | **APPROVED** ([CB-17](#cb-17-entering-opening-balances)) |
| `OWNER_CONTRIBUTION` | In | **APPROVED** ([CB-23](#cb-23-other-money-in-and-out)) |
| `OWNER_WITHDRAWAL` | Out | **APPROVED** ([CB-23](#cb-23-other-money-in-and-out)) |
| `COUNT_DIFFERENCE` | In or out | **APPROVED** ([CB-23](#cb-23-other-money-in-and-out)) |
| `OTHER` | In or out, with notes | **APPROVED** ([CB-23](#cb-23-other-money-in-and-out)) |

**Alternative: no entry table.** Balances would be calculated from payments, expenses, transfers and adjustments together. That stores less, but every balance and statement needs a union of four tables, reversals have no row of their own, and nothing can check that each document counted once.

**Balances are not stored**, as for customers and suppliers (AD-63). They are the sum of the entries that count.

**Default accounts have their own table** because `cash-bank` uses `settings`. A column on `payment_methods` would make `settings` depend on `cash-bank`, which is a cycle.

| Concern | Proposal |
| --- | --- |
| Tenant ownership | `tenant_id` everywhere; composite foreign keys `(tenant_id, …)`; unique `(tenant_id, id)` |
| Row-Level Security | Enabled and forced, with the policy `tenant_isolation` of the other tables. It must be added for each new table |
| Grants to `shop_erp_app` | `account_entries`: `SELECT`, `INSERT`, and `USAGE` on its sequence. `payment_method_accounts`: also `UPDATE`, `DELETE`. The others: `SELECT`, `INSERT`, `UPDATE`. No `DELETE` on any financial record |
| Checks | Amounts `NUMERIC(18,2)` above zero, except the GST details of an expense, which follow [their own rules](#validation-of-gst-details); exactly one of `money_in` and `money_out`; exactly one source, matching the type; different accounts in a transfer; reversal fields complete exactly when reversed; bank fields only on a `BANK` account |
| Unique | Account and category names, ignoring case and surrounding spaces; numbers per business; one entry per payment, expense and adjustment; one per transfer **and** account; one reversal per entry; one posted opening balance per account |
| Immutability | `allow_changes_only_to(…)` on transfers, adjustments and expenses, as on payments |
| At commit | A deferred trigger checks that each payment, expense, transfer and adjustment has its entry, with the same account and amount, and that a reversed one has the opposite entry. For a payment, that entry is dated on the day of the reversal or, only if the payment is from before the opening balance, on the date of the payment ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)). It is new and separate from `payments_ledger` |
| Indexes | `(tenant_id, financial_account_id, entry_date, posting_seq)`; `(tenant_id, reference_number)` on entries; `(tenant_id, expense_date)`, `(tenant_id, bill_date)` and `(tenant_id, category_id, expense_date)` on expenses; every foreign key |

New `DocumentType` values and number series: `EXPENSE` (`EXP`), `ACCOUNT_TRANSFER` (`TRF`), `ACCOUNT_ADJUSTMENT` (`CBA`).

## 9. API proposal

RECOMMENDED. All under `/api/v1`. Amounts are decimal strings. No endpoint accepts a business ID.

| Endpoint | Permission |
| --- | --- |
| `GET /financial-accounts`, `GET /financial-accounts/:id` (with balances) | `financial-accounts:view` ¹ |
| `GET /financial-accounts/:id/statement` | `financial-accounts:view` ¹ |
| `GET /financial-accounts/options` (ID, name, kind and default methods; no balance) | Any permission to record a payment, refund, expense, transfer or adjustment |
| `POST /financial-accounts`, `PATCH /:id`, `POST /:id/activate`, `/:id/deactivate` | `financial-accounts:manage` |
| `PUT /financial-accounts/defaults/:paymentMethodId` | `financial-accounts:manage` |
| `POST /account-transfers`, `POST /account-adjustments` ² | `account-transactions:create` |
| `GET /account-transfers`, `GET /account-adjustments`, and `/:id` | `financial-accounts:view` ¹ |
| `POST /account-transfers/:id/reverse`, `POST /account-adjustments/:id/reverse` | `account-transactions:reverse` |
| `GET /expense-categories` | `expenses:view` or `expenses:create` |
| `POST /expense-categories`, `PATCH /:id`, `POST /:id/activate`, `/:id/deactivate` | `expense-categories:manage` |
| `GET /expenses`, `GET /expenses/:id` ([fields and filters](#fields-of-an-expense)) | `expenses:view` |
| `POST /expenses` ² ([fields](#fields-of-an-expense)) | `expenses:create` |
| `POST /expenses/:id/reverse` | `expenses:reverse` |

¹ And `inventory:view-cost`, because statements contain supplier payments (AD-59).
² `Idempotency-Key` is mandatory, as for payments (AD-64).

### Fields of an expense

RECOMMENDED names and rules. The bill date and the GST details themselves are confirmed.

| Field of `POST /expenses` | Required | Rule |
| --- | --- | --- |
| `expenseDate` | Yes | The day of payment. AD-35 applies: not in the future, and more than 7 days back only by the owner |
| `billDate` | With a bill number or GST details | The date on the bill. Not in the future. May be before or after `expenseDate`, because some bills come after the payment. The limit of 7 days does not apply |
| `amount` | Yes | The total of the expense, including GST. It is the amount paid, and leaves the account in full |
| `payeeName` | No | Text ([CB-29](#cb-29-payee-of-an-expense)) |
| `billNumber`, `payeeGstin`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `roundOff` | With GST details; otherwise `billNumber` and `payeeGstin` are optional and the amounts are left out | [Validation of GST details](#validation-of-gst-details) |
| `categoryId`, `paymentMethodId` | Yes | Active, and of this business |
| `financialAccountId` | If the method has no default | As for payments |
| `referenceNumber`, `chequeDate`, `description`, `notes` | No | As for payments |

- If `billDate` is missing, it stays empty. It is never filled with `expenseDate`, and responses show both.
- `GET /expenses` filters by `expenseDateFrom` and `expenseDateTo`, and by `billDateFrom` and `billDateTo`. Both ranges can be combined. A filter on the bill date leaves out expenses without one. The list can be sorted by either date.
- `meta` holds the total `amount` of the posted expenses found.

### Changes to the endpoints of Task 9

These are additive, except that some reversals need one more answer:

- The four endpoints that create payments accept an optional `financialAccountId`. Without it, the default of the method applies. Without either, the answer is `400 ACCOUNT_REQUIRED`.
- Payment responses contain the ID and name of the account, never a balance.
- `GET /payments` can filter by account.
- `POST /payments/:id/reverse` accepts `moneyMoved` (true or false). It is required if the payment is dated before the opening balance of its account, and refused otherwise ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)).

## 10. Permission matrix

**APPROVED** by the business/project owner, 2026-12-26: these eight permissions, for owner and admin only. No new role. Cash and bank share permissions, because no requirement separates them.

`account-transactions:create` is for transfers and adjustments. It must never stop staff from recording customer receipts, which they are permitted to do. The account entry of a receipt is part of its transaction, and gives staff no access to other account operations.

| New permission | Owner | Admin | Staff |
| --- | --- | --- | --- |
| `financial-accounts:view` | Yes | Yes | No |
| `financial-accounts:manage` | Yes | Yes | No |
| `account-transactions:create` | Yes | Yes | No |
| `account-transactions:reverse` | Yes | Yes | No |
| `expenses:view` | Yes | Yes | No |
| `expenses:create` | Yes | Yes | No |
| `expenses:reverse` | Yes | Yes | No |
| `expense-categories:manage` | Yes | Yes | No |

- There is no `expenses:approve`, because expenses have no approval step ([CB-14](#cb-14-who-approves-expenses)).
- The seed gives new permissions to the owner and admin roles of existing businesses, because it assigns permissions that are new in a run.
- **Staff** keep `customer-receipts:create`. They see the names of accounts when they record a receipt, but no balance, statement or expense. No error message states a balance.

## 11. Audit requirements

Written in the transaction of the change:

`financial-account.create`, `.update`, `.activate`, `.deactivate`, `.set-default`; `account-transfer.create`, `.reverse`; `account-adjustment.create`, `.reverse`; `expense-category.create`, `.update`, `.activate`, `.deactivate`; `expense.create`, `.reverse`.

- The existing payment actions also record the account.
- Every confirmation of a warning is recorded: a negative cash balance, a possible duplicate, and whether money moved when an old payment is reversed ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)).
- Full bank account numbers are never written.

## 12. Financial integrity rules

RECOMMENDED, except where they repeat approved rules.

1. Each payment, expense and adjustment changes one account exactly once. A transfer changes two, and the total of all accounts stays the same.
2. The balance equals the opening balance plus the entries that count. Nothing else can change it.
3. A reversal uses the account of the original, even if that account is inactive now. A bounced cheque must always be recordable. The reversal of a payment counts today, unless the payment is from before the opening balance and the user says that no money moved ([CB-24](#cb-24-reversing-something-from-before-the-opening-balance)). The system never guesses.
4. Allocating or releasing never touches an account, as it never touches a ledger.
5. The financial account belongs to the same business as its source, enforced by foreign keys.
6. Transfers are neither income nor expense. Nor are contributions, withdrawals, count differences and other adjustments ([CB-23](#cb-23-other-money-in-and-out)). They stay out of profit.
7. An expense never touches a supplier ledger. A purchase bill is never entered as an expense.
8. Exact decimals only. The GST details of an expense add up exactly to its total ([CB-11](#validation-of-gst-details)), or the expense is refused.
9. The full `amount` of an expense leaves its account, on `expense_date`. The amount of the expense and the amount paid are the same.
10. The expense date decides the account entry, the financial year and the expense number. The bill date decides none of them.
11. Reversing an expense returns its full `amount` to the account.
12. **Locking** follows the [existing order](architecture/transaction-architecture.md#isolation-and-locking), which already reserves step 8 for accounts: after the payment method and reference, before the document number. Accounts are sorted by ID. Money into an account takes `FOR SHARE`; money out of a cash account takes `FOR NO KEY UPDATE`, so that two payouts cannot both spend the last cash; deactivation takes `FOR UPDATE`.

## 13. Dependencies

- Task 9 is merged (PR #15, PR #16). Neither AD-36 to AD-38 nor the follow-ups of Task 9 block Task 10; see [section 18](#18-reviews-that-came-before-this-proposal).
- `payments --> cash-bank` and `expenses --> cash-bank` are already in the approved module map, and add no cycle.
- The map also has `expenses --> accounting`. `accounting` holds party ledgers only, so paid expenses have nothing to post there. RECOMMENDED: remove that arrow until expenses can be owed.
- `cash-bank` needs no exception to table ownership: `description` holds the number of the document, as in the party ledgers.

### Integration risks

| Risk | Mitigation |
| --- | --- |
| **Old receipts and the opening balance count the same money** | Entries before the opening date do not count ([section 7](#7-business-workflows)). Tested |
| Existing requests without an account start to fail | Default accounts are seeded for the four usual methods. Only a method of the kind `OTHER` needs a choice |
| `payments` already has rows when the column is added | Tasks 9 and 10 are deployed together ([CB-26](#cb-26-deploying-tasks-9-and-10)). The migration refuses if there are payments |
| **Task 9 is deployed alone by mistake** | Payments without an account would be recorded, and the migration of Task 10 would refuse. Since Task 10 is merged, `main` contains both. Do not deploy an older commit |
| The user gives the wrong answer when reversing an old payment | The balance is off by the amount. The audit record shows the answer |
| One transfer is entered as a supplier payment **and** as an expense | The reference check covers all account entries ([CB-28](#cb-28-similar-transactions)) |
| The bank balance includes cheques that have not cleared | Approved ([CB-22](#cb-22-cheques)). Shown in the documentation as a limitation |
| Balances reveal supplier payments | Balances need `inventory:view-cost` too |
| An amount paid by card or UPI arrives less a fee | Record the full receipt, and the fee as an expense |

## 14. Decisions

CB-01 to CB-20 answer the questions of the brief in its order. CB-21 to CB-29 were found during the inspection. CB-30 was added later, and excludes TDS.

**All are decided** since 2026-12-26. Deferred: CB-19 (reconciliation by hand), CB-20 (attachments) and CB-30 (TDS). Open: only the [questions for the accountant](#for-the-accountant).

Approved on the same day, besides the options below:

| Question | Approved |
| --- | --- |
| Notes on adjustments | Mandatory for every adjustment. An opening balance ([CB-17](#cb-17-entering-opening-balances)) may have none |
| Count difference | For cash and bank accounts |
| A method of the kind `OTHER` without a default account | The user must choose the account |
| The migration of Task 10 | Refuses if any payment exists ([CB-26](#cb-26-deploying-tasks-9-and-10)) |

### CB-01 Several cash accounts

| | |
| --- | --- |
| Question | Can a business have multiple cash accounts? |
| Options | A: one. B: any number |
| Approved | A business can have multiple cash accounts. |
| Reason | A main drawer and petty cash can be kept apart, and one table serves both cases |
| Financial impact | Each drawer has its own balance |
| Security impact | None |
| Database impact | No limit in `financial_accounts` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-02 Several bank accounts

| | |
| --- | --- |
| Question | Can a business have multiple bank accounts? |
| Options | A: one. B: any number |
| Approved | A business can have multiple bank accounts. |
| Reason | If a business has two and the system one, the balance matches neither |
| Financial impact | Each account can be compared with its bank statement |
| Security impact | None |
| Database impact | As CB-01 |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-03 Payment methods and accounts

| | |
| --- | --- |
| Question | Can one payment method be linked to different accounts? |
| Options | A: a method always means one account. B: a method has a default account, and the user may choose another. C: the user always chooses |
| Approved | Each payment method has a default financial account. Users may select another valid account when recording a transaction. `CASH` methods use cash accounts. `UPI`, `BANK_TRANSFER` and `CHEQUE` use bank accounts. `OTHER` may use either account type. |
| Reason | Fast for the usual case, and correct when UPI goes to a second bank. The rule on kinds keeps UPI money out of the drawer |
| Financial impact | Money is recorded where it is |
| Security impact | Staff see account names, not balances |
| Database impact | `payment_method_accounts`, `payments.financial_account_id` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-04 Deactivating an account with a balance

| | |
| --- | --- |
| Question | Can an account be deactivated while it has a balance? |
| Options | A: yes. B: only at zero |
| Approved | An account can only be deactivated when its balance is zero. |
| Reason | Money would disappear from the active accounts. The user transfers it first |
| Financial impact | The total of active accounts stays complete |
| Security impact | None |
| Database impact | None; the service checks it under a lock. A later reversal can still give an inactive account a balance, which stays visible |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-05 Deactivating an account in use

| | |
| --- | --- |
| Question | Can an account be deactivated while it has pending transactions? |
| Options | A: yes. B: no |
| Approved | An account cannot be deactivated while it is the default account of an active payment method. |
| Reason | Otherwise the next receipt with that method would fail. No transaction is ever pending, because everything counts at once (AD-56) |
| Financial impact | None |
| Security impact | None |
| Database impact | None |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-06 Transfers

| | |
| --- | --- |
| Question | Are account transfers supported in Task 10? |
| Options | A: yes. B: later |
| Approved | A. Between cash and bank, bank and bank, and cash and cash. Both accounts change together, with the same date and amount. No fee in a transfer: it is an expense of its own |
| Reason | Without transfers, both balances are wrong after the first cash deposit in the bank |
| Financial impact | Not income or expense; the total is unchanged |
| Security impact | Owner and admin only |
| Database impact | `account_transfers` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-07 Reversing a transfer

| | |
| --- | --- |
| Question | Can transfers be reversed? |
| Options | A: yes, as a whole, with a reason, dated today. B: only by an opposite transfer |
| Approved | A. As a whole, with a reason, dated today |
| Reason | The same rule as for payments (AD-56), and the history shows that it was a mistake |
| Financial impact | Both accounts return to their earlier balance |
| Security impact | Own permission; audited |
| Database impact | Reversal fields, two opposite entries |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-08 Deposits and withdrawals

| | |
| --- | --- |
| Question | Are cash deposits and withdrawals separate documents? |
| Options | A: separate documents. B: transfers between a cash and a bank account |
| Approved | B. They are transfers |
| Reason | It is the same event. Two kinds of document could record it twice |
| Financial impact | One record for each deposit |
| Security impact | None |
| Database impact | No further table |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-09 Expenses without immediate payment

| | |
| --- | --- |
| Question | Can expenses be recorded without immediate payment? |
| Options | A: paid expenses only. B: also unpaid ones, with a due list |
| Approved | A. Paid expenses only |
| Reason | B needs payables, allocation and an outstanding list for expenses, next to those for suppliers. No requirement asks for it |
| Financial impact | An expense counts on the day it is paid. Rent for March that is paid in April counts in April. The bill date is stored, so a later report could use it instead. **Ask the accountant whether that is acceptable** |
| Security impact | None |
| Database impact | B would add a payee ledger and allocations |
| Status | **APPROVED** by the business/project owner, 2026-12-26. Two separate dates: confirmed business requirement of the same day |

| | Bill date (`billDate`) | Expense date (`expenseDate`) |
| --- | --- | --- |
| Meaning | The date on the invoice of the supplier or vendor | The day the payment is made |
| Changes the cash or bank account | No | Yes, on this date |
| Used for | Manual entry in the external software, finding the bill | Account statement, financial year, expense number |

A bill that is not paid yet is not in the system, even though its date can be recorded later.

### CB-10 Partly paid expenses

| | |
| --- | --- |
| Question | Can expenses be partially paid? |
| Options | A: no; each payment is an expense of its own. B: yes |
| Approved | A. No partial payment |
| Reason | Follows from CB-09 |
| Financial impact | The unpaid rest is not visible in the system. How a bill with GST is split over several payments is open ([CB-11](#tax-treatment-that-depends-on-the-accountant)) |
| Security impact | None |
| Database impact | As CB-09 |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-11 GST on expenses

| | |
| --- | --- |
| Question | Can expenses have GST information? |
| Options | A: the total only, with an optional bill number. B: also GSTIN of the seller, taxable amount and CGST, SGST or IGST, for information. C: B with input tax credit |
| Confirmed | **B.** GST details are stored so that they can be entered by hand in the external GST software. No filing and no input tax credit |
| Approved | The [validation rules](#validation-of-gst-details) below |
| Reason | The business enters an expense in Shop ERP first, then copies it into its separate GST software or portal |
| Financial impact | The total, including GST, leaves the account. Total and GST are both stored, so a later profit report can use either |
| Security impact | None. The details need `expenses:view`, like the rest of the expense |
| Database impact | Nullable columns on `expenses`, and checks |
| Status | Storing GST details: **APPROVED** (confirmed business requirement, 2026-12-26). Validation rules, and a mixed bill as two expenses: **APPROVED** by the business/project owner, 2026-12-26. Tax treatment: OPEN – ACCOUNTANT REVIEW REQUIRED |

#### Confirmed business requirement

For each expense that has GST, Shop ERP stores what the bill shows. An expense without GST leaves the GST details empty.

| Detail | Field of `expenses` |
| --- | --- |
| GSTIN of the supplier or payee | `payee_gstin` |
| Taxable amount | `taxable_amount` |
| CGST, SGST and IGST amounts | `cgst_amount`, `sgst_amount`, `igst_amount` |
| Total expense amount | `amount` |
| Bill or invoice number | `bill_number` |
| Bill date | `bill_date` ([CB-09](#cb-09-expenses-without-immediate-payment)) |

CGST, SGST and IGST must not be combined incorrectly, and the amounts must add up exactly.

#### Explicitly excluded from Task 10

- GST filing, and any connection to the GST portal or the external software.
- TDS in any form ([CB-30](#cb-30-tds-on-expenses)).
- Tracking or claiming input tax credit. No field says whether tax is recoverable.

#### Validation of GST details

**APPROVED** by the business/project owner, 2026-12-26. Both the service and database checks enforce these rules.

1. **Complete or absent.** `taxable_amount`, `cgst_amount`, `sgst_amount` and `igst_amount` are all given or all empty. If given, the taxable amount and the sum of the taxes are above zero, and a tax that does not apply is `0`. The database counts the filled columns, because a check that meets an empty value passes.
2. **One kind of GST.** Either IGST is above zero and CGST and SGST are zero, or CGST and SGST are both above zero and equal, and IGST is zero. Anything else is refused.
3. **Exact total.** `amount` = `taxable_amount` + `cgst_amount` + `sgst_amount` + `igst_amount` + `round_off`. The user enters the total and the system compares it. It never corrects an amount.
4. **Round-off.** `round_off` is an addition to the confirmed fields, because bills are often rounded to the rupee. It is from -1.00 to 1.00, as on [purchases](architecture/purchase-management.md#calculation), `0` if left out, and allowed only with GST details.
5. **Exact decimals.** Amounts arrive as decimal strings with at most 2 decimals, are added as decimals and stored as `NUMERIC(18,2)`. There is no tolerance beyond the visible round-off.
6. **GSTIN, bill number and bill date** are required with GST details, because the external software needs them and a posted expense cannot be edited (CB-16). Without GST details, the [fields of an expense](#fields-of-an-expense) say when they are required.
7. **GSTIN format** is that of suppliers: 2 digits, then 13 digits or capital letters. The check digit is not verified.

The system does not calculate tax, compare it with a rate, or derive CGST/SGST or IGST from the state in the GSTIN. The user copies the bill. A hotel in another state, for example, may correctly charge CGST and SGST.

| Example | Taxable | CGST | SGST | IGST | Round-off | Total | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Within the state | 1000.00 | 90.00 | 90.00 | 0 | 0 | 1180.00 | Accepted |
| Between states | 1000.00 | 0 | 0 | 180.00 | 0 | 1180.00 | Accepted |
| Rounded bill | 999.00 | 89.91 | 89.91 | 0 | 0.18 | 1179.00 | Accepted |
| No GST | empty | empty | empty | empty | empty | 500.00 | Accepted |
| Kinds combined | 1000.00 | 90.00 | 90.00 | 180.00 | 0 | 1360.00 | Refused, rule 2 |
| CGST alone | 1000.00 | 90.00 | 0 | 0 | 0 | 1090.00 | Refused, rule 2 |
| Wrong total | 1000.00 | 90.00 | 90.00 | 0 | 0 | 1200.00 | Refused, rule 3 |

If an expense is reversed after it was copied, the external software must be corrected there by hand. The expense list shows which expenses are reversed.

#### Mixed bills

**APPROVED** by the business/project owner, 2026-12-26: a bill that also has items without GST is entered as two expenses with the same bill number, because rule 3 refuses one. The two are not treated as duplicates of each other.

#### Tax treatment that depends on the accountant

OPEN – ACCOUNTANT REVIEW REQUIRED. Nothing is assumed:

| Question | Until it is answered |
| --- | --- |
| Do the confirmed fields suffice for the external software, or are others needed, such as GST rate, HSN/SAC code, place of supply, cess or a separate UTGST amount? | Only the confirmed fields are planned. A bill with cess does not add up, and is refused with GST details |
| How are expenses under reverse charge recorded, where the bill does not charge the tax? | GST details hold only tax that the bill charges |
| How is the GST of a bill paid in parts recorded? Under CB-10 A, each payment is an expense of its own | Not covered. GST details describe a bill that is paid in full |
| Does the GST count as a cost in the profit? | Not decided. Task 10 has no profit report |

### CB-12 Expense categories

| | |
| --- | --- |
| Question | Can expense categories be customized? |
| Options | A: a fixed list. B: each business has its own, with a starting list. C: each business has its own, starting empty |
| Approved | B. Starting list: Rent, Electricity, Telephone and internet, Salaries and wages, Transport and freight, Repairs and maintenance, Packing and stationery, Bank charges, Miscellaneous. A used category is deactivated, never deleted, and keeps its name (AD-78) |
| Reason | Categories differ between businesses, and the system must serve several |
| Financial impact | Categories shape the later profit report |
| Security impact | Own permission |
| Database impact | `expense_categories`; names are unique, and a used category is deactivated, not deleted |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-13 Who creates expenses

| | |
| --- | --- |
| Question | Who can create expenses? |
| Options | A: owner and admin. B: staff too. C: staff up to a limit |
| Approved | A. Owner and admin |
| Reason | Staff have no permission today that takes money out. Under B, whoever holds the cash could also record it as spent |
| Financial impact | Decides who can explain missing cash |
| Security impact | New permission `expenses:create`, not given to staff |
| Database impact | None; C needs a setting |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-14 Who approves expenses

| | |
| --- | --- |
| Question | Who can approve expenses? |
| Options | A: no approval; recording it is the approval. B: a second person approves |
| Approved | A. No approval step |
| Reason | OQ-04 decided the same for purchases, returns and adjustments. With CB-13 A, only the people who would approve can record |
| Financial impact | None |
| Security impact | B adds `expenses:approve`, and a rule that nobody approves their own |
| Database impact | B needs a draft status |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-15 Who reverses expenses

| | |
| --- | --- |
| Question | Who can reverse expenses? |
| Options | A: owner and admin. B: owner only |
| Approved | A. Owner and admin, with a reason |
| Reason | As for payments (AD-56) |
| Financial impact | The money is back in the account, dated today |
| Security impact | Own permission; reason and user are audited |
| Database impact | Reversal fields |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-16 Editing expenses

| | |
| --- | --- |
| Question | Can confirmed expenses be edited? |
| Options | A: never; reverse and enter again. B: category and notes only |
| Approved | A. Never |
| Reason | Payments and all confirmed documents follow this rule (OQ-15, AD-56). B would change past reports |
| Financial impact | History stays reproducible |
| Security impact | None |
| Database impact | Guard trigger |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-17 Entering opening balances

| | |
| --- | --- |
| Question | How are opening cash and bank balances entered? |
| Options | A: one opening balance per account, with date and amount, by owner or admin. B: a normal entry of money in. C: calculated from old transactions |
| Approved | Each financial account has one opening balance, entered by an Owner or Admin. Opening balance represents the balance at the start of the selected date. Transactions dated before that opening date do not count towards the account balance. Backdating more than seven days requires Owner permission. |
| Reason | Otherwise old receipts that Task 9 asks for would count twice |
| Financial impact | **Decides whether the first balances are right.** The business counts the drawer and reads the bank balance for one day |
| Security impact | A date more than 7 days back needs the owner |
| Database impact | Type `OPENING_BALANCE` in `account_adjustments` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-18 Changing opening balances

| | |
| --- | --- |
| Question | Can account opening balances be changed later? |
| Options | A: never. B: reversed with a reason and entered again. C: edited |
| Approved | An opening balance cannot be edited directly. It must be reversed with a reason and entered again. Preserve the original financial history. Follow the applicable financial-year restrictions. Audit the reversal and replacement. |
| Reason | As for customers and suppliers (AD-60). RECOMMENDED design: unlike there, the reversal carries the date of the original, so that the two always cancel out, and it is refused once that financial year is closed |
| Financial impact | Changes the balance of every later day |
| Security impact | Needs `account-transactions:reverse`; audited |
| Database impact | One posted opening balance per account |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-19 Bank reconciliation

| | |
| --- | --- |
| Question | Should bank reconciliation be included? |
| Confirmed | Automatic reconciliation is excluded ([section 1](#payments-happen-outside-shop-erp)), and with it the automatic matching of option C. Marking entries by hand (option B) is deferred |
| Options | A: no. B: mark entries as seen on the bank statement. C: import and match statements |
| Approved | A. Reconciliation by hand is deferred |
| Reason | [Out of the first release](accounting-financial-management.md#not-included). A statement per account with references allows a comparison by hand |
| Financial impact | Differences from the bank are found by hand |
| Security impact | None |
| Database impact | None now; B can be added later |
| Status | **DEFERRED** by the business/project owner, 2026-12-26 |

### CB-20 Attachments

| | |
| --- | --- |
| Question | Should expense attachments be supported? |
| Options | A: no; the bill number, and the paper is kept. B: upload files |
| Approved | A. Attachments are deferred |
| Reason | File storage, its backup and its access rules do not exist, and hosting is undecided. **Ask the accountant whether paper bills are enough** |
| Financial impact | None |
| Security impact | B adds files with private data |
| Database impact | B adds a table and storage |
| Status | **DEFERRED** by the business/project owner, 2026-12-26 |

### CB-21 Negative balances

| | |
| --- | --- |
| Question | May a payout take an account below zero? |
| Options | A: always. B: never. C: a bank account may; a cash account only after the user confirms a warning. Reversals always may |
| Approved | Bank accounts may have negative balances. Cash accounts require an explicit user confirmation before a transaction creates a negative balance. The confirmation must be audited. Reversals must always be allowed to restore financial history correctly. |
| Reason | A drawer cannot hold less than nothing, so an entry is missing. But blocking would stop work while entries are late, and invite false ones. A bank may allow an overdraft |
| Financial impact | A negative drawer is noticed when it happens |
| Security impact | The warning names no amount; the confirmation is audited |
| Database impact | None; a lock on the account |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-22 Cheques

| | |
| --- | --- |
| Question | When does a cheque change the bank balance? |
| Options | A: when it is recorded. B: it waits in an account for cheques in hand until it is deposited. C: when it clears |
| Approved | **Option A.** A cheque changes the bank account balance when it is recorded. Do not wait for deposit or clearance. If the cheque subsequently bounces, reverse the original receipt. Follow the existing Task 9 payment reversal rules. Preserve the audit history. Do not introduce cheque-clearance tracking in Task 10 |
| Reason | Follows AD-58 and OQ-21: a cheque counts on receipt, without tracking of deposit or clearance |
| Financial impact | The balance can be higher than at the bank for some days |
| Security impact | None |
| Database impact | None |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-23 Other money in and out

| | |
| --- | --- |
| Question | How is money recorded that is neither a payment nor an expense? |
| Options | A: not at all. B: a document with a type: owner contribution, owner withdrawal, count difference, other (needs notes) |
| Approved | Support account adjustments for: owner contributions; owner withdrawals; cash/bank count differences; other money movements, with mandatory notes. These adjustments must not be classified as operating income or expenses. |
| Reason | The balance of a drawer is wrong as soon as the owner takes cash from it. Entered as expenses, withdrawals would lower the profit |
| Financial impact | Keeps private money out of profit. Its treatment in the books is for the accountant |
| Security impact | Owner and admin only |
| Database impact | `account_adjustments` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-24 Reversing something from before the opening balance

| | |
| --- | --- |
| Question | What does the reversal of a payment dated before the opening balance do to the account? |
| Options | A: money goes out today. B: nothing. C: the user says which |
| Approved | **Option C.** When reversing a payment dated before the account opening balance, the user must explicitly confirm whether money actually moved. If money actually moved (for example, a cheque bounced), record the account movement today. If the original payment was only a data-entry mistake and no money moved, do not change the account balance. Record the selected answer and confirmation in the audit log. Preserve the original party-ledger reversal rules. Do not allow the system to guess which situation occurred |
| Reason | If an old cheque bounces today, the bank balance really falls today. If the receipt was a typing error, no money moves. The system cannot know. The party ledger is dated today in both cases (AD-56) |
| Financial impact | The wrong choice leaves the balance off by the amount |
| Security impact | The answer is audited |
| Database impact | None. The date of the reversal entry decides whether it counts |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

#### Reversing a payment from before the opening balance

The behaviour and the rules below are approved.

| Answer of the user | `moneyMoved` | Date of the account entry | Counts in the balance | Party ledger |
| --- | --- | --- | --- | --- |
| Money moved, for example the cheque bounced | `true` | Today | Yes | Dated today (AD-56) |
| Data-entry mistake, no money moved | `false` | The date of the original payment, which is before the opening balance | No | Dated today (AD-56) |

- **When it is asked.** Only if the payment is dated before the posted opening balance of its account. A payment on or after that date counted in the balance, so its reversal always counts too, dated today.
- **No answer.** `POST /payments/:id/reverse` answers `409 MONEY_MOVED_REQUIRED` and changes nothing. There is no default. An answer that was not needed is refused with `400 MONEY_MOVED_NOT_APPLICABLE`, so that nobody believes it had an effect.
- **Refunds.** `confirmMoneyReturned: true` stays required (AD-66). It says that the money came back **or** was never paid out, and `moneyMoved` says which: `true` if it came back, `false` if it was never paid out.
- **Both answers** write exactly one opposite entry in the same account, and the audit record `payment.reverse` keeps the answer, the user and the reason. The entry also shows when it was created, so an entry with an old date is recognizable.
- **At the same moment.** The reversal locks the account while it reads the opening date, so that the opening balance cannot change in between.

**Also for other documents.** Approved on 2026-12-26: the same question is asked for expenses, transfers and adjustments. A transfer asks if one of its accounts opened later, and the answer changes only that account. Reversing an opening balance never asks.

**An opening balance entered later.** Approved on 2026-12-26: an opening balance is refused if an earlier document of the account was reversed on or after its date and nobody was asked whether money moved. Only one of the two entries would count.

### CB-25 Who sees balances

| | |
| --- | --- |
| Question | Who may see account balances and statements? |
| Options | A: owner and admin. B: everyone who records receipts |
| Approved | Only Owner and Admin can view account balances and statements. Staff may see account names when recording permitted transactions. Staff cannot see balances or statements. Preserve the existing `inventory:view-cost` restriction where required for financial statements. |
| Reason | Statements contain supplier payments, whose amounts staff may not see (AD-59) |
| Financial impact | None |
| Security impact | `financial-accounts:view` and `inventory:view-cost` |
| Database impact | None |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-26 Deploying Tasks 9 and 10

| | |
| --- | --- |
| Question | Is Task 9 used in production before Task 10 is deployed? |
| Options | A: both are deployed together. B: Task 9 first |
| Approved | **Option A.** Tasks 9 and 10 must be deployed together. Task 10's payment-account migration can require `payments.financial_account_id` to be `NOT NULL`. The migration must refuse safely without changes if existing payments are present. Production must not have payments without assigned accounts. Before deployment, require backup, restore testing, read-only checks and migration-duration/locking review |
| Reason | Task 9 is not deployed. Then `payments` is empty, every payment has an account from the start, and old receipts are entered once |
| Financial impact | Every payment in production has an account from the start |
| Security impact | None |
| Database impact | The column is `NOT NULL` from the start, without a backfill. See the [migration plan](#16-migration-plan) |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-27 Bank account numbers

| | |
| --- | --- |
| Question | How much of a bank account number is stored? |
| Options | A: the last four digits. B: all of it |
| Approved | Store only the last four digits of a bank account number. Do not store complete bank account numbers. |
| Reason | Enough to recognize an account. An invoice that prints bank details would need all of it, but no requirement asks for that yet |
| Financial impact | None |
| Security impact | Less sensitive data |
| Database impact | `account_number_last4` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-28 Similar transactions

| | |
| --- | --- |
| Question | Does the check for possible duplicates cover expenses and transfers? |
| Options | A: only payments, as now. B: also expenses and transfers, among each other |
| Approved | B. An equal expense or transfer, or the same UPI or bank reference on any document, must be confirmed, and the confirmation is audited. The two expenses of one mixed bill are not duplicates of each other |
| Reason | One bank transfer entered as a supplier payment and as an expense would leave the account twice |
| Financial impact | Prevents double deductions |
| Security impact | As AD-61; audited |
| Database impact | `reference_number` on `account_entries`, a copy that cannot change |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-29 Payee of an expense

| | |
| --- | --- |
| Question | Is the payee of an expense a supplier? |
| Options | A: an optional name as text. B: a link to a supplier |
| Approved | A. An optional name as text |
| Reason | Suppliers here are those whose goods are bought. A link would suggest that the expense is in the supplier ledger |
| Financial impact | The supplier balance is never affected |
| Security impact | None |
| Database impact | `payee_name` |
| Status | **APPROVED** by the business/project owner, 2026-12-26 |

### CB-30 TDS on expenses

| | |
| --- | --- |
| Question | Does Task 10 support tax deducted at source (TDS) on expenses? |
| Decision | **No.** TDS is not applicable to the current business workflow, and is excluded from Task 10 |
| Reason | The business does not deduct or track TDS today. Confirmed by the business owner |
| Effect | An expense has one amount, which is paid in full from the selected cash or bank account. There is no field, calculation, account adjustment, report or filing for TDS |
| Superseded | An interim approach to TDS was recorded here earlier on 2026-12-26. It is withdrawn, and is no longer part of the proposed first release |
| Later | If the business needs TDS, it gets a scope of its own |
| Status | **DEFERRED** (excluded by the business owner, 2026-12-26) |

### For the accountant

All **OPEN – ACCOUNTANT REVIEW REQUIRED**. The first three were recorded in [Task 9](accounting-financial-management.md#to-confirm-with-an-accountant).

| Question | Effect on Task 10 |
| --- | --- |
| Legal limits on cash received or paid | **Yes.** They may also apply to expenses. Task 10 would neither check nor warn, as now |
| GST on advances | No. Task 10 only says where the money is |
| Mandatory fields of receipts and refund vouchers | Only if they include the account, or if expense vouchers have such fields. Nothing is printed yet |
| GST on expenses: further details (GST rate, HSN/SAC, place of supply, cess, UTGST), reverse charge, bills paid in parts, GST in the profit | Yes, [CB-11](#tax-treatment-that-depends-on-the-accountant). Storing the confirmed details does not depend on it |
| Whether expenses may count on the day of payment, not on the bill date | Yes, CB-09. Both dates are stored |
| Owner contributions and withdrawals, and equipment bought for long use | Yes, CB-12 and CB-23: whether such purchases may be entered as expenses |

## 15. Testing plan

Targeted tests during each stage, and the full suite once before the pull request.

| Level | What must be shown |
| --- | --- |
| Unit | Which account applies; kinds of methods and accounts; which entries count; validation |
| Database | Every check, unique rule, guard and commit trigger refuses bad rows; the application role cannot change or delete entries; Row-Level Security and foreign keys on all seven tables |
| API, accounts | Balance = sum of counted entries after every workflow, for each account; the total of all accounts is unchanged by a transfer |
| API, payments | All four types with and without a named account; reversal; a cheque counts on the day it is recorded; a bounced cheque with and without a refund (AD-67); allocation changes no account. **The existing tests of Task 9 pass without weaker expectations** |
| API, expenses | With and without GST details; each [validation rule](#validation-of-gst-details) refused by the API and by the database; the account changes by the full amount; reversal returns it; amounts such as 0.10 and 0.20 stay exact |
| API, bill date | Required with a bill number or GST details, and otherwise empty in the response; before and after the expense date; refused in the future; only the expense date sets the entry date, financial year and number, also for a March bill paid in April; both filters, alone and together |
| API, old payments | Reversing a payment from before the opening balance: refused without an answer, and nothing changes; `true` moves the balance today; `false` leaves it; the party ledger is dated today in both cases; the audit record keeps the answer. Refused as not needed for a payment on the opening date or later. A refund needs `confirmMoneyReturned` as well |
| API, opening balance | Old receipts do not count; reversing and entering it again with another date |
| At the same moment | Two payouts of the last cash; opposite transfers between two accounts; a payment while its account is deactivated; the same key twice; two reversals |
| Access | Staff: names only. Without `inventory:view-cost`: no balances. Another business: answered as if nothing existed |
| Migration | Empty database, the state after Task 9, refusal without any change when payments exist, no drift, seed run twice |

Test helpers that insert payments directly (`test/support/fixtures.ts`, `test/payments.test.ts`) need an account.

## 16. Migration plan

Deploying Tasks 9 and 10 together, the `NOT NULL` column, the refusal and the checks before deployment are approved ([CB-26](#cb-26-deploying-tasks-9-and-10)). The rest is RECOMMENDED.

1. One additive migration for the whole task (**APPROVED**, AD-77; the proposal was one per stage). Merged migrations are not changed. New enum values are not used in the migration that adds them.
2. `payments.financial_account_id` is added as `NOT NULL`. If payments exist, the migration refuses in one transaction and changes nothing. RECOMMENDED: an explicit check with a clear message, already in the first migration of Task 10. Otherwise the migration of stage 1 would stay applied when that of stage 2 refuses. A read-only query shows this in advance, as in Task 9.
3. The seed gives each business **without any account** one cash and one bank account, and links the usual payment methods to them by kind. The owner renames them. Repeating the seed changes nothing.
4. Adding a foreign key and a trigger to `payments` blocks writes to it for a moment. Time it together with the open [test of the Task 9 migrations](PROJECT_STATUS.md#follow-up).
5. Required before the deployment: a backup, a tested restore, the read-only checks, and a review of how long the migrations of both tasks take and what they lock. No migration is run in production as part of Task 10.
6. Rolling back the application alone does not work after step 2: the version of Task 9 cannot save payments without an account. The rollback is the backup, or a correcting migration. This is one more reason to deploy both tasks together.

## 17. Implementation phases

All stages were implemented together, after every decision was approved on 2026-12-26.

The brief suggested a separate stage for permissions, audit and integrity. They belong to every stage here, because a stage without them could not be merged safely.

| Stage | Files and modules | Database | APIs | Tests | Needs | Complete when |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Accounts** | New `cash-bank`; `settings` (numbers), `access` (catalogue), `prisma/seed.ts` | `financial_accounts`, `payment_method_accounts`, `account_entries`, `account_adjustments` | Accounts, options, defaults, adjustments, statement | Balance, opening balance, access, isolation | CB-01 to 05, 17, 18, 21, 23, 25, 27 | An account can be opened, adjusted and read, and its balance equals its entries |
| **2. Payments** | `payments` (service, DTO, controller), `cash-bank`; test helpers | `payments.financial_account_id`, commit trigger | `financialAccountId` on four endpoints; `moneyMoved` on reversal; filter | All payment types, reversal, AD-67, old receipts and their reversal | Stage 1; CB-03, 22, 24, 26 | Every payment changes one account once, and all tests of Task 9 pass |
| **3. Transfers** | `cash-bank` | `account_transfers` | Transfers | Both sides, reversal, simultaneous transfers | Stage 1; CB-06 to 08 | A transfer never changes the total |
| **4. Expenses** | New `expenses`; `payments` (reference check) | `expense_categories`, `expenses` | Categories, expenses with both dates | Exactly one deduction, GST details, bill date, duplicates, reversal | Stages 1 and 2; CB-09 to 16, 20, 28, 29 | An expense changes its account once, by its full amount, and no party ledger |
| **5. Final review and PR** | Documentation: module guide, decisions, requirements, status, lock order, module map | Drift check | None | Full suite once; security review | Stages 1 to 4 | All checks pass, and the pull request is approved. Done: merged as PR #21 |

Stage 3 can come before or after stage 2. All stages go into one branch, `feature/task-10-cash-bank-expense-management`, and one pull request, so that `main` never has accounts that miss the payments.

### After Task 10

The [roadmap](PROJECT_STATUS.md#roadmap) continues with Phase 6, Reports and Dashboard. RECOMMENDED as the next task: a scope for the backend reports that the [requirements](requirements/module-requirements.md#reports-and-dashboard) already list, with net profit only if Task 10 delivered expenses. The roadmap has **no phase for the frontend**, although every module is backend only. When it is built has to be decided before Phase 7.

## 18. Reviews that came before this proposal

### Decisions of Task 7

AD-36 to AD-38 are technical decisions that await the review of the maintainer. The repository records what was decided, but no question and no options. The alternatives below were added in this review. The wording is in [Architecture decisions](ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions).

| | AD-36: one writer of stock, with locks | AD-37: `inventory` reads other tables | AD-38: adjustments are drafted, keys store an ID |
| --- | --- | --- | --- |
| Implementation | As decided. Only `StockLedgerService` writes `stock_movements` and `inventory`; `ProductLookupService.lock` takes the lock; `TenantDatabase.post` tries 3 times in all | Reads only, as decided. **Incomplete since Task 8**, see below | As decided. Trigger `stock_adjustments_guard`; `IdempotencyService` stores `{ id }` |
| Alternatives | `FOR UPDATE`, which also blocks drafts with the product; `SERIALIZABLE`, with more retries | Copy the number into each movement; ask each module, which would be a cycle | Post at once, as payments do; store the whole answer, which could show costs after a permission was withdrawn |
| Money and operation | No overselling, and a correct average cost. Sales of one product wait for each other briefly | None. Lists only | A count can be checked before it counts. A mistake needs a second adjustment |
| Security | The application role cannot change movements. That only one module writes is a rule of the code, not of the database | Filtered by business, with Row-Level Security. Costs still need `inventory:view-cost` | Repeating a request shows only what the user may see now |
| Recommendation | Approve | Approve | Approve |
| Code change | None | None for the decision; a separate fix for the gap | None |
| Effect on Task 10 | The same pattern: one writer of `account_entries` | None. Account entries hold the number in their description | Accounts use keys the same way, but post at once like payments (AD-56) |
| Status | OPEN – BUSINESS DECISION REQUIRED | OPEN – BUSINESS DECISION REQUIRED | OPEN – BUSINESS DECISION REQUIRED |

**Gap found:** `GET /inventory/products/:productId/movements` names the document only for purchases, purchase returns and adjustments. For sales, sales returns and reversals it returns `source: null`, because `viewMovement` in `stock.service.ts` was not extended in Task 8. Quantities and costs are right. Found by reading the code, not by running it. RECOMMENDED: a small `fix/` task with a test. It does not block Task 10.

### Follow-up of Task 9

| Item | Still open? | Severity | Blocks Task 10? | Recommendation |
| --- | --- | --- | --- | --- |
| Regression test for reversing a refund while credit is allocated to it | Done in Task 10. Before it, no test in `payments.e2e-spec.ts` covered it. `PaymentsService.reverse` locks the credits twice, and nothing would notice if one were removed | Low. The commit check should still refuse wrong totals | No | Added with Task 10, because it changes that method: both orders end in the right amounts |
| Tighten `assert_settled` | Yes. The limit in `20261226120000_refund_of_reversed_payment` is not used up | Low. Needs direct SQL; the API refuses it | No | The same maintenance task. A possible rule: an allocation to a refund is released only if the refund or its source payment is reversed |
| Duration and locks of the migrations | Yes. `payment_integrity` creates triggers on seven tables and then checks every existing row in one transaction | Medium for a deployment, none for development | No. It blocks the **deployment** | Test together with the migrations of Task 10, before the first deployment |

## 19. Differences from the proposal

Two of them are decisions of their own, **APPROVED** by the project maintainer on 2026-12-26: one migration for the whole task (AD-77), and category names that stay once they are used (AD-78).

| Proposal | Implemented | Reason |
| --- | --- | --- |
| One migration per stage ([section 16](#16-migration-plan)) | One for the whole task, in one transaction | If it refuses, nothing of Task 10 stays behind |
| `ifsc` on accounts | Left out | Nothing uses it, and it was not among the approved fields |
| `description` on account entries | `document_number` | A statement shows the number, type and document |
| None | `money_moved` on account entries | Keeps the answer of [CB-24](#cb-24-reversing-something-from-before-the-opening-balance), so that the database can check the date of a reversal |
| None | `unique_reference` on account entries | Marks UPI and bank references, so that one search finds them on every kind of document |
| `DELETE` on `payment_method_accounts` | Not granted | A default account is replaced, never removed |
| An amount above zero on every adjustment | An opening balance may be zero | An empty drawer also has to say from when its entries count |
| Categories can be renamed | Only until an expense uses them | As for payment methods (AD-64). Otherwise old expenses would mean something else |
| `FOR UPDATE` to deactivate an account | `FOR NO KEY UPDATE` | It excludes the same requests without blocking checks of foreign keys |
