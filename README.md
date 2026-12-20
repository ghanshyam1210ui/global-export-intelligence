# Global Export Intelligence (GEI)

AI-assisted international buyer discovery and export-intelligence workspace for exporters. GEI helps users research candidate buyers, keep evidence and verification state, manage private CRM relationships, and prepare export-market analysis.

> **Data-quality rule:** search results are candidates, not proof. A company is only labelled an importer when retrieved source evidence supports import activity for the queried product and destination. Retail catalogues and generic wholesaler listings are not import evidence.

## Current architecture

```mermaid
flowchart LR
  Browser[React 19 / Vite frontend] --> Worker[Cloudflare Worker]
  Worker -->|Static assets| Assets[frontend/dist]
  Worker -->|/api/* proxy| API[Railway Express API]
  API --> DB[(PostgreSQL / Prisma)]
  API --> Redis[(Redis / BullMQ)]
  API --> Gemini[Google Gemini]
  API --> Search[Serper / public web fallback]
  API --> Gmail[Gmail OAuth API - approval gated]
```

### Main workspaces

- `frontend/`: React 19, TypeScript, Vite, React Router, Tailwind, Vitest.
- `backend/`: Express 5, Node 22, Prisma 6, PostgreSQL, Redis/BullMQ, Gemini, Serper, Gmail OAuth, exports.
- `backend/prisma/schema.prisma` and `backend/prisma/migrations/`: database model and versioned migrations.
- Discovery product-fit checks accept bounded cotton/canvas/reusable/tote/shopping-bag synonyms while requiring two independent product attributes or categories in the same source sentence; they do not treat generic bag-related content as importer evidence.
- `frontend/worker.ts` and `wrangler.jsonc`: Cloudflare static asset handler and `/api` reverse proxy.
- `.github/workflows/ci.yml`: unit, integration, schema, typecheck and build gates.
- `docs/architecture.md`: service boundaries, routes, ownership and evidence rules.
- `docs/environment-reference.md`: runtime variables, defaults and provider setup notes (names only).
- `docs/operations.md`: release, backup, rollback and operational runbook.
- `docs/client-handover.md`: verified production state, known limitations and acceptance steps.

## Buyer discovery data model

Discovery keeps three distinct result classes:

1. **Verified importer candidate:** source evidence shows actual import activity linked to the queried product and destination. The record remains `PENDING` verification until the separate verification workflow confirms it.
2. **Potential buying prospect:** source evidence shows product-specific procurement or buying activity and target-market context, but no qualifying import proof. These records are marked for review and are not presented as verified importers.
3. **Public RFQ opportunity:** a public purchase request found in a directory, shown separately and not inserted as a verified Buyer or private CRM relationship.

Directory, supplier/manufacturer, marketplace, data-provider, generic-content and non-target-country results are excluded. The AI classifier may assist with entity identification, but AI-generated claims do not replace retrieved source text.

### Hybrid ownership

- Shared: global company-level Buyer records and shared market-intelligence reference records.
- User-private: BuyerCRM follow-up state, favourites, tags, notes/activities where scoped, campaigns, reports and workspace state.
- Public RFQs remain unverified opportunities; they are not promoted into the global Buyer table.

## Local setup

Requirements: Node.js 22, npm, PostgreSQL 16 and Redis.

```bash
npm ci
cp .env.example .env
# Set local-only credentials and gei_local_dev database values in .env
docker compose up -d
npm run prisma:generate
npx prisma migrate deploy --schema backend/prisma/schema.prisma
npm run dev
```

Never point local tests at production. The database URL should identify a dedicated local development database.

## Configuration

Copy variable names from `.env.example`. Common groups:

- PostgreSQL: `DATABASE_URL`, `DIRECT_URL`.
- Authentication: `JWT_SECRET`, `JWT_REFRESH_SECRET`, expiration settings and bcrypt rounds.
- Queue: `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT`.
- AI: `GEMINI_API_KEY`, `GEMINI_MODEL`.
- Search: `SERPER_API_KEY`; `SERPAPI_KEY` is an optional adapter and is not assumed configured.
- Licensed U.S. shipment data (optional, paid credits): `IMPORTYETI_API_KEY` and `IMPORTYETI_ENABLED=false` by default. Enable only after confirming account permissions, terms and remaining credits in the provider dashboard.
- Gmail OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`.
- Reports: `REPORTS_DIR`; Supabase Storage variables are optional when persistent Railway volume storage is available.

The repository default is `gemini-3.5-flash-lite`, which Google's Gemini API model guide lists as a stable, cost-effective model for high-throughput execution. Model availability and lifecycle schedules can change, and documentation alone does not establish that a particular Google project or API key can invoke a model. Before changing a production setting, review Google's [model catalog](https://ai.google.dev/gemini-api/docs/models) and [deprecation schedule](https://ai.google.dev/gemini-api/docs/deprecations), then verify generation from the intended Google project using a non-sensitive test prompt. This repository default does not prove production entitlement, and repository documentation changes do not alter the production `GEMINI_MODEL` setting.

Secrets must be set in the relevant provider dashboard or secure secret manager. Never commit `.env`, print secret values, or paste credentials into issues or chat.

## Validation

```bash
npm ci
npm run prisma:generate
npm --workspace=backend run prisma:validate
npm run typecheck
npm test
```

Integration tests require explicit opt-in and isolated PostgreSQL, Redis and report storage. The CI workflow provisions dedicated services and a `gei_test` database, runs only the versioned migrations and idempotent seed against that disposable CI database, then runs:

```bash
GEI_INTEGRATION_TESTS=1 npm --workspace=backend run test:integration
npm run build
```

Do not set `GEI_INTEGRATION_TESTS=1` against a production database or Redis service. The test guard checks the database name and report-directory path.

## Production deployment

### Railway backend

Railway builds `backend/Dockerfile` from the repository. The configured container command runs `prisma migrate deploy` before starting the API. Use Railway deployment history to confirm the exact source commit and inspect build/runtime logs, database and Redis status, and `/api/health`.

Never run `prisma migrate reset`, `db push`, seed scripts, ad hoc deletes, or destructive SQL against production. Review every migration for additive/backward-compatible behavior and take a provider backup before a production release.

### Cloudflare frontend and API proxy

The Worker project is rooted at the repository root (the same directory as `wrangler.jsonc`). Configure the existing Cloudflare Worker named `global-export-intelligence` under **Settings → Build** as follows:

| Setting | Value |
| --- | --- |
| Root directory | Repository root (`.` or leave blank) |
| Build command | `npm run build:worker` |
| Deploy command | `npm run deploy:worker` |
| Preview command | `npx --yes wrangler@4.173.1 preview --config wrangler.jsonc` |

For this Worker, set **Build watch paths** in Cloudflare's Settings → Build so frontend-relevant changes trigger a Worker build without making documentation-only changes trigger one. Include: `frontend/*`, `wrangler.jsonc`, `package.json`, `package-lock.json`. Exclude: `frontend/src/test/*` so test-only changes do not trigger deployment builds (the Vite worker output does not bundle these tests). The wildcard matches nested files. These watch paths are managed by Cloudflare Workers Builds and are not stored in `wrangler.jsonc`; see [Cloudflare Workers build watch paths](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/).

`build:worker` runs only the Vite frontend build and creates `frontend/dist/`, which is the assets directory referenced by `wrangler.jsonc`. The deploy script pins Wrangler and uses `--keep-vars` so existing dashboard-managed variables and secrets are not replaced by the repository configuration. Do not add account IDs, API tokens, or runtime secrets to the repository.

Worker Previews are intentionally API-isolated until a non-production backend exists: `wrangler.jsonc` sets `GEI_PREVIEW_MODE=true` only for previews, and the Worker returns a non-cacheable 503 for `/api` rather than proxying preview traffic to production. This allows static UI review without exposing production records or triggering production writes.

GitHub CI runs a Wrangler `--dry-run` after the production build; this validates the Worker bundle and static assets without deploying. After saving Cloudflare's Build settings, retry the failed build from Cloudflare's build history or merge a subsequent main-branch commit to trigger a new build. Verify the production homepage and `/api/health` proxy through the Worker, and confirm the deployed commit in Cloudflare build history.

### Rollback

1. Stop further rollout and identify the exact failed commit/deployment.
2. Re-deploy the last known-good Railway deployment/image and/or Cloudflare Worker version from provider history.
3. For an additive nullable-column migration, the prior application version should remain compatible. Do not drop the new column as part of rollback.
4. Restore a database backup only when required and explicitly approved; never reset or wipe the live database.
5. Record the failing SHA, logs, migration state, recovery action and post-rollback health checks.

## Discovery diagnostics and evidence

Each run returns structured per-query counts for provider/raw hits, unique domains, fetch status and parse success, exclusion categories, candidate entity types, importer evidence, country mismatches, AI failures, duplicates, prospect and RFQ output counts. Diagnostics are saved with the `DiscoverySearch` record and are exposed in the current result to administrators. They intentionally do not include provider keys or secret values.

Source excerpts are bounded and stored with their URL, provider and capture timestamp in the buyer's evidence provenance. Do not use generated AI text as a source. If public sources do not establish import activity, say that no importer was verified; do not claim that no potential companies exist.

## External data-provider limitation

A documented ImportYeti API adapter is included for U.S. import-company discovery using the official PowerQuery endpoint `GET https://data.importyeti.com/v1.0/powerquery/us-import/companies`. It sends `IYApiKey` in the request header, requests one page of at most 10 companies, applies a product-description filter, checks the U.S. country code, and requires a returned company address matching the selected city when a city is supplied.

The endpoint uses paid data credits. The adapter records the provider's reported request cost and remaining credits; the documented tariff is one data credit per 10 returned rows. The adapter is **disabled by default** and makes no request unless `IMPORTYETI_ENABLED=true` and `IMPORTYETI_API_KEY` is configured securely in Railway. No account, key, entitlement or credit balance has been confirmed for this deployment.

An ImportYeti company profile URL is stored as the source/evidence URL, never as the buyer's official website. Company website candidates supplied by the provider remain unverified metadata; the adapter does not infer emails or phone numbers. Do not scrape gated pages or bypass provider restrictions.
## Email and automation safety

QA must not send real email, start live campaigns, enable outbound automation or trigger scheduled work. Keep approval states, suppression/unsubscribe checks, rate limits and audit trails enabled. Gmail OAuth connection and token refresh should be validated without sending mail. BullMQ work is in scope; n8n is not.

## Operational checks

- `GET /api/health`: API and dependency health.
- Railway: backend, Postgres and Redis replica/deployment state; recent failures and logs.
- Cloudflare: Worker deployment version, retained vars, frontend route and `/api/health` proxy.
- Reports: confirm `REPORTS_DIR` points to the persistent Railway volume and download authorization is user-scoped.
- Market Intelligence: seeded `2025-Q4` figures are historical reference samples, not a live market feed.
- Buyer ownership: shared company records are global; CRM, notes, reports and campaigns remain correctly scoped.

## Security and data handling

- Enforce RBAC in backend middleware and service ownership checks; frontend route guards are not sufficient.
- Preserve existing data and old columns. Only use additive migrations without destructive changes.
- Never emit tokens, passwords, API keys, OAuth secrets, or unnecessary personal data in logs or diagnostics.
- Use HTTPS for production integrations and provider dashboards for secret rotation.

## Troubleshooting

- **No verified importers:** inspect per-query diagnostics and source excerpts; broaden legitimate search vocabulary or enable an authorized/licensed shipment source. Do not lower the evidence gate.
- **Search provider failure:** verify `SERPER_API_KEY` presence in Railway's secure variable panel and provider quota/response errors, without exposing its value.
- **Gemini classification failures:** check configured model availability and provider quota; the classifier has bounded retry behavior.
- **Queue unavailable:** confirm Redis health and BullMQ worker startup in Railway logs.
- **Report download/storage errors:** confirm persistent volume mount and `REPORTS_DIR` configuration/permissions.
- **OAuth connection errors:** validate redirect URL and consent configuration in Google Cloud; never copy tokens into issue text.

## Deferred scope

Website redesign and n8n integration are explicitly out of scope. This runbook concerns the current application, existing BullMQ automation, and production stabilization.

## Submission and operator checks

- In **Buyer Discovery**, enter a destination city. Turn on **Only this city** to require local company location evidence before saving web results. Shipment and RFQ sources must also match the city. Leave it off to review national matches with an unconfirmed city label. A delivery destination alone does not establish an office. Wider searches can produce valid zero results.
- In **Buyer Database**, open a company and select **Check public contacts**. The lookup reads the listed site and up to two contact pages on the same origin. Check each displayed source before use. This button never edits shared company data. New discovery results retain source links for public contact details. A public contact does not establish consent to receive messages.
- In **Settings**, confirm your current password to generate a private, single-use offline recovery code valid for 90 days. Store it in a password manager. Replace it after a password change or reset. Under **Forgot password?**, choose **Use a saved recovery code**. A successful reset signs out prior sessions.
- Email recovery is optional and off by default. To enable it, the designated administrator must first authorize Gmail, confirm their Google account under **Integrations**, and explicitly authorize use of that mailbox for recovery. Configure `GEI_RECOVERY_SENDER` on the backend with the same address as the active administrator and linked Gmail account. Clear this variable to disable. Email codes expire after 15 minutes. A request is limited to one per account every two minutes and delivery uses a daily cap. A request acknowledgement does not confirm delivery. Check the mailbox and backend logs for failed deliveries. Never copy passwords or recovery codes into tickets or logs.
- **Test Connection** for Gmail checks the Google identity without sending a message. A campaign still requires a separate approver. Do not send real mail, enable scheduled outreach or turn on paid data for a demo.
- This release reuses the existing user reset fields and Redis. No database migration is needed. To roll back, restore the previous Worker and API release together and clear the optional email sender setting. Do not reset PostgreSQL.
