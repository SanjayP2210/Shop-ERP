# Platform Admin Portal: Screen Design

**Status: Proposed (2026-12-28). No screen exists.** Data comes from the [API design](../architecture/platform-super-admin-api-design.md).

## Separation from the Business Portal

- Own host, entry point, routes, session, query cache and navigation. No business selector and no link between the portals.
- Same component library and patterns (React Router, TanStack Query, React Hook Form, Zod, `components/ui` and `components/shared`).
- Visibly different: a "Platform administration" header, its own accent colour and the environment name (for example "Staging").
- The portal never imports business features, except read-only views reused for support access.

Navigation: Dashboard, Businesses, Platform Users, Audit Logs; later Support Access, Monitoring, Subscriptions, Settings. The account menu holds Profile, Security and Sign out.

## States used on every page

| State | Behaviour |
| --- | --- |
| Loading | Skeleton of the table or card; buttons disabled while a change is sent |
| Error | Message, request ID and Retry. `403` shows the forbidden state; `401` returns to sign-in |
| Empty | Says why, and offers the next action if permitted |
| Step-up | A dialog asks for a code and repeats the action |

## Pages

| Page | Purpose and data | Components and actions | Permission | Empty state | Confirmation | Release |
| --- | --- | --- | --- | --- | --- | --- |
| Login | Sign in | Email, password, code; recovery code link | Public | | | MVP |
| Set up account | From a setup link | QR code, new password, code, recovery codes once | Public | Invalid or used link | "I saved the codes" | MVP |
| Replace authenticator | From security settings, and required after a recovery-code sign-in | Password, current code unless restricted, new QR code, new code, recovery codes; ten minute limit; signs out afterwards | Signed in | | Old codes stop working | MVP |
| Dashboard | Counts, recent activity, health | Stat cards linking to filtered lists | `dashboard:view` | No business yet: "Create business" | | MVP |
| Businesses | Name, code, status (with "Awaiting owner"), created | Search, status and date filters, table, Create | `businesses:view`, `create` | No match, or none yet | Create: review dialog; the invitation is sent. Only a test environment shows a link, marked as test only | MVP |
| Business details | Profile, status, dates, owners, member count; platform history with `audit-logs:view` | Suspend, lift or reactivate; owner actions | `businesses:view` and the action's permission | Awaiting owner: the open invitation | Suspend and lift: reason, consequence, business code typed | MVP |
| Business owners (tab of details) | Name, email, verified, membership and account status, password set | Disable, enable; before activation also add, invite, revoke | `owners:*` | No owner | Reason; after activation the invite actions are absent | MVP |
| Platform users | Administrators, status, lock | Create, disable, enable, reset, unlock, end sessions | `users:view`, `manage` | Only you | Reason for each; own row has no actions | MVP |
| Platform audit logs | Time, actor, action, business, outcome; detail with before and after | Filters, table, comparison view | `audit-logs:view` | No entry matches | | MVP |
| My profile | Own name, email, role | Read-only | Signed in | | | MVP |
| Security settings | Password, recovery codes, sessions | Change password, new codes, sign out everywhere | Signed in | | New codes replace the old | MVP |
| Support access | Own and all grants with time left; open a grant to read | Request form, cancel, revoke, read-only views under a permanent banner with business, reason and countdown | `support-access:*` | No grant | Request: reason and areas; revoke: reason | Phase 2 |
| System monitoring | API, database, version; jobs and Redis "not in use" | Cards, refresh | `monitoring:view` | | | Phase 2 |
| Subscriptions and plans | Not designed beyond a placeholder in this document | | `subscriptions:*` | | | Future. No menu item until it works |
| Platform settings | No setting is identified yet | | | | | Future. No menu item until it works |

Permission codes are written without the `platform:` prefix.

## Business Portal additions

| Screen | Detail | Release |
| --- | --- | --- |
| Accept invitation | New password from an owner's invitation; then sign in | MVP |
| Suspended business | A clear message instead of an empty business list. Needs the API to say why, without the platform's internal reason | MVP, to be specified in Task E |
| Audit log labels | Readable names for `platform.*` actions, actor "Platform operator" | MVP |
| Support access | Owners see requests, approve, refuse, revoke and read the history | Phase 2 |

## Accessibility and safety

- Keyboard reachable, labelled fields, status shown by text and not colour alone.
- Setup links and recovery codes are never stored in the browser and never shown twice.
- Destructive actions are never the default button.
