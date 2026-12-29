# Business Owner Requirements, Stages 1 to 4

What was changed for the requirements of the business owner of 2026-12-28: wording and master data, purchase and sales, stock, and ledgers. Only what is new is described here. The decisions behind it are [AD-88 to AD-97](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions).

## Wording

Users read **debtor** and **creditor** instead of customer and supplier: in menus, pages, forms, messages of the API and new ledger entries. Tables, API paths, fields, permission codes and web addresses keep `customer` and `supplier`. Ledger entries posted earlier keep the text they were posted with.

## Debtors and creditors

| New field | Rule |
| --- | --- |
| `pan` | Five letters, four digits, a letter |
| `drugLicenceNumbers` | All numbers in one text, separated by commas. Spaces around them, empty parts and repeats are dropped. At most 50 characters each and 500 in all |
| `foodLicenceNumber` | 14 digits (FSSAI) |
| `tradeType` | `WHOLESALER`, `RETAILER` or null. Lists can be filtered by it |

- **Only the name is required.** Without `stateCode`, a new party gets the state that its GSTIN starts with, or else that of the business. If neither is known: `400 STATE_REQUIRED`.
- **Codes** are still assigned, because the database and older records use them, but the screens neither ask for nor show them.
- `customerType` and `supplierType` are no longer required or entered. Records that have one keep it, and the page of a party shows it.

## Products

- The pick lists for category, brand and unit offer **Add new**, for users with `categories:create`. The dialog starts with the text that was searched for, and the new record is chosen in the product.
- Barcode and minimum stock level are no longer entered or shown on products. Both columns, their values and their API fields stay: the search still finds a barcode, and the [low stock list](../architecture/inventory-management.md#low-stock-and-reorder) still uses levels that were entered.
- **Track batches and expiry dates** stays on the product form, although it was in the removed section. Without it no new product could have expiry dates.

## Business profile

`GET` and `PATCH /business` also have `ownerName`, `pan` and `drugLicenceNumbers`.

| Endpoint | Permission | Purpose |
| --- | --- | --- |
| `GET /business/bank-details` | `business:view` | Account holder, bank, branch, IFSC, last four digits of the account number. The whole number only with `business:update` |
| `PATCH /business/bank-details` | `business:update` | Change them |
| `GET /business/bank-details/qr-image` | `business:view` | The payment QR code as `type` and Base64 `content` |
| `PUT` and `DELETE` of the same path | `business:update` | Replace or remove it. The body of `PUT` is the image |

- They are in `business_bank_details`, which has Row-Level Security. `businesses` has none.
- The QR code must be a PNG or JPEG image of at most 512 KB. The type comes from its first bytes, not from the request, and the database checks both again. It is stored in PostgreSQL, because the project has no file storage, and is therefore part of every backup.
- The audit log has the last four digits only, and never the image.
- These are details for documents. They are not one of the [cash and bank accounts](cash-bank-expense-management.md#accounts).
- There is no screen or endpoint that registers a business yet. The [manual steps](../../backend/README.md#first-user) include the new columns.

## Purchase bills

- **New creditor** opens the form for creditors without leaving the bill, and chooses the new one.
- **Line discounts** are not entered any more. Lines that have one keep it, also when the bill is changed: the form says so and sends it again. The API still accepts `discountAmount`.
- **Price** is without GST, which the hint at the field says.
- **Expiry dates** are entered for each line of a product that tracks batches, and belong to the batch, as before.

### Editing for 30 days

A bill, whether draft or confirmed, can be edited up to and including the 30th day after the day on which it was entered, in the time zone of the business. `GET /purchase-bills/:id` says so with `editableUntil` and `editBlockedBy` (`WINDOW_CLOSED`, `RETURNS`, `PAYMENTS`, `CANCELLED` or null). After that, `409 PURCHASE_EDIT_WINDOW_CLOSED`, for everybody. An old draft can still be confirmed or deleted. Sales bills have no such limit.

A draft is changed with `PATCH`. A confirmed bill is corrected with `POST /purchase-bills/:id/amend`, which takes the whole corrected bill and a `reason`, accepts an `Idempotency-Key`, and needs `purchases:update`, `purchases:cancel` and `purchases:confirm`. In one transaction:

1. The bill becomes `CANCELLED` with the reason. Its number, lines and amounts stay.
2. Its ledger entry is reversed by a new one, with the date of the bill, so that the balance of every day since is that of the corrected bill.
3. A new bill with the next number is confirmed. It names the one it corrects (`amends`), and that one names it (`amendedBy`).
4. The goods of the old bill leave with `REVERSAL` movements, at the cost they came in at.

| Refused with | When |
| --- | --- |
| `PURCHASE_HAS_RETURNS` | The bill has a return, also a draft |
| `PURCHASE_HAS_PAYMENTS` | Something is allocated to it. Release it, correct the bill, and allocate it to the new one |
| `PURCHASE_GOODS_USED` | More was sold or used than the corrected bill brings |
| `COST_NOT_CORRECTABLE` | So much was sold at the wrong cost that the rest of the stock cannot carry the correction |
| `NOTHING_CHANGED`, `PURCHASE_BILL_NOT_CONFIRMED` | There is nothing to correct |

- A correction does not start another 30 days: they count from the first bill.
- The date of the corrected bill may stay as it was. Another date more than 7 days back needs `ownership:backdate`, as always.
- The new bill has the details that the creditor and the products have now, such as a GSTIN or HSN code that was missing. That alone is reason enough for a correction.
- The expiry date and MRP of a batch are corrected with the bill if all goods of the batch came with it. Otherwise `409 BATCH_MISMATCH`.
- **Cost.** Goods that were sold keep the cost they left with. The whole difference goes to what is left in stock.
- The database refuses at commit a cancelled bill whose stock or debt was not taken back, and a correction of a bill that is still valid.

## Sales

- **Price.** The field reads Price instead of "Price with GST", as on purchase bills and on every bill page. Only the label changed: whether prices include GST still follows the business setting, and the hint at the field says which. Approved on 2026-12-29.
- **GST rate.** Each line has its price and its GST rate. The rate starts with that of the product. Another one needs `products:update-prices`, the permission for the rate of the product itself; otherwise `403 GST_RATE_NOT_ALLOWED`. Whoever changes or confirms a draft keeps rates that were entered in it. A line without its own rate follows the product until it is confirmed, as before. The line keeps the rate of the product too (`listGstRate`), because a [discount is measured](sales-dispatch-management.md#exceptional-discounts) without GST: the list price contains the rate of the product, and the price of the line its own.
- **Counter sale** (`POST /sales/counter`, with `sales:create` and `customers:create`) takes `customer` with `name`, `phone` and `billingAddress` instead of `customerId`, of which only the name is required. The debtor and the draft are saved together or not at all. Everything after that is the ordinary sale: tax, confirmation, stock and ledger.
- **Who is the same debtor?** The same phone number and name, ignoring case. An Indian mobile number is the same with `+91`, `91`, `0` or nothing in front. Without a phone number, the same name and address, unless that fits several people. Anybody else is added. The answer warns when an existing debtor was used, or when another one has the same name or number. An inactive one is refused (`409 CUSTOMER_INACTIVE`). The form offers debtors with the same name or number while it is filled in.
- A new debtor of a counter sale has the state of the business, so CGST and SGST apply. An existing one from another state gets IGST, as on any bill (AD-42).

## Printing

**Print** is on the forms and pages of purchase and sales bills. It opens the print dialog of the browser, which can also save a PDF. Both kinds use one layout, `printed-bill.tsx`.

- From a form, it prints what is entered at that moment, after the checks of the form, with the amounts of the preview. The paper says that it is not saved or confirmed.
- From a page, it prints the amounts of the API.
- Users who may not see the price setting, such as staff, save a new sales bill first. The API then says whether its prices include GST.

## Stock

- **Details of a stock item** open when the mouse rests on it in the stock list or the list of batches, and with a button for touch and keyboard: company (brand), GST rate and HSN code, and for each batch its purchase rate, MRP and expiry date. `GET /inventory/products/:productId/details`, optionally with `batchId`, sends at most 20 batches.
- The purchase rate is the price of the goods of the batch that arrived last, without GST and discounts, or the cost of opening stock. Correcting an older bill does not make its goods the latest. Without `inventory:view-cost` the API does not send it.
- **History of a product**, which the page of the product now leads to: movements have `party`, the name on their document, and sales and their returns now have their document too. A reversal has those of the movement it takes back. The name needs a permission to view the parties or their documents.

## Ledgers

`GET /customer-ledgers` and `GET /supplier-ledgers` list the entries of all debtors or creditors, or of one with `partyId`. Filters: `type`, `dateFrom`, `dateTo`, `search` (document number or description). `sortOrder` is `desc` unless given. Permissions and hidden amounts are those of the [statements](../accounting-financial-management.md#api).

- Each entry has the balance of its own party after it. It is added up from all entries up to that one, so a filter never changes it. Nothing is stored.
- **View details** opens the document of an entry, for users who may see it.
- The sums above the table, for one debtor or creditor, follow the dates only.

## Migrations

| Migration | Changes |
| --- | --- |
| `20261229000000_party_and_business_details` | New nullable columns, `TradeType`, table `business_bank_details`. `customer_type` and `supplier_type` become nullable |
| `20261229010000_purchase_amendment` | `purchases.amends_purchase_id`, `first_entered_at`, and the checks of corrections |
| `20261229020000_sale_line_list_gst_rate` | `sale_items.list_gst_rate`, null for every existing line, which has the rate of its product |
| `20261229030000_ledger_entry_date_index` | An index by date on both ledgers |

No existing value changes and no row is rewritten. On a copy with 585 documents, a checksum of every existing column was the same before and after, and each migration took less than 0.1 s. There are no new permissions.

## Known limitations

- A corrected bill gets a new number. Payments have to be released and allocated again by hand.
- Goods that were sold at a wrong cost keep it. The profit of those sales is not corrected.
- A minimum stock level can no longer be entered on a screen, so new products never appear as low.
- The print is a plain bill, not an approved tax invoice. Its layout, the bank details and the QR code on it are a later task.
- GST returns that were already filed are not tracked. A correction can change a month that was reported.

## To confirm

Approved by the project maintainer on 2026-12-29:

- The 30 days apply to drafts and confirmed purchase bills alike.
- A corrected purchase bill gets a new number. The original keeps its own, with its reversal and audit records, and no number is used again.
- Only users with `products:update-prices` may enter another GST rate than that of the product on a sales line.
- The label Price.

The reference picture for the stock details was not available, so the arrangement follows the design of the application.

With an accountant: correcting a purchase by reversal at its own date, the difference in cost going to the remaining stock, and the invoice details that a counter sale needs above the legal limits.
