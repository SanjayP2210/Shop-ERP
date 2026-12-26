# Frontend Architecture

React 19, Vite, TypeScript (strict), Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form and Zod (Accepted). Status labels are defined in [System Architecture](system-architecture.md#status-labels).

Setup, commands and what is implemented are in the [frontend README](../../frontend/README.md).

The frontend presents data and collects input. The backend owns business rules, authorization, totals, stock and ledger effects.

## Folder structure

The frontend is in `frontend/`, beside the backend (AD-12). Paths below are relative to it.

```text
src/
├── app/                  # Composition: providers, routes, error pages
├── layouts/              # Page shells (signed-out, signed-in with navigation)
├── features/             # One folder per business area
│   └── <feature>/
│       ├── api.ts        # Response schemas, query and mutation hooks
│       ├── schemas.ts    # Form schemas, if they are not in api.ts
│       ├── *-page.tsx    # Route-level screens
│       └── index.ts      # The only entry point other code may import
├── components/
│   ├── ui/               # shadcn/ui primitives
│   └── shared/           # App-level building blocks (data table, page header, money input)
└── lib/                  # API client, auth session, formatting, utilities
```

Feature folders mirror backend modules where there is a screen for them. They are created when the feature is built, not in advance.

Dependency direction: `app` → `features` → `components` and `lib`. Shared code never imports a feature. A feature imports another only through its `index.ts`. ESLint enforces both. `parties` holds what suppliers and customers share, as in the backend.

## Routing, pages and layouts

- React Router (Accepted, brief of the frontend foundation), with its data router.
- Pages compose feature components and read route parameters. They hold no business logic.
- Routes are lazy-loaded per feature.
- List filters, sorting and page number live in the URL.

## Shared UI

- `components/ui` holds shadcn/ui primitives with styling changes only.
- `components/shared` holds patterns reused by two or more features. Do not add one before the second use.
- Forms and dialogs are keyboard-accessible, since billing screens are keyboard heavy. Hardware, printing and language needs are Pending confirmation.
- The business name, logo and similar details come from company settings, never from code.

## API service layer

- One API client in `lib/` wraps `fetch`: base path `/api/v1`, access token, `X-CSRF-Protection`, error normalization and a single refresh-and-retry on `401`. Creating and confirming a document also sends an `Idempotency-Key`.
- The `api.ts` files of features are the only callers of the client. Components never call `fetch`.
- Responses are validated with Zod at this boundary.
- Money and quantities stay as decimal strings. They are never converted with `Number()` or `parseFloat()`.

## Server state: TanStack Query

- All server data lives in the query cache and is not copied into other stores.
- `createResource` in `lib/resource.ts` gives master data its hooks and query keys. Every key starts with the path of its list, so saving a record refreshes everything that shows it.
- `createDocuments` in `lib/documents.ts` does the same for documents, which are drafted and then confirmed. It names the other lists that a confirmation changes, and keeps the idempotency key of a request until it has succeeded.
- Mutations invalidate affected keys. A sale confirmation, for example, invalidates sales, stock and customer balance queries.
- No optimistic updates for financial or stock actions; show the server result.
- Mutations are not retried automatically. A user retry of the same submission reuses its idempotency key.
- The cache is cleared on sign-out and on any change of business.

## Client state

Component state and URL first; a small store in `lib/session.ts` for the session, read with `useSyncExternalStore`. No global state library: server state is in TanStack Query, and nothing else is global. The brief of the frontend foundation allows Redux Toolkit where it is needed; so far it is not.

## Forms and validation

- React Hook Form with a Zod schema per form.
- Client validation is for usability only; the backend validates everything again.
- An existing record is saved with only the fields that were changed.
- Server `errors` are mapped onto form fields; other errors show at form level.
- Submit buttons are disabled while pending. This helps users but is not the duplicate protection, which is server-side.
- Running totals shown while editing are previews using decimal arithmetic (`decimal.js`). The server's totals are authoritative.
- Form rules repeat those of the backend DTOs in `lib/validation.ts`. The two packages share no code; a test compares the permission codes.

## Authentication state and route protection

- `lib/session.ts` exposes the signed-in user, business and permissions loaded from the API.
- The access token is held in memory only, never in `localStorage`. On reload the app calls refresh using the HttpOnly cookie. See [Security](security-architecture.md#authentication-and-sessions).
- Concurrent `401` responses share one refresh request.
- A protected layout redirects signed-out users to sign-in, then back to the requested page.
- Permission checks hide unavailable routes and actions. They are a convenience; the API enforces authorization.

## Errors, loading and empty states

| Case | Behaviour |
| --- | --- |
| Rendering error | Error boundary per route with a retry action |
| Query failure | Inline error with retry; no blank screens |
| Mutation failure | Form or toast message; entered data is preserved |
| `401` | Refresh once, then sign out |
| `403` | "Not permitted" state |
| `404` | "Not found" page |
| `409` | Explain the conflict and reload current data |
| First load | Skeleton matching the final layout |
| Refetch | Keep current data and show a subtle indicator |
| Empty list | Explain and offer the next action; distinguish "no data" from "no match" |

Error messages shown to users come from the API `message` or a mapping of `code`, with the `requestId` available for support.

## Tooling

Chosen for the frontend foundation and approved by the project maintainer (AD-79):

| Choice | Reason |
| --- | --- |
| Vitest, Testing Library and jsdom for tests | Vitest uses the configuration of Vite. The backend keeps Jest |
| `fetch` instead of Axios | The browser has it, and the client needs little more than the refresh of the session |
| No Redux Toolkit yet | See [client state](#client-state) |
