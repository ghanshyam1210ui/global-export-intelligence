# Global Export Intelligence (GEI) — Production Environment Variables Checklist

**IMPORTANT:** Variable **names and purposes only**. Never commit real secrets, keys, tokens, or connection strings.

---

## 1. Railway Backend — Server & Networking
- `NODE_ENV` — `production`
- `PORT` — `4000` (or Railway-assigned `PORT`)
- `FRONTEND_URL` — Exact HTTPS URL of Cloudflare Pages frontend (`https://<frontend-host>`)
- `BACKEND_PUBLIC_URL` — Same-origin public URL (`https://<frontend-host>`) so OAuth/unsubscribe links route through `/api/*`
- `CORS_ORIGIN` — Exact HTTPS origin (`https://<frontend-host>`)

## 2. Railway Managed PostgreSQL 16
- `DATABASE_URL` — Production PostgreSQL connection string (`?schema=public`)
- `DIRECT_URL` — Direct PostgreSQL connection string for Prisma migrations

## 3. Railway Managed Redis (Private Networking)
- `REDIS_URL` — Railway private Redis URL (`redis://...` or `rediss://...`); parsed automatically by `getBullMQConnectionOptions()`
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` — Optional legacy overrides (not required when `REDIS_URL` is set)

## 4. Authentication & Encryption Secrets
- `JWT_SECRET` — Independent 64-char hex/base64 secret (required in production)
- `JWT_REFRESH_SECRET` — Independent 64-char hex/base64 secret (required in production)
- `JWT_EXPIRES_IN` — `7d`
- `JWT_REFRESH_EXPIRES_IN` — `30d`
- `BCRYPT_ROUNDS` — `12`
- `TOKEN_ENCRYPTION_KEY` — 32-byte key (64-char hex or 32-byte base64) for AES-256-GCM Gmail token encryption (back up separately)

## 5. Google Gemini AI & Gmail OAuth 2.0
- `GEMINI_API_KEY` — Google AI Studio API key
- `GEMINI_MODEL` — `gemini-2.5-flash`
- `GOOGLE_CLIENT_ID` — Google Cloud OAuth 2.0 Client ID
- `GOOGLE_CLIENT_SECRET` — Google Cloud OAuth 2.0 Client Secret
- `GOOGLE_REDIRECT_URI` — `https://<frontend-host>/api/integrations/gmail/callback`

## 6. Discovery, Outreach & Storage
- `SERPER_API_KEY` / `SERPAPI_KEY` — Optional search providers
- `DISCOVERY_MAX_RESULTS_PER_RUN` — `25`
- `DISCOVERY_REQUEST_TIMEOUT_MS` — `10000`
- `EMAIL_DAILY_LIMIT` — `50`
- `EMAIL_RATE_LIMIT_PER_HOUR` — `15`
- `REPORTS_DIR` — `/app/backend/storage/reports` (mounted to Railway Volume)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` — Optional

## 7. One-Time Initial Seed
- `SEED_ADMIN_EMAIL` — Production admin email
- `SEED_ADMIN_PASSWORD` — Strong password (>= 12 chars; remove after initial seed)

## 8. Cloudflare Pages (Frontend + Proxy Function)
- `VITE_API_URL` — `/api` (build-time variable; routes via same-origin Pages Function)
- `BACKEND_API_ORIGIN` — `https://<your-railway-backend-domain>` (Pages Function runtime variable; never expose in `VITE_*`)
