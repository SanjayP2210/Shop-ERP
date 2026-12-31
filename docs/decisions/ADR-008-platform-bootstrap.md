# ADR-008: Platform administrator bootstrap and recovery

## Status

**Approved** by the maintainer on 2026-12-31. Implemented, with the [differences](#revisions) of that date. How to use it: [runbook](../deployment/staging-runbook.md#platform-administrators).

## Context

No endpoint creates the first user of an installation; the [staging runbook](../deployment/staging-runbook.md) does it with SQL. The first platform administrator cannot be created by another one. The `api` image holds only the built application: operator scripts run from the `migrate` image.

## Decision

The server command creates a **pending** account and a one-time setup link. The person chooses the password on the page that it opens. No command ever handles a password, and no session exists before.

### Commands

| Command | Inputs | Does |
| --- | --- | --- |
| `npm run platform:bootstrap-admin` | `--site`, `--email`, `--name`, `--operator` | Creates the first administrator, or issues a new link for that same pending one |
| `npm run platform:recover-admin` | `--site`, `--email`, `--operator`, `--reason` | Resets an administrator: password and sessions are gone, and a link is issued |
| The same with `--new --name` | The same | Creates one more, for when nobody who can sign in is left |
| The same with `--cancel-pending` | `--email`, `--operator`, `--reason` | Closes an account that nobody has set up, for example because of a mistyped address |

On the server, `./staging.sh platform-admin` runs them and supplies `--site`. There is no command to unlock an account: a lock ends by itself after at most 15 minutes, and a reset removes it.

### Who may run them

Whoever can start containers on the server. The command cannot authenticate the person: the operator name is what they typed. It connects as the platform database role, never as the schema owner, and refuses to print a link anywhere but to a terminal.

On staging they run in a one-off `platform-admin` service on the `migrate` image, which gets only `PLATFORM_DATABASE_URL` and has **log driver `none`**, so that the printed link is not stored.

### Checks

- Bootstrap: no administrator has ever completed setup, and no pending one has another email. A transaction-level advisory lock stops two runs from both passing. A refusal is audited.
- Recovery: a reason is given.

### Setup token

| Stage | Rule |
| --- | --- |
| Creation | 256 random bits; only its SHA-256 is stored; 30 minutes |
| Delivery | Printed once to the terminal as a link. Never written to a file or log |
| Use | `POST /platform/auth/setup` takes the token and the password. Rate limited |
| End | Deleted on success. A new token replaces the old one. Expired tokens are refused |

### Failure handling

| Case | Result |
| --- | --- |
| The command fails | Nothing is saved: account, token and audit record are one transaction |
| Link lost or expired | Run bootstrap again with the same email: a new link |
| Wrong email | `recover-admin --cancel-pending`, then bootstrap again |
| Password refused | The token stays until it expires; attempts are limited |
| Someone else used the link | The intended person finds it used. `recover-admin` for that account, and review the audit log |

### Audit events

`platform.bootstrap.create`, `platform.bootstrap.reissue`, `platform.bootstrap.refused`, `platform.recovery.reset`, `platform.recovery.create`, `platform.recovery.cancel`, `platform.setup.complete`, `platform.setup.refused`; actor `OPERATOR` for commands.

### Operating instructions

1. Enable the platform once: `./staging.sh enable-platform`.
2. Run bootstrap and open the link at once, on the person's own device.
3. Set the password and sign in.
4. Check the audit log for the events.

### Recovery

`recover-admin` deletes the password and any setup token of the account, ends its sessions, sets it to pending and issues a link. Use it only when no other administrator can act. Who may, and who is told, is [OD-14](../architecture/platform-super-admin-architecture.md#open-decisions).

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Password on the terminal | No link to protect. But the person must be at the server, and the password passes through the operator's terminal |
| Manual SQL | No password rules, no second factor, no reliable record. Rejected |
| Credentials in environment variables | Stored in files and process listings. Rejected |
| A public first-run page | An exposed endpoint that creates the most privileged account. Rejected |
| Seed script | Runs at every release. Rejected |

## Advantages

- No public registration, and the person alone chooses the password.
- Cannot create a second first administrator.

## Disadvantages

- The link is a secret for up to 30 minutes, visible to whoever watches the terminal.

## Consequences

- Until the portal manages administrators (R-G), every administrator comes from these commands.

## Open questions

- [OD-14](../architecture/platform-super-admin-architecture.md#open-decisions).

## Revisions

| Date | Change |
| --- | --- |
| 2026-12-28 | First version: password and TOTP typed on the terminal |
| 2026-12-28 | Task 1.1: replaced by a pending account with a setup token; recovery and unlock commands specified |
| 2026-12-28 | Task 1.2: open risk NF-10 noted |
| 2026-12-31 | Approved and implemented. No authenticator to enrol. The site is an argument instead of a host name typed at a prompt; no `unlock-admin` |
