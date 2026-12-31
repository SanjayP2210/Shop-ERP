# Admin, Settings and Report Screens

How the screens for the business profile, settings, payment methods, members, roles and reports behave, which permissions they need, and what the API does not offer them. The business rules are in [Business and member management](../architecture/business-management.md).

The API decides everything that counts: what is saved, who may do it, and every amount of a document. Most reports have no endpoint of their own. They read every record of a period and add up its exact amounts, or show no total at all.

## Structure

- `frontend/src/features/administration/`: the admin overview.
- `frontend/src/features/audit-logs/`: the audit log. `labels.ts` names the actions and record types, which the API sends as codes.
- `frontend/src/features/business/`: profile, settings and payment methods. `use-reviewed-form.tsx` lists the changes before they are saved.
- `frontend/src/features/members/`: members, roles, and what each permission means (`permission-catalogue.ts`). A test compares that list with the catalogue of the backend.
- `frontend/src/features/reports/`: the reports. `catalogue.ts` lists them all, and `api.ts` reads their records.
- `frontend/src/lib/whole-list.ts`: reads a complete list, and proves that it is complete.

## Screens and permissions

| Screen | Path | Permissions |
| --- | --- | --- |
| Admin overview | `/administration` | One of `business:view`, `settings:view`, `users:view`, `roles:view`, `audit-logs:view`. Each part asks for its own |
| Business profile, edit it | `/business-profile`, `/business-profile/edit`, `/business-profile/bank-details` | `business:view`, and `business:update` to edit |
| Business settings, edit them | `/business-settings`, `/business-settings/edit` | `settings:view`, and `settings:update` to edit |
| Audit log, one record | `/audit-logs`, `/audit-logs/:id` | `audit-logs:view` |
| Payment methods | `/payment-methods` | `settings:view`, and `settings:update` to change them |
| Members, one member | `/members`, `/members/:id` | `users:view` |
| Add a member | `/members/new` | `users:view`, `users:create` |
| Roles, one role | `/roles`, `/roles/:code` | `roles:view`. With `users:view` also the roles of others |
| All reports | `/reports` | `reports:view-operational` or `reports:view-financial` |
| Sales report | `/sales-report` | `reports:view-operational`, `sales:view` |
| Purchase report | `/purchase-report` | `reports:view-financial`, `purchases:view`, `inventory:view-cost` |
| GST summary | `/gst-summary` | `reports:view-financial`, `sales:view`, `purchases:view`, `inventory:view-cost` |
| Payment report | `/payment-report` | `reports:view-financial`, `payments:view` |
| Expense report | `/expense-report` | `reports:view-financial`, `expenses:view` |
| Stock value report | `/stock-value-report` | `reports:view-financial`, `inventory:view`, `inventory:view-cost`, `categories:view` |

- Changing a role and activating a member need `users:update`, deactivating one `users:deactivate`. Only somebody with `ownership:manage-owners` can change an owner or make one.
- Navigation, routes, buttons and links follow these permissions, never the name of a role. Nothing is requested that the user may not see.
- The API has no endpoint for these reports, so it cannot check the `reports:` permissions. It checks those for the records that a report reads.
- Owners and admins can open all of these screens. Staff can open only the list of reports and the sales report. By default they may not see sales returns, so their sales report has no credit notes and no net amount, and says so.

## Workflows

- **Business profile:** name, owner, GSTIN, PAN, D.L. numbers, state, mobile number, email and address can be changed. [Bank details and the payment QR code](../modules/business-profile-and-invoice.md#bank-details-and-qr-code) have a page of their own. The code cannot. The review shows the old and new value of each change, and only changed fields are sent. A missing state is pointed out, because no bill can be saved without it. A GSTIN that does not fit the state gives a warning, and can be saved.
- **Status of the business:** it is shown, and cannot be changed here. The API can deactivate a business but not activate it again, so there is no button for it.
- **Business settings:** the time zone, and whether prices of new sales include GST. The currency is read-only. Default accounts, financial accounts and expense categories have their own screens, which are linked.
- **Payment methods:** they can be added, renamed until something uses them, activated and deactivated. The kind cannot be changed later.
- **Adding a member:** by the email or mobile number of somebody who already has an account. Nothing is sent to them, and the review says so. The API allows 10 attempts in 15 minutes.
- **Changing or deactivating a member:** needs a confirmation that says what it means. Nobody can change their own membership. A refusal of the API stays in the dialog. Nothing is deleted.
- **Roles:** read-only. The list has the roles that members have, and the page of a role its members. The permissions are shown for the role of the user only.

## Reports

| Report | What it shows | From the API |
| --- | --- | --- |
| Sales | Bills, credit notes and net sales by day, month or customer, or every document | The records |
| Purchases | The same for bills and returns of suppliers | The records |
| GST summary | Taxable amount, CGST, SGST and IGST of sales, purchases and expenses | The records |
| Payments | Receipts, supplier payments and both kinds of refund by day, month, payment method or account | The records |
| Expenses | By day, month, category or payment method | The total and the records |
| Stock value | Total and by category, now | The totals |

The list of reports also links to those that other modules already have: stock valuation, low stock, batch and expiry, movements, adjustments, outstanding amounts, advances, ledgers, account statements and transfers.

- **Period:** this month unless another one is chosen: today, yesterday, the last 7 or 15 days (with today), this or last month, this or last financial year, or a custom date range. Days are those of the business (users who may not see its settings get those of their device). Financial years go from April to March. The ledgers and account statements have the same filter, and start with all dates. Nothing is requested if the first day is after the last one. The period is always shown, with the time at which it was read. Sales and purchase reports can also be for one customer or supplier. All filters are sent to the API.
- **Dates:** a bill and its return each count on their own date, purchases on the day of purchase, and expenses on the day of payment. In the GST summary, expenses count on the date of their bill. A purchase bill that was [corrected later](../modules/business-owner-requirements.md#gst-of-a-corrected-bill-not-decided) counts on its own date with the corrected amounts, and the purchase report and the GST summary name it.
- **Included:** confirmed documents, and payments and expenses that are not reversed. A past period can still change, because documents can be backdated.
- **Charts** are shown by day or month. The table below has the same figures.

### Whether a total can be trusted

1. Every page of the list is read. Its length has to be the number that the API gives, and no record may be there twice. Otherwise everything is read again, up to three times, and then an error is shown.
2. A list of more than 10,000 records is not read. The report says so, and shows no total. Expenses keep the total of the API.
3. The parts of the expense and stock value reports have to add up to the total of the API.
4. The four kinds of payment are never added together.
5. Amounts that the user may not see are shown as "—", and never as zero.

### Download

Each of the six reports can be saved as a CSV file. It has all rows of the report, not only those of the page. The file name has the period, or the date for the stock value. A text that a spreadsheet would run as a formula is made harmless. The GST summary can also be [shared on WhatsApp](whatsapp-sharing.md).

### Not available

| Report | Why |
| --- | --- |
| Sales and purchases by product, profit | The lists have no items. Reading every document one by one would take too long |
| Profit and loss, balance sheet, cash flow | The API has no accounts or rules for them |
| GST returns, HSN summary, GST by rate | The API does not provide the data. The GST summary is not a GST return |
| Stock or its value on a past day | The API only knows it now |
| Movements of all products together | The API lists them for one product |
| Outstanding amounts on a past day | The API only knows them now |

## Audit log

The backend records every change to the business, members, master data, documents, stock and money. The screen reads it through the [audit log API](../audit-log-read-api-scope.md#5-api), and needs `audit-logs:view`, which owners and admins have by default. It is read-only: there is nothing to edit, delete, restore or undo.

Recorded for each change: the action, for example `member.change-role`, the kind and ID of the record, the values before and after, the user, the business, the request and the time.

- **List:** the newest first, with pages from the server. It starts with the last 30 days (AL-04). Removing both dates shows all of them, and so does the history of one record.
- **Filters:** dates, user, record type, action, and the whole ID of a record once its type is chosen. They apply together and are kept in the address. There is no text search and no filter by module, because the API has neither (AL-03). The module column is derived from the action.
- **Users:** the API sends IDs. Names need `users:view`, and so does the user filter. Without it, other users are shown by the end of their ID. A record that an operator made has no user.
- **Record:** the values before and after side by side, with what changed marked. The API withholds them without `inventory:view-cost` if they can hold a cost, and the page says so. Fields that are named like passwords or tokens are never displayed, although the API should not send any. Text is shown as it was entered. Only the lines of a purchase return, which are stored as JSON text, are laid out as a list.
- **Not shown:** a name or number of the record, and a link to its page, because a record of the log has only the type and ID. Times are in the time zone of the device, while the date filter uses the days of the business.
- **A new audited action** needs a label in `labels.ts`. Without one it is shown as its code, and the action filter does not offer it.

## API integration

| Screens | Endpoints under `/api/v1` |
| --- | --- |
| Profile, settings | `business`, `business/settings` |
| Payment methods | `payment-methods`, `payment-methods/:id`, `/:id/activate`, `/:id/deactivate` |
| Members, roles | `business/members`, `business/members/:id`, `/:id/activate`, `/:id/deactivate` |
| Own permissions | `auth/me` |
| Sales, purchases, GST | `sales`, `sales-returns`, `purchase-bills`, `purchase-returns`, `expenses` |
| Payments, expenses | `payments`, `expenses` |
| Stock value | `inventory/valuation`, `product-categories` |

After the name of the business changes, the session is loaded again, so that the header shows it.

## Known limitations

| Missing in the API | What the screens do |
| --- | --- |
| A list of roles, and the permissions of other roles | Roles are known from the members. A role that nobody has can be given by typing its code, which the API checks |
| Changing roles and their permissions | They are read-only |
| Search and filters for members | The whole list is read, and searched in the browser |
| Finding a user before adding them | The API says whether the email or number belongs to an account |
| Inviting people, or creating accounts | Neither is offered |
| Changes of a membership over time, on its own page | They are in the [audit log](#audit-log), for users with `audit-logs:view`. The member page has the dates when it was added and last changed |
| Contact person, city, PIN code and country of the business | There is one field for the address, and the state |
| Endpoints for reports | See [above](#whether-a-total-can-be-trusted). A long period takes many requests |
| GSTIN of the supplier on a purchase return | The column in the download is only filled for bills |
| Paid and outstanding amounts on a past day | They are not in the reports |

"Today" is the date of the device for users without `settings:view`, as on the dashboard.

## Running and testing

Setup and commands are in the [frontend README](../../frontend/README.md#setup). The backend needs a [first user](../../backend/README.md#first-user) and its seed.

| Tests in `frontend/test/` | Cover |
| --- | --- |
| `audit-logs.test.tsx` | The list, its filters and pages, one record, permissions, withheld values and secrets |
| `administration.test.tsx` | The overview, and what each permission shows and requests |
| `business.test.tsx`, `payment-methods.test.tsx` | Profile, settings and payment methods, their review and refusals |
| `members.test.tsx`, `roles.test.tsx` | Members, role changes, status, and the roles and their permissions |
| `reports.test.tsx`, `money-reports.test.tsx` | Each report, its filters, totals, permissions, errors and download |
| `report-lib.test.ts` | Periods, complete lists, sums and CSV |
| `permissions.test.tsx` | That each link opens for whoever sees it, and what staff cannot open |

They need no backend. For a check in a browser, use a database that holds no real data, and compare the totals of the reports with sums from SQL.
