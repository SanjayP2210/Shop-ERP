# Implementation summary

Branch `feature/ux-ui-redesign`. Frontend only: no API, schema, permission or calculation change, and no new dependency.

## What changed, and why

The reasons are the problems of the [audit](UX-AUDIT.md).

| Area | Change |
| --- | --- |
| Theme | New [tokens](DESIGN-SYSTEM.md), larger supporting text |
| Menu | [Grouped, collapsible](NAVIGATION-ARCHITECTURE.md), dark, with favourites and recent pages |
| Header | Command centre, "New" menu, and the bell lists what needs attention |
| Dashboard | Greeting, quick actions, money of today and outstanding, what needs attention, recent activity in tabs |
| Sales bills | Counts above the list, clearer amounts, rarer filters behind a button |
| Sales bill entry | Customer facts in one box, products in rows, total beside them and at the save button |
| Purchase bills, available stock | The same summary pattern |
| Products | Link to stock. The product page has stock now, recent sales and purchases |
| All other pages | New header with breadcrumbs and icon, list and form frames, clickable rows |

New components: `RowLink`, `Panel`, `SummaryFilters`, `Highlight`, `Tabs`, `Attention`, `CommandCentre`, `ProductPage`.

## Decisions

- Dashboard figures and counts come from the same list endpoints as the pages. Nothing is made up, and a failed one says so.
- "Needs attention" counts expired, low and near-expiry stock, drafts, dispatches and unpaid bills. Nothing is "overdue": documents have no due date.
- The dashboard follows permissions, not role names.
- A summary count asks a list for one record, so each card is one small request.

## Merge of PR #46

`main` at `ea67805` was merged into the branch on 2026-12-30. Its Debtor and Creditor names, counter sale page, GST rate and reason on each line, Print button and ledger lists are kept inside the redesigned layout.

## Testing

The figures and the browser check below are those of before the merge.

Run on 2026-12-30, on this branch: 761 frontend tests in 41 files, type check, lint, format check and production build all passed. The build warns about a large chunk. Backend tests were not run, as nothing in the backend changed.

In a browser with fictional data: every page of the menu, the create forms and one record of each list, as owner at 1440, 1280 and 820 px; dashboard, lists and the sales form at 390 px; tables at 1440, 1280, 1024, 820 and 390 px without horizontal overflow; dashboard, stock and sales form as staff.

`main` at `141efe9` (PR #44) was merged on 2026-12-31. Then 835 of 838 frontend tests passed in three parallel parts; the other 3 timed out under load, and their three files passed alone (53 of 53). Type check, lint, format check and production build passed. The browser check was not repeated.

## Known limitations

- No screen reader or automated accessibility audit, and no test with real users, so the targets "found in 5 seconds" are not measured.
- Favourites and recent pages stay in one browser.
- The search shows four records of each kind, and has no search of returns, receipts or expenses.
- Sales and purchase bills cannot be filtered to "today" from the summary; the dashboard figure does that.
- Dashboard sums still add up whole lists, as before.
- Purchase, receipt and expense forms keep their layout inside the new frame.

## Next steps

- Entry forms of purchases and payments in the layout of the sales form.
- An endpoint for dashboard totals and counts.
- Favourites kept on the server.
