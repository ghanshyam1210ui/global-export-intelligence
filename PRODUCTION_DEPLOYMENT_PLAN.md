# Global Export Intelligence (GEI) — Production Deployment Plan

**Project Directory:** `~/.gemini/users/user1/global-export-intelligence`  
**Updated:** 2026-11-26  
**Deployment Status:** Pre-deployment blockers resolved in source; ready for private GitHub push and cloud provisioning when authorized.

---

## 1. Production Architecture (Cloudflare Pages + Railway)

- **Frontend (Static SPA + Same-Origin API Proxy):** [Cloudflare Pages](https://www.cloudflare.com/products/pages/) (`https://<project>.pages.dev` or custom domain) serving `frontend/dist` alongside `frontend/functions/api/[[path]].ts`.
- **Same-Origin `/api/*` Proxy (`frontend/functions/api/[[path]].ts`):**
  - Proxies `https://<frontend-host>/api/*` → `BACKEND_API_ORIGIN` (Railway backend HTTPS URL) server-side.
  - Preserves `HttpOnly`, `Secure`, and `SameSite=Strict` cookies (`gei_token`) without weakening cookie security or exposing an open proxy (rejects missing/invalid `BACKEND_API_ORIGIN` with `502`).
  - Forwards method, pathname, query strings, `Cookie`, `Origin`, `Authorization`, and request body; uses `redirect: 'manual'` so OAuth `302` redirects and `Set-Cookie` headers pass cleanly back to the browser.
- **Backend API & BullMQ Worker:** [Railway](https://railway.com/) (Singapore `asia-southeast1`, subject to availability) running Express 5 (`backend/dist/index.js`) + in-process BullMQ worker (`initAutomationQueue()`).
- **Database:** Railway Managed **PostgreSQL 16** (Singapore) with `DATABASE_URL` and `DIRECT_URL`.
- **Queue & OAuth State Store:** Railway Managed **Redis** (Singapore) using `REDIS_URL` (`redis://` or `rediss://` TLS) via `parseRedisUrlToBullMQOptions()` in `backend/src/config/redis.ts`.
- **Persistent Report Storage:** Railway Volume mounted at `/app/backend/storage/reports` (`REPORTS_DIR=/app/backend/storage/reports`).

---

## 2. Resolved Pre-Deployment Blockers

1. **Root `.gitignore` Created:** Excludes `.env`, `.env.*` (except `.env.example`), `backend/.env`, `frontend/.env*`, `node_modules/`, `dist/`, `backend/storage/reports*/`, `verification-artifacts/`, `*.dump`, `*.log`, and key/secret files while keeping legitimate Prisma migration/validation SQL files trackable.
2. **Same-Origin Cookie & OAuth Proxy Implemented (`frontend/functions/api/[[path]].ts`):** Allows `SameSite=Strict`, `HttpOnly`, `Secure` cookies and CSRF origin checks (`app.ts`) to remain intact across Cloudflare Pages and Railway.
3. **BullMQ `REDIS_URL` & TLS Support Implemented (`backend/src/config/redis.ts`):** `getBullMQConnectionOptions()` now parses `redis://` and `rediss://` URLs (host, port, username, password, optional DB index, and TLS `{}` for `rediss:`), while preserving backward compatibility with `REDIS_HOST`, `REDIS_PORT`, and `REDIS_PASSWORD`.

*(Non-blocking note: Vite emits a `750.59 kB` > `500 kB` chunk-size advisory for `dist/assets/index-BB3qeGGt.js`; route-level lazy loading is a future optimization.)*

---

## 3. Hosting Configuration

### A. Cloudflare Pages (Frontend + Pages Functions)
- **Root directory:** `frontend`
- **Build command:** `npm install && npm run build`
- **Build output directory:** `dist`
- **Pages Functions:** Automatically deploys `frontend/functions/api/[[path]].ts`
- **Build-time environment variable:** `VITE_API_URL=/api`
- **Runtime environment variable (Pages → Settings → Environment variables):** `BACKEND_API_ORIGIN=https://<your-railway-backend-domain>`

### B. Railway (Backend + PostgreSQL + Redis)
- **Region:** Singapore (`asia-southeast1`)
- **Builder:** `backend/Dockerfile` (or Node 22: `npm install --workspace=backend && npm --workspace=backend run prisma:generate && npm --workspace=backend run build`, start `npm --workspace=backend run start`)
- **Healthcheck Path:** `/api/health`
- **Persistent Volume:** Mount at `/app/backend/storage/reports`
- **Private Networking:** Set `REDIS_URL` to Railway's private Redis URL (`redis.railway.internal`) for internal backend ↔ Redis traffic.

---

## 4. Gmail OAuth Production Redirect Configuration

Because `/api/*` is proxied through Cloudflare Pages (`https://<frontend-host>/api/*`):
1. In Google Cloud Console → **APIs & Services → Credentials → OAuth 2.0 Client ID**:
   - **Authorized JavaScript Origin:** `https://<frontend-host>`
   - **Authorized Redirect URI:** `https://<frontend-host>/api/integrations/gmail/callback`
2. Set in Railway backend environment:
   - `FRONTEND_URL=https://<frontend-host>`
   - `BACKEND_PUBLIC_URL=https://<frontend-host>`
   - `CORS_ORIGIN=https://<frontend-host>`
   - `GOOGLE_REDIRECT_URI=https://<frontend-host>/api/integrations/gmail/callback`

---

## 5. Private GitHub Release Preparation Checklist

- [x] Root `.gitignore` created and verified against `.env`, `backend/.env`, `verification-artifacts/`, `backend/storage/`, `*.dump`, and `*.log`.
- [ ] Initialize Git (`git init`), inspect `git status` to confirm zero secrets/backups/logs are tracked, and push to a **Private** GitHub repository (requires your authorization).

---

## 6. Estimated Recurring Hosting Costs

- **Cloudflare Pages + Pages Functions:** **$0/month** on the [Cloudflare Free Plan](https://www.cloudflare.com/plans/free/) (unlimited static bandwidth, 500 builds/month, and 100,000 Pages Functions requests/day; [Pages Limits](https://developers.cloudflare.com/pages/platform/limits/)).
- **Railway (Backend + PostgreSQL + Redis):** [Railway Hobby](https://railway.com/pricing) starts at **$5/month** (includes $5 resource credit; compute metered at ~$20/vCPU/mo, ~$10/GB RAM/mo, $0.15/GB volume storage, $0.05/GB egress per [Railway Pricing Plans](https://docs.railway.com/pricing/plans)); a small always-on backend + Postgres + Redis typically totals ~$10–$25/month.

---

## 7. Exact Deployment Steps (When Authorized)

1. Authorize `git init` and push to a **Private** GitHub repository.
2. Create Railway project in Singapore with **PostgreSQL 16**, **Redis**, and **Backend** service (with `/app/backend/storage/reports` volume).
3. Configure all Railway environment variables per `PRODUCTION_ENV_VARIABLES.example.md`.
4. Run `prisma:migrate:deploy` and one-time `prisma:seed` per `PRODUCTION_MIGRATION_RUNBOOK.md`.
5. Connect the Private GitHub repo to **Cloudflare Pages** (root `frontend`, build `npm install && npm run build`, output `dist`, `VITE_API_URL=/api`, `BACKEND_API_ORIGIN=https://<railway-backend-domain>`).
6. Update Google Cloud Console `GOOGLE_REDIRECT_URI` to `https://<frontend-host>/api/integrations/gmail/callback` and verify `https://<frontend-host>/api/health`.
