# Navigation architecture

`frontend/src/navigation/pages.ts` is the one list of pages. The menu, the breadcrumbs, the page icons, the search, the favourites and the recent pages all read it. `actions.ts` lists what a user can start. A test opens every page and compares its heading with its name in the menu.

## Menu

| Section | Groups |
| --- | --- |
| Overview | Dashboard, Recently visited |
| Business operations | Sales, Purchases, Debtors, Creditors |
| Products and inventory | Products & catalogue, Inventory |
| Financial management | Accounting, Cash & bank, Expenses |
| Reporting | Reports |
| Administration | Business setup, Team & permissions, Audit log |

- Only the group of the open page is open, and one more that the user looks into. Opening a page closes the rest.
- Collapsed, each group is an icon with its pages in a menu beside it. Below 1024 px the menu is a drawer.
- A group or page without permission is left out. This is convenience: the API decides.

## Names

| Before | After |
| --- | --- |
| Counter Sell | Counter sale (found by "counter sell") |
| Sale Bill | Sales bills |
| Purchase Bill | Purchase bills |
| Product Master | Products |
| Masters | Products & catalogue, Debtors, Creditors |
| Debtors, Creditors | Debtor list, Creditor list |
| Stock | Available stock |
| Stock Movements | Stock history |
| Transfers, Adjustments | Account transfers, Account adjustments |
| Reports Menu | All reports |

Debtor and Creditor are the names of PR #46; the search still finds the pages by "customer" and "supplier". Accounting and tax terms are unchanged. Web addresses are unchanged.

## Favourites and recent pages

- A star beside a heading, or in an open group, puts a page at the top of the menu.
- "Recently visited" keeps the last six pages.
- Both are kept in the browser, per user and business. Only paths of the menu are stored: the page of a record counts as its list, so no ID, name or search gets into storage.
- A stored path that the user may not open is not shown.
- They do not follow the user to another device. That would need an endpoint and a table.

## Search (Ctrl K or ⌘ K)

Finds pages, actions, and up to four each of products (with available stock), debtors, creditors, sales bills and purchase bills. It asks the list endpoints of the modules, only those the user may see, so tenant isolation and authorization are those of the lists. Recent searches last until the page is closed. No backend change.
