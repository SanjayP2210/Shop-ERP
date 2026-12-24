# Development Rules

Detailed standards that support the mandatory rules in [CLAUDE.md](../CLAUDE.md). Those rules are not repeated here.

## Coding conventions

| Item | Convention |
| --- | --- |
| Files and folders | `kebab-case` |
| Classes, types, React components | `PascalCase` |
| Variables and functions | `camelCase` |
| Constants | `UPPER_SNAKE_CASE` |

- Do not use `any` without a comment explaining why.
- Organize code by business module or feature, not only by technical type.
- A module uses another module only through its exported interface.
- Comments explain why, not what.

## Git branching strategy

- `main` is the integration branch and changes only through pull requests.
- Name branches `<prefix>/<short-kebab-description>`, for example `docs/project-governance`.
- One branch per task. Do not reuse a branch for another task.
- Before branching, confirm the working tree is clean and fetch the remote.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>: <imperative summary>`.

- Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`.
- Commits on a `feature/` branch use the `feat` type.
- Keep each commit to one logical change.

## Pull requests

- One task per pull request, targeting `main`.
- Describe what changed, why, and how it was verified.
- Link the task ID from [PROJECT_STATUS.md](PROJECT_STATUS.md).
- All available checks must pass before merge.
- Merging requires explicit approval.

## Testing standards

- Unit tests cover business logic in services.
- Integration tests cover API endpoints and database behavior against PostgreSQL.
- Money, stock movements, authorization and tenant isolation require tests, including failure cases.
- Test concurrent operations wherever overselling or double allocation is possible.
- A bug fix includes a test that fails without the fix.
- Tests are independent and use no production data.

## Error handling

- Return one error response structure across the API, with a stable error code, a readable message and field errors where relevant.
- Use HTTP status codes correctly.
- Never expose stack traces, SQL or internal details to clients.
- Do not silently swallow errors.
- Log server errors with a request identifier, without secrets or sensitive data.
- Make background jobs safe to retry.

## API standards

- Put the version in the path, for example `/api/v1`.
- Use plural, `kebab-case` resource names.
- Validate body, path and query input with DTOs; reject unknown fields.
- Paginate list endpoints.
- Exchange monetary values as decimal strings or integers, never floating-point numbers.
- Use ISO 8601 timestamps in UTC.

## Database migration standards

- Generate migrations with Prisma and commit them with the related code.
- Never edit a migration that has been applied to a shared environment; add a new one.
- Review the generated SQL, especially for dropped columns or tables.
- Plan and back up before any destructive production change.
- Tenant-owned tables carry the tenant key, with indexes and unique constraints scoped to it.

## Security standards

- Derive the tenant from the authenticated session on the server.
- Deny access by default and apply least privilege.
- Store passwords only as salted hashes from a suitable password-hashing algorithm.
- Keep secrets out of the repository. Commit only example environment files with no real values.
- Keep real customer and business data out of code, tests and logs.
- Review new dependencies and keep them patched.
- Use the [OWASP Top 10](https://owasp.org/www-project-top-ten/) as the review baseline.

## Code review checklist

- [ ] Change matches the task scope.
- [ ] Lint, type check and tests pass.
- [ ] Input is validated and authorization is enforced.
- [ ] Tenant data is isolated.
- [ ] Money and stock operations are precise, transactional and auditable.
- [ ] Schema changes have a reviewed migration.
- [ ] Errors are handled consistently.
- [ ] No secrets, debug code or placeholders.
- [ ] Documentation is updated.

## Documentation standards

- Keep each fact in one place and link to it.
- Update [PROJECT_STATUS.md](PROJECT_STATUS.md) with every task.
- Record significant technical decisions in [ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md).
- Document only commands and configuration that exist.
