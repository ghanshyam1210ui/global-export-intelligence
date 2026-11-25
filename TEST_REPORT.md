# Verification Report

**Scope:** Static/schema checks, builds, and isolated unit/UI tests for the hybrid ownership implementation. No database, Redis, Gemini, or Gmail integration test was run. No migration or seed command was run.

## Verified in this session

- Prisma schema validation and Prisma Client generation: passed using dummy connection URL values after marking retained legacy Buyer fields/relations `@ignore`; no database connection was made.
- Backend and frontend TypeScript checks: passed.
- Production build: passed for backend and frontend. Vite emitted a bundle-size warning for the main JavaScript chunk.
- Backend isolated service and mocked Gemini suites: 12 tests passed, including email HTML sanitization and local/private URL rejection.
- Frontend UI suite: 1 test passed. React Testing Library emitted an `act(...)` warning for the auth-provider state update.

## Not verified / blocked

- `backend/tests/api.test.ts` could not execute because this environment denies local socket binding (`listen EPERM`). It did not reach the app assertions.
- `backend/tests/integration.test.ts` was not run. It requires an explicitly named disposable test database and test Redis and writes test data/files.
- Migration, preflight, baseline, post-backfill validation, and future-contract SQL were reviewed statically only; no SQL was sent to PostgreSQL or parsed by a running PostgreSQL server.
- PostgreSQL migration application, rollback/recovery, existing-row preservation, Redis/BullMQ scheduling, Gemini live calls, Gmail OAuth, real email delivery, and report generation against a database were not exercised.

The previous test report contained claims of live local services and integration coverage that were not established in this session; those claims have been removed. Re-run those checks only with explicit isolated test services and approval to use them.
