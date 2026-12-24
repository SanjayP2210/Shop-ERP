# Frontend Architecture

React 19, Vite, TypeScript (strict), Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form and Zod (Accepted). Status labels are defined in [System Architecture](system-architecture.md#status-labels).

The frontend presents data and collects input. The backend owns business rules, authorization, totals, stock and ledger effects.

## Folder structure

The location of the frontend within the repository is Pending (repository layout). Paths below are relative to the frontend root.

```text
src/
├── app/                  # Composition: providers, router, error boundary
├── layouts/              # Page shells (signed-out, signed-in with navigation)
├── features/             # One folder per business area
│   └── <feature>/
│       ├── api/          # Request functions, query keys, query and mutation hooks
│       ├── components/   # Components used only by this feature
│       ├── pages/        # Route-level screens
│       ├── schemas/      # Zod schemas and inferred types
│       └── index.ts      # The only entry point other code may import
├── components/
│   ├── ui/               # shadcn/ui primitives
│   └── shared/           # App-level building blocks (data table, page header, money input)
└── lib/                  # API client, auth session, formatting, utilities
```

Feature folders mirror backend modules where there is a screen for them. They are created when the feature is built, not in advance.

Dependency direction: `app` → `features` → `components` and `lib`. Shared code never imports a feature. A feature imports another only through its `index.ts`.

## Routing, pages and layouts

- A routing library is needed and is not in the confirmed stack. React Router is Proposed.
- Pages compose feature components and read route parameters. They hold no business logic.
- Routes are lazy-loaded per feature.
- List filters, sorting and page number live in the URL.

## Shared UI

- `components/ui` holds shadcn/ui primitives with styling changes only.
- `components/shared` holds patterns reused by two or more features. Do not add one before the second use.
- Forms and dialogs are keyboard-accessible, since billing screens are keyboard heavy. Hardware, printing and language needs are Pending confirmation.
- The business name, logo and similar details come from company settings, never from code.

## API service layer

- One API client in `lib/` wraps `fetch`: base path `/api/v1`, access token, `X-CSRF-Protection`, `Idempotency-Key`, error normalization and a single refresh-and-retry on `401`.
- Feature `api/` folders are the only callers of the client. Components never call `fetch`.
- Responses are validated with Zod at this boundary.
- Money and quantities stay as decimal strings. They are never converted with `Number()` or `parseFloat()`.

## Server state: TanStack Query

- All server data lives in the query cache and is not copied into other stores.
- Query keys come from a per-feature factory.
- Mutations invalidate affected keys. A sale confirmation, for example, invalidates sales, stock and customer balance queries.
- No optimistic updates for financial or stock actions; show the server result.
- Mutations are not retried automatically. A user retry of the same submission reuses its idempotency key.
- The cache is cleared on sign-out and on any change of business.

## Client state

Component state and URL first; React context for the session and theme. No global state library.

## Forms and validation

- React Hook Form with a Zod schema per form.
- Client validation is for usability only; the backend validates everything again.
- Server `fieldErrors` are mapped onto form fields; other errors show at form level.
- Submit buttons are disabled while pending. This helps users but is not the duplicate protection, which is server-side.
- Running totals shown while editing are previews using decimal arithmetic (`decimal.js`, Proposed). The server's totals are authoritative.
- Sharing schemas with the backend depends on the repository layout (Pending).

## Authentication state and route protection

- An auth context exposes the signed-in user, business and permissions loaded from the API.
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
