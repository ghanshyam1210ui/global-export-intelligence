# GEI Architecture Reference

## System boundary

Global Export Intelligence (GEI) is an existing hybrid-ownership SaaS application. The canonical source is this private GitHub repository. Production is split between a Cloudflare Worker/frontend and Railway application services.

```mermaid
flowchart LR
  Browser[User browser] --> CF[Cloudflare Worker]
  CF -->|Static SPA assets| FE[React 19 / Vite assets]
  CF -->|/api and /api/*| API[Railway Express API]
  API --> DB[(Railway PostgreSQL / Prisma)]
  API --> Redis[(Railway Redis / BullMQ)]
  API --> Gemini[Gemini API]
  API --> Search[Serper / public web sources]
  API --> Gmail[Gmail OAuth API]
  API --> Files[Persistent reports volume]
```

## Runtime components

| Component | Responsibility | Production boundary |
| --- | --- | --- |
| `frontend/` | React 19 SPA, routes, forms and data views | Cloudflare Worker static assets |
| `frontend/worker.ts` | Proxies `/api` requests; serves SPA assets otherwise | Cloudflare Workers |
| `wrangler.jsonc` | Worker entry point, asset binding and backend origin default | Cloudflare deployment config |
| `backend/` | Express routes, services, auth, RBAC, provider adapters and exports | Railway Docker deployment |
| Prisma | Typed persistence and versioned migrations | Railway PostgreSQL |
| BullMQ | Background job execution and queue lifecycle | Railway Redis + backend worker |
| `backend/storage/reports` | Generated report persistence | Railway persistent volume |

## Main frontend routes

The current router in `frontend/src/App.tsx` defines:
- `/` overview
- `/discovery` buyer discovery
- `/extraction` extraction
- `/buyers` CRM
- `/verification` buyer verification
- `/ai-intelligence` AI intelligence
- `/search-history` discovery history
- `/automation` automation center
- `/campaigns` email campaigns
- `/market-intelligence` market intelligence
- `/reports` reports
- `/notifications` notifications
- `/integrations` integration status
- `/settings` settings
- `/admin` admin-only functions

The router redirects unknown paths to the application root. These route declarations are not a substitute for authenticated browser QA.

## API surface

The Express application mounts:
- `GET /api/health` dependency health (PostgreSQL and Redis)
- `/api/auth`
- `/api/dashboard`
- `/api/buyers`
- `/api/discovery`
- `/api/automations`
- `/api/campaigns`
- `/api/market`
- `/api/reports`
- `/api` admin routes

The public health response exposes dependency `ok` booleans only. It returns HTTP 200 when both dependencies are healthy and 503 otherwise.

## Ownership and permissions

- Shared/global: company-level Buyer records and shared market-intelligence reference data.
- Private per user/workspace: CRM follow-up state, notes and activities where scoped, favourites, campaigns, generated reports and workspace state.
- Public RFQs: distinct unverified opportunities; never implicitly promoted to a verified Buyer.
- RBAC roles: ADMIN, MEMBER and VIEWER. The backend remains the security boundary; frontend route guards alone are not sufficient.

Never relax ownership filters or rely on client-supplied owner IDs. Regression tests must cover cross-user access.

## Buyer evidence rules

A record is a verified importer candidate only when retrieved source evidence supports import activity for the queried product and destination. Retail catalogues and generic wholesaler pages do not prove imports. Potential buying prospects and public RFQs are separate result classes with separate evidence and verification states. AI-generated text is not evidence.

The optional ImportYeti adapter is a licensed provider integration and remains disabled until an authorized account/key/credit allowance is available. Do not fabricate shipment data or change the importer gate to increase counts.

## Deployment flow

- Cloudflare Worker root is the repository root containing `wrangler.jsonc`.
- Cloudflare build command: `npm run build:worker`.
- Cloudflare deploy command: `npm run deploy:worker`.
- Railway builds `backend/Dockerfile`; the container applies Prisma migrations before launching the API.
- CI validates Prisma schema, isolated migrations/seed, typecheck, tests, PostgreSQL/Redis integration, production builds, Worker bundle dry-run and the backend Docker image.

See [environment reference](environment-reference.md), [operations runbook](operations.md), and [client handover](client-handover.md).
