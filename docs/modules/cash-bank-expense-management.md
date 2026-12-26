# Cash, Bank and Expense Management

What Task 10 implemented: cash and bank accounts, their opening balances and statements, transfers, other money in and out, and expenses. This is the backend. Its screens are in [Cash, bank and expense screens](../frontend/cash-bank-expense-screens.md).

The rules were approved by the business/project owner on 2026-12-26 (AD-68 to AD-76 in [Architecture decisions](../ARCHITECTURE_DECISIONS.md)). The technical decisions AD-77 and AD-78 were approved on the same day. The reasons and the options behind each are in the [scope of Task 10](../task-10-cash-bank-expense-scope.md). Nothing is confirmed by an accountant yet.

**Payments happen outside Shop ERP.** Users record them by hand afterwards. There is no payment gateway, payment link, webhook, or connection to a bank or UPI.

## Modules

| Module | Part |
| --- | --- |
| `cash-bank` | Accounts, default accounts, transfers and adjustments. The only writer of `account_entries` |
| `expenses` | Expenses and their categories |
| `payments` | Every receipt, supplier payment and refund names its account |
| `settings` | Payment methods, number series (`EXP`, `TRF`, `CBA`), dates, idempotency, rules for cheques |

`payments` and `expenses` call `AccountPostingsService` in their own transaction. It checks no permission itself, so staff can record a customer receipt without any permission for accounts.

## Accounts

- A business has any number of cash and bank accounts. The kind never changes.
- Of a bank account number, only the last four digits are stored. Anything longer is refused.
- The seed gives a business without any account the accounts **Cash** and **Bank account**, and makes them the default of its payment methods.
- `CASH` methods use cash accounts. `UPI`, `BANK_TRANSFER` and `CHEQUE` use bank accounts. `OTHER` may use either and has no default until someone sets one.
- A payment or expense uses the default account of its method, unless the request names another one that fits. Without either, the answer is `ACCOUNT_REQUIRED`.
- An account is deactivated only when its balance is zero and no active payment method uses it by default. It is never deleted. What was recorded in it can still be reversed, which may give it a balance again.

## Balance

A balance is never stored. It is the sum of the account entries dated on or after the opening balance, or of all entries without one.

| Event | Account entry |
| --- | --- |
| Customer receipt, supplier refund | Money in |
| Supplier payment, customer refund, expense | Money out |
| Transfer | Money out of one account and into the other, on the same date |
| Adjustment | In or out, depending on its type |
| Reversal of any of them | The opposite entry in the same account |

Entries are never changed or deleted. Allocating a payment never touches an account.

**Bank accounts may be negative.** A payout that takes a cash account below zero is refused with `NEGATIVE_CASH_BALANCE`, until the user sends `confirmNegativeBalance: true`. The confirmation is audited, and the message names no amount. Reversals are always allowed.

## Opening balances

An opening balance is an adjustment of the type `OPENING_BALANCE`. It is the balance **at the start of its date**.

- One per account. To correct it, reverse it with a reason and enter it again. Its financial year must be open. Only the owner enters a date more than 7 days back.
- It may be zero. A bank account may open overdrawn (`direction: "OUT"`), and a cash account may not.
- Older entries stay in the statement with `counted: false`, because the opening balance already contains them.
- Its reversal is dated like the original, so the two always cancel out.

**Reversing something older.** Only the user knows whether money moves again. Such a reversal answers `MONEY_MOVED_REQUIRED` until the request says so:

| `moneyMoved` | Example | Balance |
| --- | --- | --- |
| `true` | A cheque from before the opening balance bounced | Changes today |
| `false` | The payment was entered by mistake | Stays |

This applies to payments, expenses, transfers and adjustments. The answer is audited, and refused where it is not needed. For a refund, `confirmMoneyReturned` is still required as well. For a transfer, it is asked if one of its accounts opened later, and it changes only that account: the other one still counts the transfer, so its reversal always counts too.

**An opening balance between a document and its reversal** is refused with `OPENING_BALANCE_SPLITS_REVERSAL` if nobody was asked. Only one of the two would count. Choose a date before the document or after its reversal.

## Transfers and adjustments

- A transfer moves money between any two accounts of the business. Deposits and withdrawals of cash are transfers. It is neither income nor expense.
- A transfer has no fee. Record what the bank charges as an expense.
- Adjustments are `OWNER_CONTRIBUTION` (in), `OWNER_WITHDRAWAL` (out), `COUNT_DIFFERENCE` and `OTHER` (either, so `direction` is needed). All need notes. None is income or expense.
- Both count at once. They are reversed whole, with a reason, dated today.

## Expenses

- An expense is recorded when it is paid, and always in full. There are no unpaid or partly paid expenses, and no approval step.
- `expenseDate` is the day of payment. It decides the account entry, the financial year and the number. `billDate` is the date on the bill, and is never filled in from the other one. It is needed with a bill number.
- An expense is never edited or deleted. Reverse it with a reason, and enter it again.
- It never touches the ledger of a supplier. Goods for sale are a purchase bill, not an expense.
- Each business has its own categories. The seed creates the approved starting list. A category can be renamed until an expense uses it. After that it keeps its name, and can only be deactivated (AD-78). None is deleted.

### GST details

They are copied from the bill for manual entry in the external GST software. Nothing is calculated, and no rate is checked.

- `taxableAmount`, `cgstAmount`, `sgstAmount` and `igstAmount` are all given or all left out. A tax that the bill does not have is `0`.
- Either IGST, or equal CGST and SGST.
- `amount` = taxable amount + taxes + `roundOff`, exactly. The round-off is from -1.00 to 1.00.
- `payeeGstin`, `billNumber` and `billDate` are then required.
- Enter a bill that also has items without GST as two expenses with the same bill number.

There is no TDS, no input tax credit and no filing.

## Similar documents

The answer is `POSSIBLE_DUPLICATE` until the user sends `confirmDuplicate: true`, which is audited:

- the same UPI or bank reference on any payment, expense or transfer in effect
- an equal expense, transfer or payment

The two expenses of one mixed bill are not treated as duplicates of each other, even if one transfer paid both.

## API

All under `/api/v1`. Amounts are decimal strings.

| Endpoint | Permission |
| --- | --- |
| `GET /financial-accounts`, `/:id`, `/:id/statement` | `financial-accounts:view` ¹ |
| `GET /financial-accounts/options` | Any permission to record money, staff included. Names, kinds and default methods only |
| `POST /financial-accounts`, `PATCH /:id`, `POST /:id/activate`, `/:id/deactivate` | `financial-accounts:manage` |
| `PUT /financial-accounts/defaults/:paymentMethodId` | `financial-accounts:manage` |
| `GET /account-transfers`, `/:id`; `GET /account-adjustments`, `/:id` | `financial-accounts:view` ¹ |
| `POST /account-transfers`, `POST /account-adjustments` ² | `account-transactions:create` |
| `POST /account-transfers/:id/reverse`, `POST /account-adjustments/:id/reverse` | `account-transactions:reverse` |
| `GET /expenses`, `/:id` | `expenses:view` |
| `POST /expenses` ² | `expenses:create` |
| `POST /expenses/:id/reverse` | `expenses:reverse` |
| `GET /expense-categories` | `expenses:view`, `expenses:create` or `expense-categories:manage` |
| `POST /expense-categories`, `PATCH /:id`, `POST /:id/activate`, `/:id/deactivate` | `expense-categories:manage` |

¹ And `inventory:view-cost`, because statements show what suppliers are paid.
² Needs an `Idempotency-Key`.

Owners and admins have the eight new permissions. Staff have none of them.

- A statement takes `dateFrom` and `dateTo`. Its totals cover the whole period, and each entry has the balance after it.
- `GET /expenses` filters by `search`, `categoryId`, `paymentMethodId`, `financialAccountId`, `status`, and ranges of both dates (`expenseDateFrom`, `expenseDateTo`, `billDateFrom`, `billDateTo`). `sortBy` is `expenseDate` or `billDate`. `meta.amount` is the total of the expenses found that are in effect.
- The four endpoints that create payments accept `financialAccountId`. Supplier payments and customer refunds also accept `confirmNegativeBalance`, and `POST /payments/:id/reverse` accepts `moneyMoved`. `GET /payments` filters by `financialAccountId`.

| Code | Status | Meaning |
| --- | --- | --- |
| `ACCOUNT_REQUIRED` | 400 | The method has no active default account. Name one |
| `ACCOUNT_NOT_AVAILABLE`, `ACCOUNT_KIND_NOT_ALLOWED` | 400 | No such active account, or the wrong kind for the method |
| `BANK_DETAILS_NOT_ALLOWED` | 400 | Bank details on a cash account |
| `ACCOUNT_IS_DEFAULT`, `ACCOUNT_NOT_EMPTY` | 409 | The account cannot be deactivated |
| `ACCOUNT_NAME_EXISTS`, `EXPENSE_CATEGORY_NAME_EXISTS` | 409 | Names are unique, ignoring case |
| `NEGATIVE_CASH_BALANCE` | 409 | See [Balance](#balance) |
| `MONEY_MOVED_REQUIRED` | 409 | See [Opening balances](#opening-balances) |
| `MONEY_MOVED_NOT_APPLICABLE` | 400 | The answer was not needed |
| `ACCOUNT_OPENING_BALANCE_EXISTS`, `OPENING_BALANCE_SPLITS_REVERSAL` | 409 | See [Opening balances](#opening-balances) |
| `DIRECTION_REQUIRED`, `DIRECTION_NOT_ALLOWED`, `AMOUNT_REQUIRED`, `NOTES_REQUIRED` | 400 | See [Transfers and adjustments](#transfers-and-adjustments) |
| `SAME_ACCOUNT` | 400 | A transfer needs two accounts |
| `GST_DETAILS_INCOMPLETE`, `GST_BILL_DETAILS_REQUIRED`, `GST_INVALID`, `ROUND_OFF_TOO_HIGH`, `GST_TOTAL_MISMATCH`, `BILL_DATE_REQUIRED` | 400 | See [GST details](#gst-details) |
| `EXPENSE_CATEGORY_NOT_AVAILABLE` | 400 | No such active category |
| `EXPENSE_CATEGORY_USED` | 409 | Expenses use the category, so it keeps its name |
| `TRANSFER_NOT_POSTED`, `ADJUSTMENT_NOT_POSTED`, `EXPENSE_NOT_POSTED` | 409 | Already reversed |

## Security

- **Tenants.** The business comes from the session. All seven new tables have forced Row-Level Security and composite foreign keys. A record of another business is answered like one that does not exist.
- **Database role.** The application can only read and add account entries. It cannot delete from any of the new tables.
- **Audit.** Written in the transaction of the change: `financial-account.create`, `.update`, `.activate`, `.deactivate`, `.set-default`; `account-transfer.create`, `.reverse`; `account-adjustment.create`, `.reverse`; `expense.create`, `.reverse`; `expense-category.create`, `.update`, `.activate`, `.deactivate`. Payments also record their account.

## Integrity and concurrency

The [lock order](../architecture/transaction-architecture.md#isolation-and-locking) is unchanged. Accounts come after the payment method and the reference, and before the number. Two payouts from one cash account wait for each other, so both cannot spend its last cash. Money in waits for nobody.

At commit, PostgreSQL compares every payment, expense, transfer and adjustment with its account entries (`check_posted_to_account`): account, date, type, amount and direction, and the opposite entry if it is reversed. A transfer must have both of its entries. Checks on `expenses` repeat the rules for GST details.

The database does not check the balance itself. That a cash payout was confirmed, that an inactive account takes nothing new, and that an account is empty before it is deactivated are rules of the services.

## Migration

`20261227000000_cash_bank_and_expenses` adds seven tables and the mandatory column `payments.financial_account_id`. It runs in one transaction.

**It refuses if any payment exists**, and then changes nothing: nobody recorded in which account that payment moved. So Tasks 9 and 10 are [deployed together](../task-10-cash-bank-expense-scope.md#cb-26-deploying-tasks-9-and-10). Do not delete payments to get past it. Stop, and decide on their accounts.

### Before the deployment

1. Back up the database, and prove that the backup can be restored.
2. Run the [read-only checks of Task 9](../accounting-financial-management.md#migration), and this one. It only reads. Run it as a role that sees all businesses, such as a superuser:

   ```sql
   -- Expected: 0 and true. Without the second one, Row-Level Security hides rows and the first means nothing.
   SELECT (SELECT count(*) FROM payments) AS payments,
     (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS sees_all_businesses;
   ```

3. Run all migrations on a restored copy of the production database, and measure how long they take and what they block. This one locks `payments` completely, and briefly blocks writes to the tables that the new ones refer to: `businesses`, `business_memberships`, `financial_years` and `payment_methods`. Stop the application, or choose a quiet moment.

### Deployment

The version before Task 10 cannot save payments once this migration is applied, so stop it first.

```bash
cd backend
npm ci
npm run db:generate
npm run build
# Stop the application.
npm run db:migrate:deploy
npm run db:seed          # permissions, payment methods, accounts and their defaults, expense categories
# Start the new version.
```

Then, **before anyone records a payment or expense**:

1. Rename the two accounts, and add others. Set the default account of each payment method.
2. Count each drawer and read each bank balance for the start of one day. Enter them as opening balances. Only the owner can enter a date more than 7 days back.
3. Follow the [steps for older invoices](../accounting-financial-management.md#invoices-and-bills-from-before-the-deployment). Older receipts keep their real dates, and do not change a balance that opened later.

**If it fails**, nothing has changed. Correct the reason, then run `npx prisma migrate resolve --rolled-back 20261227000000_cash_bank_and_expenses`.

**Roll back** only by restoring the backup, or with a correcting migration. The previous version cannot save payments with the new column.

## Known limitations

- A cheque counts when it is recorded, so the balance can be higher than at the bank until it clears or its receipt is reversed.
- If money comes back in another way than it was paid, reverse the document and record a transfer. The reversal always uses the original account.
- A payment in the wrong account is reversed and entered again.
- The system cannot check the answer to `moneyMoved`. A wrong one leaves the balance off by the amount, and only the audit log shows why.
- The total of all accounts can change when a transfer is reversed that is older than one of the opening balances.
- A bill with cess, or under reverse charge, cannot be entered with GST details.
- Nothing warns about legal limits on cash.
- Totals and rows of a statement can differ if something is saved while it is read, until it is loaded again.

## Not included

| Capability | Why |
| --- | --- |
| Bank reconciliation, by hand or automatic; cheque clearance | Deferred ([CB-19](../task-10-cash-bank-expense-scope.md#cb-19-bank-reconciliation)), or excluded where automatic |
| Attachments | Deferred: there is no file storage |
| TDS | [Deferred](../task-10-cash-bank-expense-scope.md#cb-30-tds-on-expenses) |
| Unpaid and partly paid expenses, approval, recurring expenses, budgets | Not approved or not requested |
| IFSC of a bank account | Was in the proposal, but nothing uses it and nobody approved it |
| Profit and loss, reports by category, balances of a past date for all accounts | Phase 6 |
| Payment gateways and every automatic connection | Excluded by the business owner |

## To confirm with an accountant

These stay open, and nothing is assumed: [the questions of the scope](../task-10-cash-bank-expense-scope.md#for-the-accountant), among them limits on cash, reverse charge and cess, expenses that count on the day of payment, and owner contributions and withdrawals.
