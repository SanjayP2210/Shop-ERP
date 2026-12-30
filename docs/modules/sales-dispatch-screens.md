# Sales and Dispatch Screens

Debtors, counter sales, GST rates, the reason for no GST and printing came later: [Business owner requirements](business-owner-requirements.md).

How the screens for sales bills, dispatches, sales returns and the customer ledger behave, which permissions they need, and what the API does not offer them. The business rules are in [Sales and dispatch management](sales-dispatch-management.md). Setup, commands and tests are in the [frontend README](../../frontend/README.md).

The API decides everything that counts: amounts, stock, document numbers, dates, balances and permissions. The screens show its answers. A total shown while a bill or return is entered is a preview, worked out with decimal.js and never sent.

## Screens and permissions

| Screen | Path | Permissions |
| --- | --- | --- |
| Sales bills, and one bill | `/sales-bills`, `/sales-bills/:id` | `sales:view` |
| New bill | `/sales-bills/new` | `sales:create`, `customers:view`, `products:view` |
| Counter sale | `/counter-sale` | `sales:create`, `customers:view`, `customers:create`, `products:view` |
| Change a draft bill | `/sales-bills/:id/edit` | `sales:view`, `sales:update`, `customers:view`, `products:view` |
| Dispatches, and one dispatch | `/dispatches`, `/dispatches/:id` | `dispatches:view` |
| New dispatch | `/dispatches/new` | `dispatches:create`, `sales:view` |
| Sales returns, and one return or credit note | `/sales-returns`, `/sales-returns/:id` | `sales-returns:view` |
| New return | `/sales-returns/new` | `sales-returns:create`, `sales:view` |
| Change a draft return | `/sales-returns/:id/edit` | `sales-returns:view`, `sales-returns:update`, `sales:view` |
| Customer ledger | `/customer-ledger` | `customer-ledgers:view` |

- Buttons follow the permission of their action: `sales:confirm`, `sales:delete-draft`, `sales:cancel`, `dispatches:cancel`, `sales-returns:confirm` and `sales-returns:delete-draft`.
- A bill that is more than 5% below the list prices also needs `sales:authorize-discount` to be confirmed. Others see the button disabled, with the reason.
- A document dated more than 7 days ago needs `ownership:backdate` to be confirmed, and so does recording such a dispatch.
- Nothing here shows a purchase cost.

## Sales bills

- Choosing a product adds a line and goes to its batch or quantity. Enter in a line goes to the next product.
- A batch is chosen by the user. Only batches with stock that have not expired are offered.
- The price starts as the selling price. A price above the MRP is warned about, and the API refuses it.
- Discounts are amounts, on a line or on the whole bill.
- A draft changes no stock and no account. **Save** stores it, and the API calculates it again each time.
- **Confirm** loads the draft again and asks. It sends the version that the user has seen. If the draft changed meanwhile, the page shows the new one and the user presses Confirm again. Nothing is retried automatically.
- A confirmed bill cannot be changed. It can be cancelled, with a reason, only while it has no return, no dispatched goods and no allocated payment or credit. The API also refuses in a closed financial year.

## Dispatches

- A dispatch is recorded against a confirmed bill, after a review. It has no draft. Stock does not change, because the bill took it out.
- A bill can have several dispatches. Each line takes at most what is still to go.
- A dispatch can be cancelled with a reason. The API refuses this once goods of its lines came back after it.

## Sales returns and credit notes

- A return starts from a confirmed bill. Each line takes a quantity for each condition: sellable, damaged or expired. Together they are at most what was billed less what came back.
- Only sellable goods go back into stock. Goods of an expired batch cannot be entered as sellable.
- A confirmed return is the credit note. Its number is the credit note number. The credit first lowers what is owed for the bill, and the rest stays as credit of the customer. No money is paid out, and a refund is a separate workflow.
- A confirmed return cannot be changed or cancelled.

## Payments and the ledger

- A bill shows what the API says: paid by receipts, credited for returns, outstanding and payment status.
- The customer ledger shows the statement and the open balances of the API. No balance is calculated by the screens. It links to sales bills, credit notes, receipts and opening balances. See [Accounting screens](accounting-screens.md).
- Receipts, refunds and allocations are recorded on the [accounting screens](accounting-screens.md).

## Safety

- Creating a bill, confirming, cancelling and recording a dispatch send an `Idempotency-Key`. Repeating the same request after a failure uses the same key.
- Buttons are disabled while a request is on its way.
- When no answer arrives, the screens say that the action may have happened, and to check before trying again.
- After every change, the lists of sales, dispatches, returns, stock, balances and ledgers that it affects are read again.

## API integration

| Screens | Endpoints under `/api/v1` |
| --- | --- |
| Sales bills | `sales`, `sales/:id/confirm`, `sales/:id/cancel` |
| Dispatches | `dispatches`, `dispatches/:id/cancel` |
| Sales returns | `sales-returns`, `sales-returns/:id/confirm` |
| Ledger and balances | `customer-ledgers/:customerId`, `outstanding/customers/:id` |
| Entering them | `customers`, `products`, `inventory/batches`, `inventory/stock-status`, `business`, `business/settings` |

## Known limitations

| Missing in the API | What the screens do |
| --- | --- |
| The price setting and the state of the business, for users without `settings:view` and `business:view`, such as staff | Before the first save, a new bill shows the amount after discounts, without GST or grand total. The saved draft shows the amounts of the API |
| Total quantity in the sales list, and quantity in the dispatch list | The lists have no such column |
| Names of users, without `users:view` | Only the own name is shown |
| Choosing a shipping address for a bill | The default address of the customer is used, and the form says so |
| Units other than that of the product | Quantities are in the unit of the product |
| A version check when a return is confirmed | The screen loads the return again and compares, which leaves a short moment in which another change can slip in |
| Cancelling a confirmed return | There is no such button |
| Whether a dispatch can be cancelled, or a year is closed | The button is offered, and the refusal of the API is shown |
