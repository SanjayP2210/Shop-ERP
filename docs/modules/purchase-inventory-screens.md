# Purchase and Inventory Screens

Creditors, corrections of bills, printing, stock details and party names came later: [Business owner requirements](business-owner-requirements.md).

How the screens for purchases and stock behave, which permissions they need, and what the API does not offer them. The business rules are in [Purchase management](../architecture/purchase-management.md) and [Inventory management](../architecture/inventory-management.md). Setup and commands are in the [frontend README](../../frontend/README.md).

The API decides everything that counts: amounts, stock, document numbers, dates and permissions. The screens show its answers.

## Screens and permissions

| Screen | Path | Permissions |
| --- | --- | --- |
| Purchase bills, and one bill | `/purchase-bills`, `/purchase-bills/:id` | `purchases:view` |
| New bill | `/purchase-bills/new` | `purchases:create`, `suppliers:view`, `products:view` |
| Change a draft bill | `/purchase-bills/:id/edit` | `purchases:view`, `purchases:update`, `suppliers:view`, `products:view` |
| Correct a confirmed bill | the same | also `purchases:cancel`, `purchases:confirm`, `inventory:view-cost` |
| Purchase returns, and one return | `/purchase-returns`, `/purchase-returns/:id` | `purchase-returns:view` |
| New return | `/purchase-returns/new` | `purchase-returns:create`, `purchases:view` |
| Change a draft return | `/purchase-returns/:id/edit` | `purchase-returns:view`, `purchase-returns:update`, `purchases:view` |
| Stock overview, stock list, low stock, batch and expiry | `/stock-overview`, `/stock`, `/low-stock`, `/batches` | `inventory:view` |
| Stock of one product, stock movements | `/stock/:id`, `/stock-movements` | `inventory:view`, `products:view` |
| Stock valuation | `/stock-valuation` | `inventory:view`, `inventory:view-cost` |
| Stock adjustments, and one adjustment | `/stock-adjustments`, `/stock-adjustments/:id` | `inventory:view` |
| New adjustment, change a draft | `/stock-adjustments/new`, `/stock-adjustments/:id/edit` | `inventory:view`, `inventory:adjust`, `products:view` |

- Without `inventory:view-cost`, the API leaves out every purchase price, amount and value, and the screens have no columns for them.
- Buttons follow the permission of their action: `purchases:confirm` and `purchases:delete-draft`, the same two for returns, and `inventory:adjust` for adjustments.
- Confirming a document dated more than 7 days ago needs `ownership:backdate`. Others see the button disabled, with the reason.

## Drafts and confirmation

Purchase bills, purchase returns and stock adjustments work alike:

1. A saved draft changes no stock and no account. It can be changed and deleted.
2. **Confirm** loads the draft again, shows it in short and asks.
3. The API confirms it, gives it a number, and changes stock and accounts.
4. A confirmed document cannot be changed, deleted or cancelled, except that a bill can be [corrected for 30 days](business-owner-requirements.md#correcting-a-confirmed-bill). Its number, creditor and dates are locked then, and its page shows the modified bill date and the history. Goods go back with a return, and stock is corrected with another adjustment.

What the API refuses stays on the page, with the line that it is about. If the tax of a bill has changed since the draft was saved, for example because the state of the supplier was corrected, the API refuses to confirm it. Open the draft and save it, even without a change: the API then calculates it again.

**Nothing is posted twice.** Creating and confirming send an `Idempotency-Key`. Repeating the same request after a failure, such as a lost connection, uses the same key, so the API does the work once. Nothing is repeated automatically.

## Purchase bills

- Choosing a product adds a line and goes to its quantity. Enter in a line goes to the next product.
- The price and MRP come from the product, and can be changed. The price is without GST.
- The GST rate comes from the product, unless the supplier has no GSTIN. Then the user enters the rate of the invoice, or 0.
- Products that track batches need a batch number. If a product got batch tracking after its line was entered, the line asks for the batch when the draft is saved.
- Warnings of the API, such as an invoice number that another bill of the supplier has, are shown after saving.
- The payment filter leaves out drafts, which the API lists as unpaid although nothing is owed for them yet.
- Without `inventory:view-cost`, a new bill can be entered with the prices of the invoice, but the products of a saved draft are locked. The API takes all lines at once with their prices, and these are hidden.

## Purchase returns

- A return starts from a confirmed bill, and can hold only products of that bill.
- The most that can go back is the purchased less the returned quantity, both from the API.
- For each product that goes back, the form shows what is in stock of the same batch. It warns if that is too little, and the API refuses to confirm such a return.

## Stock

- **Available** is what can be sold: the stock without expired batches.
- The figures of the overview are the lengths of lists, which the API counts. No products are loaded for them. There is no total quantity, because the units differ.
- Low stock shows what is missing to the minimum stock level. It is not a suggestion of how much to order.
- Stock movements are read-only and link to the document that caused them, if the user may open it.

### Near expiry

A batch is near expiry from **90 days** before its expiry date up to that date. After it, the batch has expired. This fixed period is the approved first rule ([AD-80](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions)). The dashboard, the stock overview, the stock list, the batches of a product and the batch list use it.

- The API has no setting for the period, so every request sends it. It is `EXPIRY_DAYS` in `features/inventory/api.ts` and in `features/dashboard/api.ts`: change both together.
- The batch list can also look 30, 60, 180 or 365 days ahead. That changes only this view, not the rule.

## Stock adjustments

- Stock can be counted, taken out or added. For a count, the API works out the change. If the stock changes before the draft is confirmed, the API refuses it: save the draft again to compare the count with the new stock.
- Opening stock needs a unit cost. Every other adjustment needs a reason, and the reason **Other** needs notes.
- Products that track batches need a batch. A new one can be added in the form.
- The batch list has a shortcut to adjust a batch, for example to write off what has expired.

## Calculations

Amounts and quantities are decimal strings from the API to the screen. Nothing uses floating-point numbers.

While a bill or return is entered, `features/purchases/calculation.ts` shows a preview with decimal.js, to be compared with the paper. It repeats the steps and rounding of `purchase-calculation.ts` and `document-calculation.ts` in the backend, and must be changed together with them. The preview is never sent.

`features/inventory/quantities.ts` shows what an adjustment would do. The API works out the stock itself.

## API integration

| Screens | Endpoints under `/api/v1` |
| --- | --- |
| Purchase bills | `purchase-bills`, `suppliers`, `products` |
| Purchase returns | `purchase-returns`, `purchase-bills`, `inventory/stock-status` |
| Stock overview and list | `inventory/stock-status`, `inventory/batches`, `inventory/valuation`, `product-categories` |
| Stock of a product, movements | `products`, `inventory/stock-status`, `inventory/valuation`, `inventory/batches`, `inventory/products/:id/movements` |
| Low stock | `inventory/reorder` |
| Batch and expiry | `inventory/batches` |
| Stock adjustments | `stock-adjustments`, `products`, `inventory/stock-status`, `inventory/batches` |
| Dates, tax and names | `business/settings` for the time zone, `business` for the state, `business/members` for who created or confirmed a document |

`createDocuments` in `lib/documents.ts` has the queries and mutations of everything that is drafted and confirmed. Confirming reloads the lists of the document, of stock, and of what is owed to suppliers.

### Adding another kind of document

1. Describe its answers with Zod, using `documentFields`, and pass them to `createDocuments` with the paths of the lists that change on confirmation.
2. Use `useDraftActions` on its page for the buttons, the confirmation and what the API refuses.
3. Use `useRecordForm` for its form. Set `saveUnchanged` if saving calculates the draft again.

## Known limitations

| Missing in the API | What the screens do |
| --- | --- |
| Cancelling a confirmed document | Nothing. There is no such button |
| Total quantity and the name of the creator in the list of bills | The list has neither. The page of a bill names the user, for users with `users:view` |
| Only a screen is missing: the history of changes to a document, which the [audit log API](../audit-log-read-api-scope.md) has for users with `audit-logs:view` | The page shows who created, last changed and confirmed it |
| Other units than the one of the product, manufacturing dates, a reorder level besides the minimum, and suggested order quantities | They are not shown |
| The category in the lists of stock | It can only be filtered by. The page of a product shows it |
| A list of all products that can be sold | The figure **In stock** has no link |
| Movements of all products together, or by document | A product is chosen first |
| The stock or value of one product | It is found with the search. With more than 2,000 products of a similar name, the page says so |
| Sorting of batches | They are in the order of expiry |
| A correction of the expiry date or MRP of a batch, except with its bill | Nothing. The form for a new batch says so |
| Protection against two users who change the same draft at once | The form loads the draft again when it opens. The last user who saves wins |

Without `business:view`, the preview of a bill cannot tell CGST and SGST from IGST. It then shows only the total GST, which can differ from the saved one by a paisa for each line.
