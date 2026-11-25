# Global Export Intelligence (GEI) — API Documentation

**Base URL:** `http://localhost:4000/api`  
**Authentication:** HttpOnly `gei_token` cookie with a server-side session. The browser uses `credentials: include`; unsafe cookie-authenticated requests must send an allowed `Origin`. Bearer tokens are accepted for non-browser clients.

## Health
- `GET /api/health` — Returns PostgreSQL and Redis connectivity status (`200` healthy, `503` degraded).

## Authentication & Sessions (`/api/auth`)
- `POST /api/auth/register` — Register as `MEMBER`; public registration cannot grant administrator privileges.
- `POST /api/auth/login` — Authenticate and set an HttpOnly cookie + DB session; the token is not returned in JSON.
- `POST /api/auth/logout` — Revoke current session (`requireAuth`).
- `POST /api/auth/forgot-password` — Returns `503` until a secure reset-email delivery provider is configured.
- `POST /api/auth/reset-password` — Token reset endpoint; no reset-delivery workflow is currently configured.
- `GET /api/auth/me` — Get current user profile (`requireAuth`).
- `PATCH /api/auth/me` — Update profile or password (`requireAuth`).
- `GET /api/auth/sessions` — List active sessions (`requireAuth`).
- `DELETE /api/auth/sessions/:id` — Revoke a specific session (`requireAuth`).

## Dashboard (`/api/dashboard`)
- `GET /api/dashboard/overview` — Real-time PostgreSQL KPIs, country/industry distributions, recent searches, automation runs, email stats, and recent reports (`requireAuth`).

## Buyer Discovery & Extraction (`/api/discovery`)
- `POST /api/discovery/search` — Run international buyer discovery (`productName`, `targetCountry`, `hsCode`, `buyerType`, `industry`, `keywords`) with deduplication (`ADMIN`, `MEMBER`).
- `POST /api/discovery/extract` — Extract public metadata, emails, phones, and LinkedIn URL from a company website (`ADMIN`, `MEMBER`).
- `GET /api/discovery/history` — List past discovery searches (`requireAuth`).

## Buyer CRM, Verification & AI (`/api/buyers`)
- `GET /api/buyers` — Shared verified buyers plus the current user's unverified candidates; CRM fields and history are current-user-only (`requireAuth`).
- `POST /api/buyers` — Add a pending shared candidate and create a private CRM link (`ADMIN`, `MEMBER`).
- `GET /api/buyers/:id` — Global buyer facts plus only the current user's CRM, notes, activities, and AI analyses (`requireAuth`).
- `PATCH /api/buyers/:id` — Members edit their own CRM fields; only `ADMIN` can update shared public facts or verification state.
- `DELETE /api/buyers/:id` — Remove the current user's private CRM link; does not delete the shared buyer (`ADMIN`, `MEMBER`).
- `POST /api/buyers/bulk` — Operates on the current user's CRM links; global verification actions are administrator-only.
- `POST /api/buyers/import/csv` — Multipart CSV import with deduplication (`ADMIN`, `MEMBER`).
- `GET /api/buyers/export/csv` — Export buyers as CSV (`requireAuth`).
- `POST /api/buyers/:id/notes` — Add CRM note (`ADMIN`, `MEMBER`).
- `POST /api/buyers/:id/verify` — Run website HTTP + DNS MX + confidence verification (`ADMIN` only).
- `POST /api/buyers/:id/analyze` — Run Google Gemini 8-dimension AI analysis & 0–100 scoring (`ADMIN`, `MEMBER`).

## Automation Control Center (`/api/automations`)
- `GET /api/automations` — List automations and recent runs (`requireAuth`).
- `POST /api/automations` — Create 12-step automation workflow (`ADMIN`, `MEMBER`).
- `PATCH /api/automations/:id` — Update automation (`ADMIN`, `MEMBER`).
- `POST /api/automations/:id/run` — Enqueue a run for an active automation owned by the current user (`202`) (`ADMIN`, `MEMBER`).
- `POST /api/automations/:id/pause` | `resume` | `stop` — Control automation lifecycle (`ADMIN`, `MEMBER`).
- `DELETE /api/automations/:id` — Delete automation (`ADMIN`, `MEMBER`).
- `GET /api/automations/runs/history` — List execution runs & step logs (`requireAuth`).
- `POST /api/automations/runs/:runId/retry` — Retry failed/completed run (`ADMIN`, `MEMBER`).

## Email Campaigns (`/api/campaigns`)
- `GET /api/campaigns/templates` & `POST /api/campaigns/templates` — Manage email templates.
- `GET /api/campaigns` & `POST /api/campaigns` — List/create campaigns (created in `PENDING_APPROVAL`).
- `POST /api/campaigns/:id/approve` — Administrator approval; approver must differ from campaign owner.
- `POST /api/campaigns/:id/send` — Send only the current user's approved campaign via their connected Gmail OAuth 2.0.
- `GET /api/campaigns/suppressions` & `POST /api/campaigns/suppressions` — Manage unsubscribed/suppressed emails.

## Market Intelligence (`/api/market`)
- `GET /api/market` — Read global market opportunities. `POST /api/market` — Add opportunities (`ADMIN` only).

## Reports (`/api/reports`)
- `GET /api/reports` — List generated reports (`requireAuth`).
- `POST /api/reports/generate` — Generate `PDF`, `XLSX`, or `CSV` report (`ADMIN`, `MEMBER`).
- `GET /api/reports/:id/download` — Download generated report file (`requireAuth`).
- `DELETE /api/reports/:id` — Delete report and file (`ADMIN`, `MEMBER`).

## Notifications, Integrations & Admin (`/api`)
- `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/integrations`, `POST /api/integrations/:providerKey/test`
- `GET /api/integrations/gmail/auth-url`, `GET /api/integrations/gmail/callback`, `POST /api/integrations/gmail/disconnect`
- `GET /api/admin/users`, `PATCH /api/admin/users/:id`, `GET /api/admin/system` (`ADMIN` only)
