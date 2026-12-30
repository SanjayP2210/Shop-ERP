# Accounting Screens

The ledgers list all debtors and creditors, with more filters: [Business owner requirements](business-owner-requirements.md#ledgers).

How the screens for receipts, supplier payments, refunds, advances, allocations, outstanding balances, ledgers and opening balances behave, which permissions they need, and what the API does not offer them. The business rules are in [Accounting and financial management](../accounting-financial-management.md). Cash and bank accounts, their statements and expenses are in [Cash, bank and expense screens](../frontend/cash-bank-expense-screens.md). Setup, commands and tests are in the [frontend README](../../frontend/README.md).

The API decides everything that counts: balances, allocations, document numbers and permissions. The screens show its answers. A total shown while money is entered is a preview, worked out with decimal.js. Recording money in Shop ERP collects and sends nothing.

## Structure

`frontend/src/features/accounting/` has the screens. `frontend/src/features/ledger/` has the customer and supplier ledgers, which are one page for both. The fields for payment method and account are those of `frontend/src/features/cash-bank/`.

## Screens and permissions

| Screen | Path | Permissions |
| --- | --- | --- |
| Accounting overview | `/accounting` | one of `payments:view`, `reports:view-operational`, `reports:view-financial` |
| Customer receipts | `/customer-receipts` | `payments:view`, or `customer-receipts:create` to record only |
| New receipt | `/customer-receipts/new` | `customer-receipts:create`, `customers:view` |
| Supplier payments | `/supplier-payments` | `payments:view`, or `supplier-payments:create` to record only |
| New supplier payment | `/supplier-payments/new` | `supplier-payments:create`, `suppliers:view`, `inventory:view-cost` |
| Refunds | `/customer-refunds`, `/supplier-refunds` | `payments:view` or `refunds:create` |
| New refund | `/customer-refunds/new`, `/supplier-refunds/new` | `refunds:create`, the party, its ledger; for suppliers also `inventory:view-cost` |
| One receipt, payment or refund | `/payments/:id` | `payments:view` |
| Customer outstanding and advances | `/customer-outstanding`, `/customer-advances` | `customer-ledgers:view` or `reports:view-operational` |
| Supplier outstanding and advances | `/supplier-outstanding`, `/supplier-advances` | `inventory:view-cost`, and `supplier-ledgers:view` or `reports:view-financial` |
| Ledgers | `/customer-ledger`, `/supplier-ledger` | `customer-ledgers:view`, `supplier-ledgers:view` |
| Opening balances | `/opening-balances`, `/opening-balances/:id` | `opening-balances:create` or `opening-balances:reverse` |

- Buttons follow the permission of their action: `payments:allocate`, `payments:reverse`, `opening-balances:create` and `opening-balances:reverse`. For suppliers they also need `inventory:view-cost`.
- Without `inventory:view-cost` the API leaves out the amounts of suppliers, and the screens show none.

## Workflows

- **Receipt or supplier payment:** choose the party, enter what was really paid, allocate to unpaid documents if wanted, review, record. What is not allocated is kept as an advance.
- **Refund:** pays out advances and credits. Its amount is the sum of what is entered for them. A credit note cannot be refunded while its invoice has anything outstanding.
- **Allocation:** from an advance, a credit or an opening advance. It moves no money. It can be released with a reason, and stays in the history.
- **Reversal:** with a reason. A recorded transaction is never edited or deleted. For a refund the user must say whether the money came back or was never paid out. Nothing is preselected, and the answer is audited.
- **Opening balance:** one for each party. It is never edited, only reversed and entered again, which the API refuses while it is allocated.
- **Payment methods and accounts** are those of the business, from the API.

## Safety

- Every request that records or allocates money sends an `Idempotency-Key`. Nothing is retried automatically.
- When no usable answer arrives, the form is locked and says that the money may be recorded. It offers to send the same request again with the same key, links to the list and the ledger, and unlocks only when the user confirms that nothing was recorded, or when the API refuses the repeat for a reason that proves it.
- A `CONCURRENT_CHANGE` answer to a repeat proves nothing, because the first request may still be running.
- When the API answers that something looks the same, the screens [show what it found](../frontend/cash-bank-expense-screens.md#duplicates), and record a second one only after a confirmation.
- After every change, payments, outstanding balances, ledgers, accounts, bills, returns and the dashboard are read again.

## API integration

| Screens | Endpoints under `/api/v1` |
| --- | --- |
| Lists and details | `payments`, `payments/:id`, `payments/:id/reverse` |
| Recording | `customer-receipts`, `supplier-payments`, `customer-refunds`, `supplier-refunds` |
| Allocations | `payment-allocations`, `payment-allocations/:id/release` |
| Balances | `outstanding/customers`, `outstanding/suppliers` and `/:id` of both, `customer-ledgers/:id`, `supplier-ledgers/:id` |
| Opening balances | `opening-balances`, `opening-balances/:id/reverse` |
| Entering them | `payment-methods`, `financial-accounts/options`, `customers`, `suppliers`, `sales`, `sales-returns`, `purchase-bills`, `purchase-returns` |

## Known limitations

| Missing | What the screens do |
| --- | --- |
| A separate record of advances, or a total of released amounts | An advance is the unused part of a receipt or payment. Releases are in the allocation history |
| Due dates, ageing buckets, and filters of outstanding by date, amount or status | The age in days from the date of the document is shown, with a search by party |
| What was received and what was credited for each unpaid document | Only its total and outstanding amounts are listed. The document page shows its allocations |
| Totals of receipts and payments, and the number of unpaid documents of the business | The overview shows balances from the outstanding lists, "At least" when a list is cut off, and says that counts are not available |
| Sorting payments by anything but date | They sort by date |
| Opening a recorded receipt without `payments:view`, such as staff | A summary is shown after recording |
