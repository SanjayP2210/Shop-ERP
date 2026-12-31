# UX audit

State of the frontend on `main` at `ebff64d` (2026-12-29), before the redesign. Checked in the code and in a browser at 1440 and 1280 pixels, with fictional data on a throwaway database.

## Structure

| Part | Where |
| --- | --- |
| Routes, with their permissions | `frontend/src/app/routes.tsx` |
| Sidebar, header, search | `frontend/src/layouts/` |
| Pages, one folder per module | `frontend/src/features/` |
| Tables, forms, dialogs, states | `frontend/src/components/shared/` |
| shadcn/ui primitives | `frontend/src/components/ui/` |
| Theme | `frontend/src/index.css` |

Every list already used `ResourceList` and `DataTable`, every heading `PageHeader`, and every long form `FormPage`. The redesign therefore changes these instead of each page.

## Problems found

| Problem | Evidence |
| --- | --- |
| Too much in the menu | 53 items in nine sections, all open at once. The menu was about three screens high |
| Names hard to understand | "Masters", "Product Master", "Reports Menu", "Counter Sell" for a new bill |
| Menu and page names differ | "Sale Bill" opened "Sales bills", "Stock" opened "Stock list" |
| Pages look alike | A grey heading, a row of filters and a table, with nothing to say where one is |
| The dashboard informs but does not guide | No actions, and four of its eight figures are counts of records |
| Search finds little | It opened pages, or passed text to three lists |
| The bell led nowhere | "Coming soon" |
| Small supporting text | 12 px in tables and hints |
| Sales bill entry | The total was below the products and the notes |
| Product page | Nothing about its stock, sales or purchases |

## Kept as it was

Routes and their permissions, every filter, sorting and paging in the address, unsaved-change protection, idempotency keys, the draft and confirm steps, all calculations, and hiding costs without `inventory:view-cost`.

## Risks

- **Menu order.** The numbered main menu of Stage 7 (PR #45) was asked for by the shop. This redesign replaces it with groups. Confirm with the business owner.
- **PR #46** renames customers and suppliers to debtors and creditors and adds a counter sale page. It changes many of the same files, and the two have to be merged by hand: `layouts/navigation.ts` no longer exists, and its changes belong in `navigation/pages.ts`.
- **Tests** that looked for menu names or the positions of filters had to follow.

## Open questions

- Is "Outstanding" or "Dues" the word of the shop? Both are found by the search.
- Should purchases and sales be called bills or invoices? "Bills" is kept, as the business owner uses it.
- Is there a due date? The API has none, so nothing is called overdue.
