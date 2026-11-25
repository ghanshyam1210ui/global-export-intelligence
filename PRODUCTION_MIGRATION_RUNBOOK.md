# Global Export Intelligence (GEI) — Production Database Migration & Rollback Runbook

**Engine:** PostgreSQL 16 | **ORM:** Prisma 6  
**Migrations:**
1. `backend/prisma/migrations/20261124162404_init/migration.sql`
2. `backend/prisma/migrations/20261125100000_hybrid_data_ownership/migration.sql`

**Never run `prisma migrate reset`, `prisma db push --force-reset`, or `DROP DATABASE` in production.**

---

## 1. Fresh Production Database Setup (Initial Launch)

1. Verify `DATABASE_URL` and `DIRECT_URL` target the production Railway PostgreSQL database:
   ```bash
   npm --workspace=backend exec -- prisma migrate status
   ```
2. Apply tracked migrations (skips `backend/prisma/future_contract/`):
   ```bash
   npm --workspace=backend run prisma:migrate:deploy
   ```
3. Run the idempotent initial seed once:
   ```bash
   SEED_ADMIN_EMAIL="admin@your-domain.com" \
   SEED_ADMIN_PASSWORD="<strong-12+-char-password>" \
   npm --workspace=backend run prisma:seed
   ```
4. Verify `GET https://<frontend-host>/api/health` returns `200` with `database.ok: true` and `redis.ok: true`.

---

## 2. Existing Database Upgrade (Backup → Preflight → Migrate → Validate)

1. **Create & verify custom-format backup:**
   ```bash
   pg_dump --format=custom --file="gei_prod_backup_$(date +%F_%H%M).dump" "$PRODUCTION_DIRECT_URL"
   pg_restore --list "gei_prod_backup_$(date +%F_%H%M).dump" > /dev/null
   ```
2. **Stop backend/worker writers** during cutover.
3. **Run read-only preflight & baseline capture:**
   ```bash
   psql "$PRODUCTION_DIRECT_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_preflight.sql
   psql "$PRODUCTION_DIRECT_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_baseline.sql > baseline_counts.txt
   ```
4. **Apply expand/backfill migration:** `npm --workspace=backend run prisma:migrate:deploy`
5. **Run read-only post-backfill validation:**
   ```bash
   psql "$PRODUCTION_DIRECT_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_backfill_validation.sql > post_validation.txt
   ```
6. **Restart backend & BullMQ worker** and verify `/api/health`.

---

## 3. Rollback & Recovery Procedures

- **Mid-migration failure:** `20261125100000_hybrid_data_ownership/migration.sql` uses explicit `BEGIN` / `COMMIT` boundaries so PostgreSQL rolls back atomically.
- **Application rollback:** Redeploy previous backend build; legacy `Buyer` columns and `LegacyBuyerCRM` archive remain intact.
- **Backup restore:** Restore `gei_prod_backup_*.dump` into a **new** isolated database (`pg_restore --no-owner --dbname="$RECOVERY_DATABASE_URL"`) and validate before switching `DATABASE_URL`.
- **Future contract template (`backend/prisma/future_contract/20261201000000_contract_drop_legacy_buyer_columns.sql`):** Remains outside `prisma/migrations/` until a separate post-launch release approval.
