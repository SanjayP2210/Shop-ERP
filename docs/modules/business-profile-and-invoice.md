# Business Profile and Invoice

What Stage 8 added: the owner, licences, bank details and payment QR code of a business, and the invoice that shows them. The rest of the profile is in [Business management](../architecture/business-management.md), and how a sale is calculated in [Sales and dispatch](sales-dispatch-management.md). The decisions are [AD-98 to AD-103](../ARCHITECTURE_DECISIONS.md#confirmed-technical-decisions).

![Business profile with bank details and payment QR code](images/business-profile.png)

## Business profile

All new fields are optional, and an existing business is taken for a regular taxpayer. A business without them works as before.

| Field | Rule |
| --- | --- |
| `ownerName` | One line, at most 200 characters |
| `isCompositionTaxpayer` | Whether the business is under the composition scheme. Default `false`. Decides, with the GSTIN, [what invoices are called](#title) |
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

- **Image.** PNG or JPEG, at most 512 KB, 4,000 pixels on each side and 5 million pixels in all. The type comes from the content, not from the request. The image has to be complete, because invoices keep it: the API decompresses every pixel of a PNG and follows a JPEG to its end mark, and the browser reads the whole image before it shows it. Otherwise `400 IMAGE_NOT_VALID`, or `413` for a larger body. The screen saves a chosen image when the user says so, and asks before one is lost.
- **Only this route reads images,** and only after the permission was checked.
- **Storage.** In PostgreSQL, because the project has no file storage. The images are therefore part of every backup. `business_qr_images` keeps each image of a business once, found by its SHA-256, and the versions refer to it.
- **Not an account of the books.** The [cash and bank accounts](cash-bank-expense-management.md#accounts) are separate and still keep only four digits (AD-68).
- **Audit log.** `business.update-bank-details`, `business.update-qr-image` and `business.remove-qr-image`, with the last four digits only and never the image.

### Versions

A row of `business_bank_details` is one version and never changes. A change marks the version in use as replaced and adds the next one, in one transaction that locks the business. The application role may only insert rows and set `replaced_at`, and a partial unique index allows one version in use per business. Triggers refuse every other change for every role, so that an old account can never come back into use. Entering the old details again adds a new version with its own audit record. Removing the QR code or the account takes it off new invoices; the old version stays, because invoices refer to it.

## Invoice

**Print invoice** on the page of a confirmed sales bill opens `/sales-bills/:id/invoice`. The page has no menu around it, so only the invoice is on paper. **Print** opens the print dialog of the browser, which can also save a PDF.

![Printed invoice](images/invoice.png)

- **A4, any length.** The column headings repeat on each page. The invoice number and the page number are in the margin. A line is never divided, and the totals, the bank details and the signature stay together.
- **Only what is known.** Batch, expiry date, MRP and discount are columns only if a product of the invoice has them. Labels, the bank box and the QR code are left out without content.
- **GST.** CGST with SGST, or IGST, whichever the sale has.
- **Nothing is calculated.** Amounts are those of the API. The discount of a line is its own plus its share of the discount on the whole bill, as on the page of the bill.
- **Amount in words** in the Indian way, such as Rupees One Lakh Five and Fifty Paise Only.
- **Notes are left out,** because they can be meant for the shop only.
- Drafts and cancelled bills have no invoice to print. The bill is loaded again each time. If that or loading the bank details fails, the page says so and prints nothing, because the bill may have been cancelled meanwhile.

`invoiceOf` in `frontend/src/features/sales/invoice.ts` collects the content once. `invoice-sheet.tsx` shows it on paper, and `lib/bill-pdf.ts` makes the [PDF for WhatsApp](../frontend/whatsapp-sharing.md#the-pdf) from the same content.

### Title

It is decided at the confirmation and saved as `document_type`, so that it never changes afterwards.

| Business | Goods and customer | Title | CGST Rules |
| --- | --- | --- | --- |
| Without a GSTIN | Any | Invoice | |
| Composition scheme | Any | Bill of supply | 49 |
| Regular | Only goods with a GST rate of 0 | Bill of supply | 49 |
| Regular | Goods with and without GST, customer without a GSTIN | Invoice-cum-bill of supply | 46A |
| Regular | Anything else | Tax invoice | 46 |

- A **tax invoice** also says "Reverse charge: No", because rule 46(p) asks whether it applies. Shop ERP always charges the GST to the customer and has no sales under reverse charge.
- A **bill of supply** has no columns or totals for GST. That of a composition taxpayer starts with "Composition taxable person, not eligible to collect tax on supplies", the words of rule 5(1)(f).
- A business without a GSTIN cannot confirm a sale with GST: `409 GST_WITHOUT_GSTIN`. Neither can a composition taxpayer: `409 COMPOSITION_WITH_GST`. The products need a rate of 0 first. No calculation changed.
- A plain **invoice** without GST has no columns, totals or notes for GST either. Sales with GST from before this rule still show theirs.

### Details that the rules ask for

Saving a draft of a business with a GSTIN, and the question before its confirmation, warn about the address of the business and HSN codes that are missing, and about the billing address of the customer if the customer is registered or the taxable value of a tax invoice is 50,000 rupees or more. The warnings follow the business, the customer and the products of that moment, as the confirmation does, also if the draft itself was not changed. `GET /sales/:id` has them for drafts as `gstWarnings`. The sale can be confirmed all the same, because whether a detail is needed can depend on more than Shop ERP knows.

## Invoices keep what they showed

| Saved with the sale at its confirmation | Since |
| --- | --- |
| Name, GSTIN, state and address of the business; name, phone number, GSTIN and addresses of the customer; products, amounts, taxes, number and date | Task 8 |
| `seller_phone`, `seller_email`, `seller_pan`, `seller_drug_licence_numbers`, `seller_is_composition_taxpayer`, `document_type`, and `bank_details_id`, the version of the bank details | Stage 8 |

A later change of the profile, the bank details, the QR code or the customer changes no confirmed invoice. The database refuses to change any of these columns on a confirmed sale. New invoices take the details of the moment of confirmation, not those of the draft.

**Sales confirmed before Stage 8** keep empty values in the new columns, and their invoices show no phone number, email address, PAN, licences or bank details of the business, and are called "Invoice". They were not filled in afterwards, because nobody recorded what was valid then.

## Migrations

`20261229100000_business_profile_and_invoice_details` adds three nullable columns to `businesses`, five to `sales`, and the tables `business_bank_details` and `business_qr_images` with Row-Level Security. `20261229110000_invoice_document_type` adds the GST scheme to `businesses`, and the title and scheme to `sales`. No row is rewritten. There are no new permissions. On a database with 2,175 rows in 48 tables, a checksum of every existing column was the same before and after.

### Together with PR #46

Decided by the maintainer on 2026-12-29: this branch is merged first, and PR #46 is adapted to it and tested again before its own merge. PR #46 is on hold until then. It adds the same profile fields with the same names and rules, and `business_bank_details` as one row that is overwritten. Then, in PR #46:

- Remove the three columns of `businesses` and the table `business_bank_details` from its migration `20261229000000_party_and_business_details`, which would otherwise fail.
- Keep the version of this branch for `bank-details.service.ts`, the bank details screens and the schema.
- Decide the title from the GST rate of each line, which users can change there. A line without GST then counts as exempt. The checks of the GSTIN and the GST scheme at confirmation stay as they are here.
- Replace its plain print of sales bills with this invoice. Its print of purchase bills and forms is not affected.

## Known limitations

- **PDF for WhatsApp:** still only Latin letters. The printed invoice shows every script, such as Gujarati.
- **Page numbers** in the margin need a browser that supports them, such as Chrome or Edge from version 131. Others print the invoice without them.
- **Purchase bills** have no print layout. They do not record the address and GSTIN of the business.
- **Damaged JPEG images** are found if a part is missing or the structure is broken. Wrong pixels in a complete file are not, as in every viewer. The user is therefore asked to scan the image before saving it.

## To confirm

With an accountant, before the invoices are used for GST. **Shop ERP does not make a business compliant by itself**, and the rules were read in a consolidation of June 2021 that CBIC publishes.

- **Goods with a rate of 0** count as exempt supplies. That is meant for nil-rated and exempt goods sold within India. Exports are not covered.
- **Taxable and exempt goods for a registered customer** in one sale become a tax invoice. Rule 46A allows a joint document for unregistered customers only, so two sales may be needed.
- **HSN codes:** how many digits this business has to state. A missing code gives a warning, a short one does not.
- **Copies** such as "Original for recipient" are not printed. E-invoices with an IRN do not exist.
- **Sales below 200 rupees** get an invoice of their own, like every sale. There is no consolidated daily invoice.

From the business: the wording of the **terms and conditions**. They are not shown until then.
