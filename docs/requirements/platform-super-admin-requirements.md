# Platform Super Admin: Requirements

**Status: Proposed (2026-12-28). Nothing here is implemented. Only the decisions [listed as decided](../architecture/platform-super-admin-architecture.md#decided) are approved.**

How it would be built: [architecture](../architecture/platform-super-admin-architecture.md), [security](../architecture/platform-super-admin-security-design.md), [database](../architecture/platform-super-admin-database-design.md), [API](../architecture/platform-super-admin-api-design.md), [screens](../frontend/platform-super-admin-ui-design.md) and [roadmap](../platform-super-admin-implementation-roadmap.md). [Testing and CI](../platform-super-admin-testing.md).

## Purpose

Let the operators of Shop ERP manage the platform: the businesses on it, their first owners and the platform accounts, without access to what the businesses record.

## Actors

| Actor | Works in | Can |
| --- | --- | --- |
| `PLATFORM_SUPER_ADMIN` | Platform Portal | Manage businesses, initial owners and platform administrators. Sees no business records |
| `BUSINESS_OWNER` | Business Portal | As today. Would also approve and revoke support access |
| `BUSINESS_ADMIN`, `STAFF` | Business Portal | As today. No platform access |
| Server operator | The server | Bootstrap and recover platform administrators |

## Releases

- **MVP**: what is needed to run several businesses safely.
- **Phase 2**: controlled support access and monitoring.
- **Future**: subscriptions and plans. SaaS billing is [out of scope](business-requirements.md#out-of-scope) of the first release of the product.

## Functional requirements

| ID | Requirement | Release |
| --- | --- | --- |
| PF-01 | Sign in to a separate portal with email, password and a second factor; sign out; end all sessions; change password | MVP |
| PF-02 | Create the first administrator by a server command that issues a one-time setup link, only when none has ever been set up; a separate command recovers | MVP |
| PF-03 | Dashboard: businesses in total, active, inactive and suspended; users in total and enabled; platform administrators; recent platform activity; health summary | MVP |
| PF-04 | List, search and filter businesses by name, code, status and creation date | MVP |
| PF-05 | View a business: profile, status, creation date and owners with account status | MVP |
| PF-06 | Create a business with its initial owner and defaults, all or nothing | MVP |
| PF-07 | Suspend a business with a reason, and lift the suspension | MVP |
| PF-08 | Reactivate a business that its owner deactivated, on the owner's request, with a reason | MVP |
| PF-09 | Invite an owner of a not yet activated business, and revoke the invitation; the owner sets the password | MVP |
| PF-10 | Disable and enable an owner's membership, keeping one owner who can sign in | MVP |
| PF-11 | Send invitations by email and verify the address; reset forgotten passwords by email | Invitations by email approved on 2026-12-31. Provider, delivery and password reset need approval ([OD-03](../architecture/platform-super-admin-architecture.md#open-decisions)) |
| PF-20 | Refuse manual invitation links outside an isolated test environment | MVP |
| PF-12 | Create, disable, enable, reset and unlock platform administrators; end their sessions; replace one's own authenticator | MVP |
| PF-13 | View and filter platform audit records | MVP |
| PF-14 | Request, approve, use and revoke [support access](#support-access) | Phase 2 |
| PF-15 | Monitoring page: API, database and deployed version | Phase 2 |
| PF-16 | Background job and Redis health, and application error overview | When those exist. Today there is no Redis, no job queue and no error store |
| PF-17 | Subscription plans, trials, expiry and plan changes | Future |
| PF-18 | Platform settings | Future. No setting is identified yet |
| PF-19 | Platform roles besides Super Admin | Future |

## Business lifecycle

```mermaid
stateDiagram-v2
    state "ACTIVE, awaiting owner" as WAIT
    [*] --> WAIT: platform creates
    WAIT --> ACTIVE: owner accepts invitation
    ACTIVE --> INACTIVE: owner deactivates
    INACTIVE --> ACTIVE: platform reactivates on request
    ACTIVE --> SUSPENDED: platform suspends
    INACTIVE --> SUSPENDED: platform suspends
    WAIT --> SUSPENDED: platform suspends
    SUSPENDED --> ACTIVE: platform lifts, if it was active
    SUSPENDED --> INACTIVE: platform lifts, if it was inactive
    SUSPENDED --> WAIT: platform lifts, if never activated
```

| Operation | Who | Rule |
| --- | --- | --- |
| Create | Platform | With its first owner and defaults; awaiting until that owner sets a password |
| Activate | The invited owner | Permanent. Lifting a suspension of a never-activated business returns it to awaiting |
| Deactivate (close) | The business's owner | As today, but existing sessions lose this business for good: after reopening, members sign in again |
| Reactivate | Platform, on the owner's request, with a reason | Changes the status only; gives nobody access |
| Suspend, lift | Platform, with a reason | Everyone is refused while suspended; data stays. Sessions from before or during it stay refused in this business after lifting: members sign in again. Signing in to the account, and their other businesses, are not affected |
| Disable, enable a member | The business, or the platform for an owner | The member's existing sessions lose this business for good. After enabling, the member signs in again. Other members and businesses are not affected |
| Owner with an existing account | Not in the MVP | Needs that person's acceptance (AD-23) |
| Delete | Not designed | |

A subscription that expires would suspend a business; it is Future and needs its own rules.

## Support access

1. The administrator selects a business, writes a reason, chooses areas and a duration.
2. An owner of that business approves or refuses it.
3. The administrator reads the approved areas, read-only, until it expires or is revoked.
4. Every request is recorded, and the owner can see the history.

There is no emergency override, and none of this is in the first release.

## Constraints

- Tenant isolation and the existing business roles and permissions do not change.
- No administrator sees or chooses another person's password.
- No plaintext credential is stored or logged.
- Money, stock and document rules are unaffected: the platform writes no business record.

## Success criteria

- A business user cannot use any platform endpoint.
- The platform portal and its database role give no way to the records of an activated business; in Phase 2, only an approved, unexpired grant does.
- No real business uses a manual setup link.
- A new business created from the portal can be used by its owner without any SQL.
- Every platform change can be traced to a person, a time and, where required, a reason.

Testable security requirements and their acceptance criteria are in the [security design](../architecture/platform-super-admin-security-design.md#security-requirements).
