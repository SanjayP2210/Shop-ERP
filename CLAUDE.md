# CLAUDE.md

Permanent instructions for Claude Code on **ShopLedgix**, a web-based shop management ERP.

The software is named ShopLedgix. VD Surgical is the initial business using it; never hardcode a business name into the application. The first release serves one shop, and the design must support multiple independent businesses later.

## Read as needed

- [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md): roadmap and task tracking
- [docs/DEVELOPMENT_RULES.md](docs/DEVELOPMENT_RULES.md): detailed standards and review checklist
- [docs/ARCHITECTURE_DECISIONS.md](docs/ARCHITECTURE_DECISIONS.md): confirmed and pending decisions

Do not treat a pending decision as settled, and do not invent business requirements. Ask.

## Architecture

- Follow a modular monolith architecture.
- Use TypeScript strict mode.
- Keep frontend and backend responsibilities clearly separated.
- Follow SOLID principles where appropriate.
- Avoid unnecessary abstractions.

## Git

- Create a new branch for every independent task, from the latest `main`.
- Use the `feature/`, `fix/`, `refactor/`, `docs/` or `chore/` prefix as appropriate.
- Never modify `main` or `develop` directly.
- Never merge without explicit approval.
- Protect existing user changes. Never discard or overwrite them.
- Use meaningful commit messages.

## Backend

- Follow NestJS best practices and use dependency injection.
- Keep controllers thin; put business logic in services.
- Validate all incoming requests.
- Implement consistent error handling.
- Use versioned REST APIs.
- Do not duplicate business logic.

## Database

- Use PostgreSQL with Prisma.
- Maintain proper relationships and constraints, and add appropriate indexes.
- Use database transactions for critical operations.
- Use migrations for all schema changes.
- Never modify production data through unsafe scripts.

## Financial correctness

- Never use JavaScript floating-point arithmetic for monetary calculations.
- Use precise decimal or integer monetary representations.
- Keep financial transactions auditable.
- Never physically delete confirmed financial transactions.
- Support proper reversals and payment allocations.

## Inventory

- Maintain stock movement history.
- Never silently overwrite inventory balances.
- Prevent concurrent overselling.
- Support batch and expiry tracking where applicable.

## Security

- Enforce authorization in the backend.
- Enforce tenant-level data isolation.
- Never trust tenant identifiers supplied by frontend requests.
- Protect secrets and environment variables.
- Follow OWASP security practices.

## Frontend

- Build reusable React components.
- Use TanStack Query for server state.
- Use React Hook Form and Zod for forms and validation.
- Follow consistent UI patterns.
- Avoid unnecessary global state.

## Quality

- Write meaningful unit and integration tests.
- Keep lint and type checks passing.
- Review changes before committing.
- Do not introduce incomplete placeholder functionality.
- Do not perform unrelated refactoring.
- Update relevant documentation.

## Token efficiency

- Work on one task at a time.
- Read only relevant files; do not repeatedly analyze the whole repository.
- Avoid unnecessary dependencies.
- Keep implementation reports concise.
- Do not generate unnecessary documentation or code.
