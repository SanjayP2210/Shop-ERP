# Business Owner Requirements, Stages 1 to 4

What was changed for the requirements of the business owner of 2026-12-28: wording and master data, purchase and sales, stock, and ledgers. Only what is new is described here. The decisions behind it are [AD-88 to AD-97 and AD-104 to AD-107](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions). The last four follow what the business owner confirmed on 2026-12-29 about corrections of purchase bills, counter sales and GST invoices.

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

Owner, PAN, D.L. numbers, bank details and payment QR code are described in [Business profile and invoice](business-profile-and-invoice.md), which was built after this and is used here as it is. There is no screen or endpoint that registers a business yet; the [manual steps](../../backend/README.md#first-user) say how.

## Purchase bills

- **New creditor**, at the end of the list of creditors, opens their form without leaving the bill, and chooses the new one. **New debtor** does the same in the list of debtors of a sales bill.
- **Line discounts** are not entered any more. Lines that have one keep it, also when the bill is changed: the form says so and sends it again. The API still accepts `discountAmount`.
- **Price** is without GST, which the hint at the field says.
- **Expiry dates** are entered for each line of a product that tracks batches, and belong to the batch, as before.

### Editing for 30 days

A bill, whether draft or confirmed, can be edited up to and including the 30th day after the day on which it was entered, in the time zone of the business. `GET /purchase-bills/:id` says so with `editableUntil` and `editBlockedBy` (`WINDOW_CLOSED`, `RETURNS`, `PAYMENTS`, `CANCELLED` or null). After that, `409 PURCHASE_EDIT_WINDOW_CLOSED`, for everybody. An old draft can still be confirmed or deleted. Sales bills have no such limit.

A draft is changed with `PATCH`. A confirmed bill is [corrected](#correcting-a-confirmed-bill).

### Correcting a confirmed bill

The bill is corrected in place. It is never cancelled and never gets another number.

| | |
| --- | --- |
| **Bill Date** (`invoiceDate`) | The date of the creditor's bill. Never changes once the bill is confirmed |
| **Modified Bill Date** (`modifiedBillDate`) | The day of the last correction, in the time zone of the business. Null for a bill that was never corrected |
| `revision` | How often it was corrected |

Its number, creditor, purchase date and financial year stay as well, so none of them can be sent. Quantities, prices, GST rates, batches, discounts, round-off, notes, the products and the invoice number of the creditor can be corrected. A bill for the wrong creditor is taken back with a return and entered again.

`POST /purchase-bills/:id/amend` takes these values as the whole corrected bill, a `reason`, and the `revision` that the user has seen. It accepts an `Idempotency-Key` and needs `purchases:update`, `purchases:cancel` and `purchases:confirm`. In one transaction:

1. The version before and the version after are added to the [history](#correction-history).
2. The bill and its lines get the new values. A line stays the same one as long as it has the same product and batch. One that is taken off keeps its row with a quantity of 0, because its stock movements name it.
3. The difference in the total goes to the creditor's ledger as a `PURCHASE_CORRECTION` entry with today's date. The first entry stays.
4. Goods that are [still in stock](#cost-of-a-correction) get the corrected cost, with `PURCHASE_CORRECTION` movements of today.

| Refused with | When |
| --- | --- |
| `PURCHASE_BILL_OUTDATED` | Somebody corrected the bill after it was opened |
| `PURCHASE_HAS_RETURNS` | The bill has a return, also a draft |
| `PURCHASE_HAS_PAYMENTS` | Something is allocated to it. Release it, correct the bill, and allocate it again |
| `PURCHASE_GOODS_USED` | More was sold or used than the corrected line has |
| `COST_NOT_CORRECTABLE` | A lower cost would make the rest of the stock worth less than nothing |
| `NOTHING_CHANGED`, `PURCHASE_BILL_NOT_CONFIRMED` | There is nothing to correct |

- A bill can be corrected again and again. No correction starts another 30 days.
- Both the financial year of the bill and that of today have to be open.
- The corrected bill has the details that the creditor and the products have now, such as a GSTIN or HSN code that was missing. That alone is reason enough for a correction.
- The expiry date and MRP of a batch are corrected with the bill if all goods of the batch came with it. Otherwise `409 BATCH_MISMATCH`.

### Correction history

`GET /purchase-bills/:id/corrections` (`purchases:view`) and the page of the bill show every correction, the latest first: the bill and its number, both dates, the time, the user, the reason, the whole bill with its lines before and after, the differences, and the ledger entry and stock movements that were posted, which the page links to the creditor's ledger and to the movements of each product. Without `inventory:view-cost` it has no amounts.

`purchase_corrections` and `purchase_correction_lines` keep it. The application may only add rows. PostgreSQL never cancels a confirmed bill, and refuses every change of its number, amounts and lines that has no new row of the history in the same transaction. Its notes and what was paid or returned can change without one. It checks at commit that the bill, its lines, its stock and what is owed say the same. The audit log has `purchase.amend` as well.

### Cost of a correction

As the business owner decided, only goods that are still in stock take a corrected cost. Goods that were sold keep the cost they left with. No earlier sale, profit or stock movement changes.

100 pieces were bought at ₹100. The price is corrected to ₹110, and 60 pieces are sold:

| | Amount |
| --- | ---: |
| Difference in cost | ₹1,000 |
| Added to the 40 pieces in stock (40 × ₹10) | ₹400 |
| Sold pieces: posted nowhere, only in the history | ₹600 |

- **All goods sold:** nothing is posted to the stock. The history has the whole difference, and says that no goods were left for it. What the creditor is owed still changes, because that is the debt.
- **Without GST.** The cost is the taxable amount after discounts, as for every purchase.
- **Each line** is worked out for itself, with exact decimals.
- **What is left of a purchase?** Goods are not marked with the bill they came with. Within the same batch, or the same product without batches, the earliest are taken to leave first. So a correction never reaches goods of another purchase. Stock adjustments entered after the purchase count together, so that a wrong one that was undone by an opposite one changes nothing.
- **Lines of one product and batch.** Those with the same quantity and amount belong together, so their order does not matter. Splitting a partly sold line into smaller ones can be refused.
- **Goods that came back.** Goods sold before a correction and returned after it, by a sales return or a cancelled sale, still have the earlier cost. A later correction counts that, so that what is in stock is valued as the bill says.
- **Average cost.** Stock is valued at the [average cost of a product](../architecture/inventory-management.md#cost). The adjustment raises or lowers the value of the product's stock by its amount, apart from the rounding of the average to 4 decimals. If a correction leaves no stock of the product at all, there is no value left to change, even if goods of other bills had left at a different average.

### GST of a corrected bill: not decided

**Pending confirmation by an accountant.** The business owner would like a correction to count in the month of the original bill, also after the GST return of that month was filed. Which treatment the law asks for has not been confirmed, and Shop ERP does not decide it:

- A corrected bill counts on its own date with its corrected amounts, in the purchase report and the GST summary. Both name the bills of the period that were corrected, with the date, and the GST summary says that a filed return is not changed by it.
- Both dates, and the bill before and after, stay available for whatever the accountant decides. The CSV file of the purchase report has the modified bill date.
- Shop ERP files no returns and does not know which were filed.

## Sales

- **Price.** The field reads Price instead of "Price with GST", as on purchase bills and on every bill page. Only the label changed: whether prices include GST still follows the business setting, and the hint at the field says which. Approved on 2026-12-29.
- **GST rate.** Each line has its price and its GST rate. The rate starts with that of the product. Another one needs `products:update-prices`, the permission for the rate of the product itself; otherwise `403 GST_RATE_NOT_ALLOWED`. Whoever changes or confirms a draft keeps rates that were entered in it. A line without its own rate follows the product until it is confirmed, as before. The line keeps the rate of the product too (`listGstRate`), because a [discount is measured](sales-dispatch-management.md#exceptional-discounts) without GST: the list price contains the rate of the product, and the price of the line its own.
- **Reason for no GST.** A rate of 0 does not say whether goods are nil-rated, exempt or outside GST, so it is asked for: see [GST classification](business-profile-and-invoice.md#gst-classification).
- **Counter sale** (`POST /sales/counter`, with `sales:create` and `customers:create`) needs the **name, mobile number and address** of the customer, whatever the amount. The mobile number has to be an Indian one: 10 digits from 6 to 9, with `+91`, `91`, `0` or nothing in front, so a landline, a foreign or a dummy number such as `000000` is refused. This is a rule of the shop. It goes further than the GST rules, which ask for less on small sales to unregistered customers, and replaces none of them. The request has either `customer` with `name`, `phone` and `billingAddress`, or the `customerId` of a debtor who has all three (`409 COUNTER_DETAILS_REQUIRED`). The confirmation checks it again. The debtor and the draft are saved together or not at all. Everything after that is the ordinary sale, with `isCounterSale`: tax, invoice, stock and ledger.
- **Who is the same debtor?** The one of the same business who has the mobile number, with `+91`, `91`, `0` or nothing in front. If the name is another one, the bill is entered for the debtor who has the number, and the answer says whose it is. If several share a number, the name decides. Anybody else is added. A debtor without an address gets the one that was entered, and one that is there is never replaced. An inactive debtor is refused (`409 CUSTOMER_INACTIVE`). The form shows debtors with the same number or name while it is filled in.
- **A confirmed invoice** keeps the name, mobile number and address, whatever changes in the debtor later.
- A new debtor of a counter sale has the state of the business, so CGST and SGST apply. An existing one from another state gets IGST, as on any bill (AD-42).

## Printing

**Print** is on the forms and pages of purchase and sales bills. It opens the print dialog of the browser, which can also save a PDF. Both kinds use one layout, `printed-bill.tsx`. A **confirmed sales bill** has **Print invoice** instead, which opens the [invoice](business-profile-and-invoice.md#invoice) with its title, bank details and QR code.

- From a form, it prints what is entered at that moment, after the checks of the form, with the amounts of the preview. The paper says that it is not saved or confirmed.
- From a page, it prints the amounts of the API.
- Users who may not see the price setting, such as staff, save a new sales bill first. The API then says whether its prices include GST.

## Stock

- **Details of a stock item** are shown in a section below the list of available stock, for the row that the mouse or keyboard is on; on a touch screen a button of the row opens it. In the list of batches they open as before, when the mouse rests on the item, and with a button. They are: company (brand), GST rate and HSN code, and for each batch its purchase rate, MRP and expiry date. `GET /inventory/products/:productId/details`, optionally with `batchId`, sends at most 20 batches.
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
| `20261229120000_party_details` | New nullable columns of customers and suppliers, `TradeType`. `customer_type` and `supplier_type` become nullable |
| `20261229130000_purchase_amendment` | Prepared corrections that replace a bill. `20261229161000` takes it away again |
| `20261229140000_sale_line_list_gst_rate` | `sale_items.list_gst_rate`, null for every existing line, which has the rate of its product |
| `20261229150000_ledger_entry_date_index` | An index by date on both ledgers |
| `20261229160000_purchase_correction_types` | `PURCHASE_CORRECTION` as a kind of stock movement and of ledger entry |
| `20261229161000_purchase_corrections` | `purchase_corrections` and `purchase_correction_lines` with Row-Level Security, `purchases.revision` and `modified_bill_date`, and the checks of corrections. Drops the two columns of `20261229130000` |
| `20261229170000_gst_treatment_and_counter_sales` | `gst_treatment` of products and sale lines and `list_gst_treatment` of sale lines, null for every existing row whatever its rate, and `sales.is_counter_sale`. A rate above 0 means taxable |

- **No existing value changes** and no row is rewritten. There are no new permissions.
- **`20261229161000` stops** if a bill was corrected by replacing it, which only an unreleased version of this branch could do. Nothing is changed then. No link between bills is lost.
- **Going back** means restoring the backup from before the update, as in the [staging runbook](../deployment/staging-runbook.md). The previous version cannot read debtors and creditors that are saved without a type, and the release script stops when the migrations differ.

## Known limitations

- Before a correction, payments have to be released, and allocated again by hand.
- Goods that were sold at a wrong cost keep it, as the business owner decided. The profit of those sales is not corrected.
- The creditor and the dates of a confirmed bill cannot be corrected.
- A minimum stock level can no longer be entered on a screen, so new products never appear as low.
- The print of forms, drafts and purchase bills is a plain bill, and no tax invoice.
- GST returns that were already filed are not tracked. A correction can change the figures of a month that was reported. The reports [say so](#gst-of-a-corrected-bill-not-decided).

## To confirm

Approved by the project maintainer on 2026-12-29:

- The 30 days apply to drafts and confirmed purchase bills alike.
- Only users with `products:update-prices` may enter another GST rate than that of the product on a sales line.
- The label Price.

Confirmed by the business owner on 2026-12-29:

- A corrected purchase bill keeps its number and bill date, and gets a modified bill date and a history. This replaces the earlier approval of a new number.
- Only goods that are still in stock take the corrected cost. If all were sold, the difference is only recorded.
- Name, mobile number and address are mandatory for every counter sale, and the mobile number finds a known debtor.
- Counter sales get a GST invoice where the GST rules ask for one.

Approved by the project maintainer on 2026-12-30: a counter sale accepts only Indian mobile numbers.

Chosen here, because nobody has said it: the 30 days, and that payments are released first, stay as they were; the difference in debt has the date of the correction; and the earliest goods are taken to leave first.

The reference picture for the stock details was not available, so the arrangement follows the design of the application.

With an accountant:

- **In which GST period a corrected purchase bill belongs**, above all after the return was filed. [Not decided](#gst-of-a-corrected-bill-not-decided).
- Whether the books need an entry for the part of a cost difference that belongs to sold goods. Shop ERP only records it.
- Which goods are nil-rated, exempt or outside GST.
