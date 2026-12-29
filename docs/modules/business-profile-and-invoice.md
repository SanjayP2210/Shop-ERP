# Business Profile and Invoice

What Stage 8 added: the owner, licences, bank details and payment QR code of a business, and the invoice that shows them. The rest of the profile is in [Business management](../architecture/business-management.md), and how a sale is calculated in [Sales and dispatch](sales-dispatch-management.md). The decisions are [AD-98 to AD-101](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions).

![Business profile with bank details and payment QR code](images/business-profile.png)

## Business profile

All new fields are optional. A business without them works as before.

| Field | Rule |
| --- | --- |
| `ownerName` | One line, at most 200 characters |
| `pan` | Five letters, four digits, a letter |
| `drugLicenceNumbers` | All D.L. numbers in one text, separated by commas. Spaces around them, empty parts and repeats are dropped. At most 50 characters each and 500 in all |

They are part of `GET` and `PATCH /business`, like the name, GSTIN, address, mobile number and email address.

### Bank details and QR code

| Endpoint | Permission | Purpose |
| --- | --- | --- |
| `GET /business/bank-details` | `business:view` | Bank name, account holder, IFSC, branch, `hasQrImage` and the last four digits of the account number. The whole number only with `business:update` |
| `PATCH /business/bank-details` | `business:update` | Change them. `null` clears a field |
| `GET /business/bank-details/qr-image` | `business:view` | The QR code as `type` and Base64 `content` |
| `PUT` and `DELETE` of the same path | `business:update` | Replace or remove it. The body of `PUT` is the image |
| `GET /sales/:id/bank-details` | `sales:view` | What the invoice of this sale shows, with the QR code. `null` if nothing was entered at its confirmation, and for drafts |

- **Image.** PNG or JPEG, at most 512 KB. The type comes from the first bytes, not from the request, and the database checks both again. Otherwise `400 IMAGE_NOT_VALID`, or `413` for a larger body. The screen shows a chosen image first and saves it when the user says so.
- **Storage.** In PostgreSQL, because the project has no file storage. The images are therefore part of every backup.
- **Not an account of the books.** The [cash and bank accounts](cash-bank-expense-management.md#accounts) are separate and still keep only four digits (AD-68).
- **Audit log.** `business.update-bank-details`, `business.update-qr-image` and `business.remove-qr-image`, with the last four digits only and never the image.

### Versions

A row of `business_bank_details` is one version and never changes. A change marks the version in use as replaced and adds the next one, in one transaction that locks the business. The application role may only insert rows and set `replaced_at`, and a partial unique index allows one version in use per business. Removing the QR code or the account takes it off new invoices; the old version stays, because invoices refer to it.

## Invoice

**Print invoice** on the page of a confirmed sales bill opens `/sales-bills/:id/invoice`. The page has no menu around it, so only the invoice is on paper. **Print** opens the print dialog of the browser, which can also save a PDF.

![Printed invoice](images/invoice.png)

- **A4, any length.** The column headings repeat on each page. The invoice number and the page number are in the margin. A line is never divided, and the totals, the bank details and the signature stay together.
- **Only what is known.** Batch, expiry date, MRP and discount are columns only if a product of the invoice has them. Labels, the bank box and the QR code are left out without content.
- **GST.** CGST with SGST, or IGST, whichever the sale has.
- **Nothing is calculated.** Amounts are those of the API. The discount of a line is its own plus its share of the discount on the whole bill, as on the page of the bill.
- **Notes are left out,** because they can be meant for the shop only.
- Drafts and cancelled bills have no invoice to print. If the bank details cannot be loaded, the page says so instead of showing an invoice without them.

`invoiceOf` in `frontend/src/features/sales/invoice.ts` collects the content once. `invoice-sheet.tsx` shows it on paper, and `lib/bill-pdf.ts` makes the [PDF for WhatsApp](../frontend/whatsapp-sharing.md#the-pdf) from the same content.

## Invoices keep what they showed

| Saved with the sale at its confirmation | Since |
| --- | --- |
| Name, GSTIN, state and address of the business; name, phone number, GSTIN and addresses of the customer; products, amounts, taxes, number and date | Task 8 |
| `seller_phone`, `seller_email`, `seller_pan`, `seller_drug_licence_numbers`, and `bank_details_id`, the version of the bank details | Stage 8 |

A later change of the profile, the bank details, the QR code or the customer changes no confirmed invoice. The database refuses to change any of these columns on a confirmed sale. New invoices take the details of the moment of confirmation, not those of the draft.

**Sales confirmed before Stage 8** keep empty values in the new columns, and their invoices show no phone number, email address, PAN, licences or bank details of the business. They were not filled in afterwards, because nobody recorded what was valid then.

## Migration

`20261229100000_business_profile_and_invoice_details` adds three nullable columns to `businesses`, five to `sales`, and the table `business_bank_details` with Row-Level Security. No row is rewritten. There are no new permissions. On a database with 2,175 rows in 48 tables, a checksum of every existing column was the same before and after.

### Together with PR #46

PR #46 is open and adds the same profile fields with the same names and rules, and `business_bank_details` as one row that is overwritten. Whichever is merged second must be adapted. If that is PR #46:

- Remove the three columns of `businesses` and the table `business_bank_details` from its migration `20261229000000_party_and_business_details`, which would otherwise fail.
- Keep the version of this branch for `bank-details.service.ts`, the bank details screens and the schema.
- Replace its plain print of sales bills with this invoice. Its print of purchase bills and forms is not affected.

## Known limitations

- **PDF for WhatsApp:** still only Latin letters. The printed invoice shows every script, such as Gujarati.
- **Page numbers** in the margin need a browser that supports them, such as Chrome or Edge from version 131. Others print the invoice without them.
- **Purchase bills** have no print layout. They do not record the address and GSTIN of the business.
- Every change of the bank details stores another copy of the QR code, at most 512 KB.

## To confirm

- **Title.** The document is called "Invoice". Whether it must say "Tax Invoice", or name copies such as "Original for recipient", is for the accountant.
- **Mandatory content** of the invoice for this business, for example a declaration, HSN summary or reverse charge note. None was added.
- **Amount in words** is not shown, because Shop ERP has no such function yet.
- **Terms and conditions** are not shown, because there is no setting for them. The text has to come from the business.
- **Who sees the account number.** Everybody with `sales:view`, staff included, can print invoices and therefore sees the whole number there.
