# Cash, Bank and Expense Screens

How the screens for cash and bank accounts, statements, default accounts, transfers, adjustments and expenses behave, which permissions they need, and what the API does not offer them. The business rules are in [Cash, bank and expense management](../modules/cash-bank-expense-management.md). Receipts, supplier payments and refunds are in [Accounting screens](../modules/accounting-screens.md).

The API decides everything that counts: balances, document numbers, duplicates and permissions. The screens show its answers. The sum of a bill that is shown while it is entered is a preview, worked out with decimal.js. Recording money in Shop ERP moves none.

## Structure

- `frontend/src/features/cash-bank/`: accounts, statements, default accounts, transfers and adjustments. It also has the fields for payment method and account that receipts, payments, refunds and expenses share.
- `frontend/src/features/expenses/`: expenses and their categories. The rules for a bill with GST are in `gst.ts`.
- `frontend/src/components/shared/`: `use-recording.tsx` asks for a review, the confirmations of the API, and what to do after an unclear answer. `reversal-dialog.tsx` is the reversal of everything that moved money.

## Screens and permissions

"View accounts" is `financial-accounts:view` and `inventory:view-cost` together. The API asks for both, because the entries show what suppliers are paid.

| Screen | Path | Permissions |
| --- | --- | --- |
| Financial accounts, one account | `/financial-accounts`, `/financial-accounts/:id` | View accounts |
| Add or edit an account | `/financial-accounts/new`, `/financial-accounts/:id/edit` | View accounts, `financial-accounts:manage` |
| Account statements | `/account-statements` | View accounts |
| Default accounts | `/default-accounts` | `financial-accounts:manage` |
| Transfers, adjustments | `/account-transfers`, `/account-adjustments` | View accounts, or `account-transactions:create` to record only |
| One transfer or adjustment | `/account-transfers/:id`, `/account-adjustments/:id` | View accounts |
| New transfer or adjustment | `/account-transfers/new`, `/account-adjustments/new` | `account-transactions:create` |
| Expenses | `/expenses` | `expenses:view`, or `expenses:create` to record only |
| One expense | `/expenses/:id` | `expenses:view` |
| New expense | `/expenses/new` | `expenses:create` |
| Expense categories | `/expense-categories` | one of `expenses:view`, `expenses:create`, `expense-categories:manage` |

- Navigation, routes, buttons and links follow these permissions. Activating, deactivating and editing accounts needs `financial-accounts:manage`, changing categories `expense-categories:manage`, and reversing `account-transactions:reverse` or `expenses:reverse`.
- Balances are asked for, and shown, only for users who may view accounts. Others see the names of the accounts, for example staff when they record a receipt.
- Owners and admins have all of these permissions. Staff have none, so they see none of these screens.

## Workflows

- **Accounts:** the list shows type, bank, last 4 digits, default payment methods, opening balance, balance and status. There is no total of all accounts, because the API has none. The form keeps only the last 4 digits of whatever is typed as the account number. The type cannot be changed later.
- **Deactivating** an account needs a confirmation that says what it means. The API refuses it while the account has a balance or is the default of an active payment method. Its reason stays in the dialog.
- **Opening balance:** an adjustment, entered from the page of the account. It is what was in the account at the start of its date. Only a bank account can start overdrawn. To correct it, reverse it and enter it again.
- **Statement:** choose an account and, if wanted, dates. Entries are listed oldest first, with the balance after each one. The opening and closing balance and the totals cover the whole period, and the page says so when the table shows only a part of it. Entries from before the opening balance are marked as not counted. A reversal is an entry of its own, and leads to the original document.
- **Default accounts:** the account that each payment method uses unless another one is chosen. Only fitting accounts are offered: a cash account for cash, a bank account for UPI, bank transfers and cheques, and either for other methods. An inactive method cannot be changed.
- **Transfer:** choose two different accounts, enter the amount, review, record. Afterwards the new balances are read from the API. It is neither income nor expense. A charge of the bank is an expense of its own.
- **Adjustment:** an opening balance, owner contribution, owner withdrawal, count difference or other money. The direction is asked for only where the type leaves it open. Everything but an opening balance needs notes.
- **Negative cash:** the API asks before cash goes below zero, and the screens pass the question on. A bank account may be overdrawn without a question.
- **Categories:** a category can be renamed until an expense uses it. After that the API refuses, and the form explains to deactivate it and add another one. Nothing is deleted.
- **Expense:** always paid in full, so it needs a payment method and an account. It is never edited or deleted. The list has its total from the API, for all pages and without reversed expenses.
- **Reversal:** with a reason, always of the whole document. For money from before an opening balance the API asks whether it moves now. Nothing is preselected, and the answer is audited. A wrong expense is reversed first, and then recorded again.

### GST on an expense

Amounts are typed as they are on the bill. They are compared, and never calculated or corrected.

1. Choose "No GST", "CGST and SGST" or "IGST". A bill never has both.
2. With GST, the taxable amount, each tax, the GSTIN of the payee, the bill number and the bill date are required. CGST and SGST must be equal. The round-off is from -1.00 to 1.00.
3. The form shows what the bill adds up to, next to the amount paid. They have to be the same. A button takes the sum over as the amount, and nothing changes without it.
4. A bill that also has items without GST is two expenses with the same bill number. After the first one, "Record the other part of the bill" starts the second one with the details of the bill.

### Duplicates

When the API answers that something looks the same, nothing is saved. The screens show what it found, with a link that opens in a new tab. It is recorded a second time only if the user confirms that the money moved twice.

## Safety

- Everything that records money is reviewed first, and sends an `Idempotency-Key`. Nothing is retried automatically, also not after being offline.
- When no usable answer arrives, the form is locked and says that the money may be recorded. The same request can be sent again with the same key, which records nothing twice. Links lead to the list and the statement. The form unlocks when the user confirms that nothing was recorded, or when the API refuses the repeat for a reason that proves it.
- A reversal cannot happen twice, because the API refuses the second one. After an unclear answer, the dialog says to look at the status.
- After every change, accounts, statements and the lists it affects are read again. After something is recorded, a balance is shown only once it has been read again.

## API integration

| Screens | Endpoints under `/api/v1` |
| --- | --- |
| Accounts | `financial-accounts`, `financial-accounts/:id`, `/:id/activate`, `/:id/deactivate` |
| Statements, last entries of an account | `financial-accounts/:id/statement` |
| Default accounts | `financial-accounts/defaults/:paymentMethodId`, `financial-accounts/options`, `payment-methods` |
| Transfers | `account-transfers`, `account-transfers/:id`, `/:id/reverse` |
| Adjustments | `account-adjustments`, `account-adjustments/:id`, `/:id/reverse` |
| Categories | `expense-categories`, `expense-categories/:id`, `/:id/activate`, `/:id/deactivate` |
| Expenses | `expenses`, `expenses/:id`, `/:id/reverse` |
| Looking up what looks the same | `expenses`, `payments`, `account-transfers` |

## Known limitations

| Missing in the API | What the screens do |
| --- | --- |
| Attachments. There is no file storage yet | There is no upload |
| A search, a filter by type, and descriptions in statements | They filter by date, and show the type, number and reference of each entry |
| A search for transfers and adjustments | They filter by account, status and dates, and adjustments also by type |
| Paging and search for accounts and categories, which arrive as whole lists | Both are done in the browser |
| How many expenses use a category, and its description | The name of a category leads to its expenses. Whether it can be renamed shows only when it is saved |
| Taking a default account away | It can only be replaced by another one |
| Details of what looks the same. The answer has only its number | The number is looked up where the user may see it. Of transfers, only the latest 100 are looked through. Otherwise only the number is shown |
| Whether a date is allowed, or a financial year is closed | A date more than 7 days back shows a warning. Everything else is the refusal of the API |
| Balances for users who may only record | They see the names of the accounts |

Totals and entries of a statement can differ if something is saved while they are read, until they are loaded again.

## Running and testing

Setup and commands are in the [frontend README](../../frontend/README.md#setup). The backend needs a [first user](../../backend/README.md#first-user) and its seed, which creates two accounts, their default payment methods and the first expense categories.

| Tests in `frontend/test/` | Cover |
| --- | --- |
| `financial-accounts.test.tsx` | Accounts, statements, default accounts, and what staff may not see |
| `account-transactions.test.tsx` | Transfers, adjustments and their reversals, unclear answers, negative cash, duplicates |
| `expenses.test.tsx` | GST rules, categories, the list, details and reversal of expenses |
| `expense-form.test.tsx`, `expense-recording.test.tsx` | Entering and recording an expense |

They need no backend. For a check in a browser, use a database that holds no real data, because nothing that is recorded can be deleted. Compare the closing balance of each statement with the balance of its account after receipts, payments, refunds, expenses, transfers and reversals.
