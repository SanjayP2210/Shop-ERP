# ADR-008: Platform administrator bootstrap and recovery

## Status

**Proposed** (2026-12-28). Not implemented. No command of this ADR exists.

## Context

No endpoint creates the first user of an installation; the [staging runbook](../deployment/staging-runbook.md) does it with SQL. The first platform administrator cannot be created by another one. The `api` image holds only the built application: operator scripts run from the `migrate` image.

## Decision

- `npm run platform:bootstrap-admin` creates the first administrator, and `npm run platform:recover-admin` restores access. Both follow the style of `business:reactivate` and are run by a person with access to the server, from the `migrate` image.
- They run in a one-off `platform-admin` service on the `migrate` image. It and the API read `env/platform.env`: `PLATFORM_DATABASE_URL`, `PLATFORM_MFA_KEY` and `PLATFORM_HOST`. `configure` creates the file; existing installations add it by hand. The command does not use the owner connection.
- The password and the TOTP confirmation are read from the terminal without echo. Never from arguments, environment variables or files. The command refuses to run without a terminal.
- Bootstrap refuses if **any** platform administrator exists, whatever its status. A transaction-level advisory lock stops two runs from both succeeding.
- It asks for the name of the person running it and for the public host name of the installation, and refuses if the host name does not match the configured one.
- The administrator, the credential and the audit record are saved in one transaction.
- Nothing converts a business user into a platform administrator.

## Alternatives considered

| Alternative | Assessment |
| --- | --- |
| Manual SQL, as for the first owner | No password rules, no second factor, no reliable audit record. Rejected |
| Credentials in environment variables at first start | Secrets stay in files and process listings, and creation happens without a person. Rejected |
| A one-time setup web page | An exposed endpoint that creates the most privileged account. Rejected |
| Seed script | Seeds run at every release; a mistake could create accounts again. Rejected |

## Advantages

- Creating the account needs server access, which already controls the database.
- No credential is stored, printed or kept in the shell history.

## Disadvantages

- Recovery of the last administrator needs a person with server access.
- The TOTP secret is shown once on the operator's terminal to enrol the authenticator.

## Consequences

- The runbook gains a provisioning section when the command exists, and not before.

## Open questions

- Who is allowed to run recovery in production, and who is told?
