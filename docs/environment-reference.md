# Environment Variable Reference

This document describes variable names and expected use only. It contains no credentials or production values. The root `.env.example` is the local starting point; `backend/src/config/env.ts` is the runtime schema and source of defaults.

Set production secrets only in Railway's secure variable interface or the provider's secret manager. Never commit `.env`, paste keys into chat, or copy values into issue text.

## Application and networking

| Variable | Purpose | Runtime behavior / notes |
| --- | --- | --- |
| `NODE_ENV` | Node runtime mode | development, test or production |
| `PORT` | Backend listen port | Positive integer; defaults to 4000; Railway domain currently targets container port 8080 |
| `FRONTEND_URL` | Canonical frontend origin | Defaults to local Vite URL |
| `BACKEND_PUBLIC_URL` | Public backend origin | Used for origin checks and callback links; defaults to local API URL |
| `CORS_ORIGIN` | Comma-separated allowed browser origins | Defaults to local Vite origin |
| `REPORTS_DIR` | Report output directory | Defaults to `./storage/reports`; production should point to the persistent Railway reports mount |

## Database and queue

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Prisma application database connection | Required |
| `DIRECT_URL` | Direct Prisma connection for migrations | Optional in the runtime schema |
| `REDIS_URL` | Redis connection URL | Defaults to local Redis |
| `REDIS_HOST` | Redis hostname alternative | Defaults to localhost |
| `REDIS_PORT` | Redis port alternative | Defaults to 6379 |
| `REDIS_PASSWORD` | Redis password alternative | Optional; prefer managed connection URL when provided |

## Authentication and encryption

| Variable | Purpose | Notes |
| --- | --- | --- |
| `JWT_SECRET` | Access-token signing secret | Production must explicitly set it |
| `JWT_EXPIRES_IN` | Access-token lifetime | Defaults to 7 days |
| `JWT_REFRESH_SECRET` | Refresh-token signing secret | Production must explicitly set it |
| `JWT_REFRESH_EXPIRES_IN` | Refresh-token lifetime | Defaults to 30 days |
| `BCRYPT_ROUNDS` | Password hashing cost factor | Runtime schema accepts 8–15; default 10 |
| `TOKEN_ENCRYPTION_KEY` | Encrypts stored OAuth tokens | Needed for Gmail integration |

## AI and discovery providers

| Variable | Purpose | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Gemini API credential | Integration is considered configured only when non-empty |
| `GEMINI_MODEL` | Gemini model identifier | Default `gemini-3.5-flash-lite`; verify availability and quota against Google's current model and deprecation documentation before changing it |
| `SERPER_API_KEY` | Serper search credential | Integration is considered configured only when non-empty |
| `SERPAPI_KEY` | Optional SerpAPI adapter credential | Optional |
| `IMPORTYETI_API_KEY` | Licensed U.S. shipment-data credential | Paid credits; no production value was present in the observed variable-name inventory |
| `IMPORTYETI_ENABLED` | Explicitly enable ImportYeti adapter | Defaults to false; keep disabled until account entitlement, terms and available credits are confirmed |
| `DISCOVERY_MAX_RESULTS_PER_RUN` | Maximum discovery candidates per run | Defaults to 25 |
| `DISCOVERY_REQUEST_TIMEOUT_MS` | Source request timeout | Defaults to 10,000 ms |
| `DISCOVERY_MIN_CONFIDENCE_SCORE` | Minimum candidate confidence threshold | Defaults to 60 |
| `DISCOVERY_MAX_HTML_BYTES` | Per-source HTML byte ceiling | Defaults to 524,288 bytes |
| `DISCOVERY_CLASSIFICATION_BATCH_SIZE` | Classification batch size | Defaults to 8; runtime schema allows 1–20 |

## Gmail OAuth and email safety

| Variable | Purpose | Notes |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | Needed for OAuth initiation |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret | Secret; configure securely |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL | Must match the provider's configured redirect URI |
| `EMAIL_DAILY_LIMIT` | Per-day sending ceiling | Defaults to 50 |
| `EMAIL_RATE_LIMIT_PER_HOUR` | Hourly sending ceiling | Defaults to 15 |

Presence of OAuth variable names does not prove a Gmail account is authorized, tokens are valid, or message delivery works. Validate connection and refresh without sending email. Never launch campaigns during QA.

## Optional storage integration

| Variable | Purpose | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase project URL | Optional |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase server-side key | Secret; optional |
| `SUPABASE_STORAGE_BUCKET` | Bucket name | Defaults to `gei-reports`; bucket name alone does not activate Supabase |
| `REPORTS_DIR` | Local/persistent report directory | Railway persistent volume is the current storage path |

## Railway-managed variables

Railway injects service/project/environment metadata and internal connection variables such as `RAILWAY_SERVICE_ID`, `RAILWAY_PUBLIC_DOMAIN`, `RAILWAY_VOLUME_MOUNT_PATH`, `DATABASE_URL`, and `REDIS_URL`. Treat provider-generated connection variables as credentials; do not paste their resolved values into documents or chat.

## Observed production variable-name inventory (15 December 2026)

Variable-name inventory was read through the connected Railway account with values withheld:
- Backend: database/Redis, JWT, Gemini, Google OAuth, Serper, report path, and token encryption variable names were present.
- `IMPORTYETI_API_KEY` and `IMPORTYETI_ENABLED` were not in the observed backend variable-name inventory.
- Supabase URL and service-role key were not in the observed backend inventory; `SUPABASE_STORAGE_BUCKET` was present. The project uses its Railway reports volume.
- This inventory is not a connectivity/entitlement test. Do not infer a provider is connected merely because variable names exist.
