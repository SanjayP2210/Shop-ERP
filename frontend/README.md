# Shop ERP Frontend

React application for Shop ERP. It has sign-in, business selection, the dashboard, products, categories, brands, units, suppliers, customers, purchases, inventory, sales, dispatches, returns, accounting, cash and bank accounts, expenses, business settings, members, roles, reports and the audit log.

The rules behind it are in [Frontend architecture](../docs/architecture/frontend-architecture.md). How purchases and stock work is in [Purchase and inventory screens](../docs/modules/purchase-inventory-screens.md). Money is covered by [Accounting screens](../docs/modules/accounting-screens.md) and [Cash, bank and expense screens](../docs/frontend/cash-bank-expense-screens.md). The business, its members and the reports are in [Admin, settings and report screens](../docs/frontend/admin-settings-reports.md).

## Technology

React 19, Vite, TypeScript (strict), Tailwind CSS, shadcn/ui, React Router, TanStack Query, React Hook Form, Zod, decimal.js, Lucide icons, Vitest and Testing Library.

## Setup

You need Node.js 22.13 or later, and the [backend](../backend/README.md) running with a [first user](../backend/README.md#first-user). Then, from `frontend/`:

```bash
npm install
npm run dev
```

Below Node.js 22.18, npm warns about two development packages, `hashery` and `hookified`. Everything works on 22.17.

Open http://localhost:5173 and sign in.

### Environment variables

The defaults work with a backend on port 3000. To change one, copy `.env.example` to `.env.local`.

| Variable            | Default                 | Purpose                                                                                                                                                                        |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | `/api/v1`               | Path of the API. It must be on the same origin, or [sign-in is refused](../docs/architecture/authentication.md#rules-for-clients). Built into the application, so it is public |
| `API_PROXY_TARGET`  | `http://localhost:3000` | Where the development server and the preview forward `/api` to                                                                                                                 |

In production, one web server must serve both `dist/` and `/api`, and answer unknown paths with `index.html`.

## Commands

| Command                                  | Purpose                                                |
| ---------------------------------------- | ------------------------------------------------------ |
| `npm run dev`                            | Development server                                     |
| `npm run build`                          | Type check of `src/` and production build into `dist/` |
| `npm run preview`                        | Serve the production build locally                     |
| `npm test`, `npm run test:watch`         | Tests                                                  |
| `npm run typecheck`                      | Type check, including tests                            |
| `npm run lint`                           | ESLint                                                 |
| `npm run format`, `npm run format:check` | Prettier                                               |

Run some of the tests with `npx vitest run test/products.test.tsx`. They need no backend: `test/support/api.ts` replaces `fetch`, and `openAs` opens the whole application on a page for a user with given permissions.

On Windows, if every test file fails with "failed to find the current suite", the current folder starts with a small drive letter. Change to it with a capital one, for example `cd C:\path\to\frontend`.

## Structure

```text
src/
├── app/          # Routes, providers, error pages
├── layouts/      # Sidebar, header, global search
├── features/     # accounting, administration, auth, business, cash-bank, catalog, customers, dashboard, expenses, inventory, ledger, members, parties, purchases, reports, sales, suppliers
├── components/
│   ├── ui/       # shadcn/ui, added with its CLI
│   └── shared/   # Tables, forms, dialogs and states that all modules use
└── lib/          # API client, session, permissions, formatting, validation
test/
```

## API integration

- `lib/api-client.ts` sends requests and turns every failure into an `ApiError` with the `code` and field errors of the API.
- `api` in `lib/session.ts` signs requests in. Features use only this.
- Every answer is checked against a Zod schema.
- `createResource` in `lib/resource.ts` has the queries and mutations of master data. Saving a record reloads each list that shows it.
- `createDocuments` in `lib/documents.ts` has those of documents, which are drafted and then confirmed. Creating and confirming send an `Idempotency-Key`.
- `useRecord` and `useReversal` in the same file have those of money, which is recorded at once and never edited. Recording it sends an `Idempotency-Key`, and nothing is retried.
- `getWholeList` in `lib/whole-list.ts` reads every page of a list, for what the API cannot add up, search or filter itself. It returns all records or none.
- Lists keep page, search, sorting and filters in the URL.
- Amounts and quantities are decimal strings from the API to the screen. Sums use decimal.js.

| Screens                            | Endpoints under `/api/v1`                                                                                                                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in, business selection        | `auth/login`, `auth/refresh`, `auth/logout`, `auth/me`, `auth/select-business`                                                                                                                     |
| Products                           | `products`                                                                                                                                                                                         |
| Categories, brands, units          | `product-categories`, `brands`, `units`                                                                                                                                                            |
| Suppliers, customers               | `suppliers`, `customers`                                                                                                                                                                           |
| Purchases, inventory               | See [Purchase and inventory screens](../docs/modules/purchase-inventory-screens.md#api-integration)                                                                                                |
| Sales, dispatches, returns, ledger | See [Sales and dispatch screens](../docs/modules/sales-dispatch-screens.md#api-integration)                                                                                                        |
| Accounting and ledgers             | See [Accounting screens](../docs/modules/accounting-screens.md#api-integration)                                                                                                                    |
| Cash, bank and expenses            | See [Cash, bank and expense screens](../docs/frontend/cash-bank-expense-screens.md#api-integration)                                                                                                |
| Business, members, roles, reports  | See [Admin, settings and report screens](../docs/frontend/admin-settings-reports.md#api-integration)                                                                                               |
| Dashboard                          | The lists above, `sales`, `purchase-bills`, `payments`, `outstanding/customers`, `outstanding/suppliers`, `inventory/stock-status`, `inventory/low-stock`, `inventory/expiry`, `business/settings` |

## Sign-in and permissions

- The access token is only in memory. The refresh token is in an `HttpOnly` cookie that scripts cannot read. Nothing about the session is in the storage of the browser.
- After loading the page, the application calls `refresh`. When a request finds the access token expired, it is refreshed once and the request repeated.
- If another tab has selected another business, the request is not repeated, and the page starts again for the new business.
- All cached data is dropped when the user or business changes.
- Routes, navigation and buttons follow the permissions that the API returns for the selected business, never the name of a role. This is only convenience: the API decides about every request.
- A new permission code goes into `lib/permissions.ts`. A test compares the codes with the [catalogue](../backend/src/modules/access/permission-catalogue.ts) of the backend.

## Navigation

`layouts/navigation.ts` has every item, with the permissions that its page needs.

- The main menu comes first: 11 numbered items for everyday work, in the order that the shop asked for. The other pages follow in their sections, and no page is listed twice.
- A number belongs to its item. A user who may not see an item sees a gap, so that number 9 is Stock for everybody.
- "Counter Sell" opens the [counter sale](../docs/modules/business-owner-requirements.md#sales). Bills for debtors who are chosen from the list start at "Sale Bill".
- The most specific item is marked as current, so a page is under one item only.
- An item whose page has another name keeps that name as `pageName`, and the search finds both.

## Demo data

There is none. Every figure comes from the API, and a figure that cannot be loaded shows an error. A module without screens would be marked as coming soon in the navigation; there is none at present.

## What the API does not offer

For purchases and inventory, see [their limitations](../docs/modules/purchase-inventory-screens.md#known-limitations). For sales, dispatches and returns, see [theirs](../docs/modules/sales-dispatch-screens.md#known-limitations). For money, see [accounting](../docs/modules/accounting-screens.md#known-limitations) and [cash, bank and expenses](../docs/frontend/cash-bank-expense-screens.md#known-limitations). For the business, its members and the reports, see [theirs](../docs/frontend/admin-settings-reports.md#known-limitations).

| Missing                                                          | What the application does                                                                                                                                                                                         |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Totals for the dashboard                                         | Adds up today's sales, today's purchases and the outstanding amounts from their lists, 100 records per request and at most 2,000 records. Beyond that it shows "At least". An endpoint for totals would be faster |
| Search across modules                                            | The global search opens pages, or searches the list of products, customers or suppliers                                                                                                                           |
| Notifications                                                    | The button says that they are coming soon                                                                                                                                                                         |
| Resetting a password                                             | Sign-in refers to the owner of the business                                                                                                                                                                       |
| The time zone of the business, for users without `settings:view` | "Today" on their dashboard is the date of their device                                                                                                                                                            |
| Protection against two users who change the same record at once  | Forms load the record again when they open, and send only changed fields. For a shipping address, the API takes the whole list, so the last user who saves wins                                                   |

Amounts are shown in rupees, the only currency of the application so far.
