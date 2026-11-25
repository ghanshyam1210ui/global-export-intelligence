# Global Export Intelligence (GEI) — Production Deployment Guide

## 1. Architecture Overview
- **Frontend**: React 19 + Vite + Tailwind CSS v4 (deployable to **Vercel** or Nginx Docker)
- **Backend**: Express 5 + TypeScript + Prisma ORM + BullMQ (deployable to **Render** or Docker)
- **Database**: Managed **PostgreSQL 16** (e.g., Supabase, Neon, RDS, or Render Postgres)
- **Queue/Cache**: Managed **Redis** (e.g., Upstash Redis or Render Key Value)
- **Object Storage**: **Supabase Storage** (optional for report archiving) or persistent volume at `/app/backend/storage/reports`

## 2. Environment Variables
Copy `.env.example` to `.env` (or configure in Render/Vercel dashboards):
- Required: `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `FRONTEND_URL`, `BACKEND_PUBLIC_URL`, `CORS_ORIGIN`
- Generate independent high-entropy values for `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `TOKEN_ENCRYPTION_KEY`. The encryption key must remain stable and backed up: losing it makes stored Gmail OAuth tokens unreadable. Never commit `.env` or put secret values in build logs.
- Optional Integrations:
  - `GEMINI_API_KEY`: Enables Google Gemini AI buyer scoring and analysis.
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`: Enables Gmail OAuth 2.0 outreach.
  - `SERPER_API_KEY` or `SERPAPI_KEY`: Enhances web buyer discovery beyond the built-in public discovery provider.

## 3. Database Migration & Seed Strategy
1. **Never** run `prisma migrate reset` or destructive SQL in production.
2. The pending hybrid ownership migration is an **expand/backfill** migration. It preserves all original Buyer columns, their FKs/indexes, and the old suppression index. It leaves historical AI analyses ownerless. Run the read-only preflight, baseline, and post-backfill checks described in `DATABASE_DOCUMENTATION.md` only against an isolated staging restore.
3. Before any production application, create and verify a restorable backup, rehearse on a disposable copy with representative legacy data, stop app/worker writers for cutover, inspect saved baseline and validation output, and obtain database-owner release approval.
4. Apply the reviewed pending expand migration only after that approval:
   ```bash
   npm --workspace=backend run prisma:migrate:deploy
   ```
5. Seed initial integration registry, system templates, and the explicitly configured initial admin (idempotent):
   ```bash
   npm --workspace=backend run prisma:seed
   ```

## 4. Database Backup Strategy
- Schedule daily `pg_dump` backups (or managed provider automated snapshots with 14–30 day PITR):
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file="gei_backup_$(date +%F).dump"
  ```
- Test restore periodically into a staging database using `pg_restore`.

## 5. Cloud Deployment (Vercel + Render)
### Backend on Render
- Build Command: `npm ci && npm --workspace=backend run prisma:generate && npm --workspace=backend run build`
- Start Command: `npm --workspace=backend run start`
- Run reviewed migrations as a separately approved release step, not automatically in the application start command.
- Health Check Path: `/api/health`

### Frontend on Vercel
- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`
- Environment Variable: `VITE_API_URL=https://your-render-backend.onrender.com/api`

## 6. Docker Production Deployment
```bash
cp .env.example .env
# Edit .env with strong production secrets
docker compose -f docker-compose.prod.yml up -d --build
```

## 7. Health Checks, Logging & Monitoring
- Health endpoint: `GET /api/health` (verifies PostgreSQL connectivity and Redis status).
- Structured JSON logs via `pino` with automatic redaction of `authorization`, `password`, `token`, and `apiKey`.
- Admin System Monitor: `/admin` displays live DB/Redis status, failed BullMQ jobs, and `AuditLog` entries.

## 8. Rollback Instructions
1. **Application rollback before new writes:** Stop writers and redeploy the previous application build. Confirm it works with the expanded schema, which retains its old Buyer columns.
2. **Database recovery:** PostgreSQL migration SQL contains explicit transaction boundaries. If the migration fails, inspect the approved operator runbook and migration state before retrying. Restore the verified snapshot into a separate database and validate it before any connection switch.
3. **After new application writes:** Do not restore over the active database without accounting for post-snapshot writes. Use a forward repair or controlled reconciliation. The future contract template under `backend/prisma/future_contract/` is not auto-applied and requires a separate approval/release step.
