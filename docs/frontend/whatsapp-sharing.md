# Sharing on WhatsApp

Bills and the GST summary can be shared on WhatsApp. The user checks the recipient, the file and the message, and sends it in WhatsApp. Shop ERP sends nothing itself, uses no WhatsApp API, and cannot know whether a message was sent, so it never says so.

| Where | File | Recipient | Permissions |
| --- | --- | --- | --- |
| List of sales bills, confirmed bills only | PDF | Phone number of the customer | `sales:view`, `customers:view` |
| List of purchase bills, confirmed bills only | PDF | Phone number of the supplier | `purchases:view`, `suppliers:view`, `inventory:view-cost` |
| GST summary | The CSV that "Download CSV" gives | Entered each time, not saved | Those of the [report](admin-settings-reports.md#screens-and-permissions) |

## Two ways

- **Share on WhatsApp** is the main button. It hands the file and the message to the share menu of the device, where the user chooses WhatsApp and the chat. It is only offered if the browser says that it can share the file. No app can be told the recipient this way, so it needs no number, and the dialog shows the saved one only to help choose the chat. The app that receives the file may ignore the message: WhatsApp on a phone took only the PDF in a test on 29 December 2026. So the message is also copied, and the dialog says to paste it.
- **Download and open WhatsApp** is the second button below it, and the main button where files cannot be shared. It needs a mobile number. It saves the file and opens the chat with the message typed in. A WhatsApp link cannot carry a file, so the user attaches it. If the browser blocks the new tab, the dialog shows a link.

A browser can offer to share a file and still refuse its type. Then the dialog shows the download.

The message can be changed for this one time, and copied. A PDF can be previewed; some phones download it instead.

## Phone numbers

`whatsAppNumber` in `frontend/src/lib/whatsapp.ts` adds 91 to Indian mobile numbers that do not have it. Numbers of other countries need `+` and their code. If the first number of a customer or supplier cannot be used, the alternate one is. After a leading 0, only numbers that start with 9 count as mobile numbers, because 079 26580000 is a landline in Ahmedabad and looks like one. Otherwise only sharing the file is possible, and the dialog leads to the customer or supplier, for users who may change them.

## The PDF

`frontend/src/lib/bill-pdf.ts` makes it in the browser with jsPDF, which is only loaded when a bill is shared. It is stored nowhere.

- It repeats the amounts, names and addresses that the API recorded with the bill, and calculates nothing.
- The bill and the phone number are read again when the dialog opens. A bill that is no longer confirmed is not shared.
- The notes of a bill are left out, because they can be meant for the shop only.
- A sales bill has the content of the [printed invoice](../modules/business-profile-and-invoice.md#invoice), with the bank details and the payment QR code. If the image cannot be put into a PDF, the dialog says so and suggests printing.

## Security

Everything comes from the existing endpoints, which check the permissions and the business for each request. The bank details come from `GET /sales/:id/bank-details`. There is no stored copy and no public address of a file. The message and the number go to WhatsApp only when the user presses a button.

## Known limitations

- **Only Latin letters.** A bill with, for example, a Gujarati name gives a message instead of a PDF with wrong letters.
- **GSTR-1, purchase GST for the accountant, Excel and JSON** do not exist in Shop ERP yet, so they cannot be shared. The dialog takes any file, so such an export only needs `ShareExportDialog`.
- A purchase bill does not record the address and GSTIN of the business, so its PDF has only the name.
