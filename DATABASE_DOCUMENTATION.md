# Global Export Intelligence — Database and Ownership Model

**Engine:** PostgreSQL  
**ORM:** Prisma ORM 6 (installed package observed: 6.19.3)  
**Expand migration:** `backend/prisma/migrations/20261125100000_hybrid_data_ownership/migration.sql`  
**Future contract template:** `backend/prisma/future_contract/20261201000000_contract_drop_legacy_buyer_columns.sql`

## Shared and private data

- `Buyer` retains public company data and shared verification state. Its original single-owner CRM columns remain in the database during the expand and validation period.
- `BuyerCRM` holds per-user favorites, follow-up state/date, tags, segments, and AI score/category only when a legacy creator is explicitly known.
- `DiscoveryResult` preserves each legacy Buyer-to-DiscoverySearch relationship while the original `Buyer.searchId` column and FK remain in place.
- `LegacyBuyerCRM` keeps an initial copy of the old Buyer CRM values and owner id for every buyer, including null-owner rows. The model is excluded from Prisma Client with `@@ignore`, has no application API, and remains in place after the future contract stage for controlled reconciliation.
- Existing notes and activities are not updated. Existing analyses receive a nullable `userId` column but remain ownerless; the buyer creator is not treated as proof of analysis authorship.
- Campaign logs are attributed only through an owned campaign. Null-owner campaign, report, automation, notification, search, template, suppression, note, activity, and analysis rows are not assigned to arbitrary users.

## Expand/backfill migration behavior

The currently applicable migration is additive: it creates new tables/indexes/relationships and nullable ownership columns; performs backfills; checks row/value equivalence; and commits inside an explicit PostgreSQL transaction. It does **not** remove old Buyer columns, old Buyer FKs/indexes, or the existing global email-suppression index. The old Buyer fields/relations remain marked `@ignore` in `schema.prisma`: they stay represented in the database contract but are omitted from Prisma Client. The global suppression uniqueness remains during expansion, so independent same-email suppressions across users remain temporarily constrained until an approved contract migration.

Preflight, baseline, and post-backfill SQL are under `backend/prisma/validation/`. Run them only against an isolated staging restore, never as part of a production application startup. The post-backfill validator is intended to run while app and worker writers are stopped and before the new application is started.

The contract SQL is deliberately outside `backend/prisma/migrations/`. Prisma `migrate deploy` will not discover it. Before a future contract, remove the ignored legacy fields/relations from `schema.prisma` and create/review a new tracked Prisma migration; the manual SQL file is a reference template only. Do not promote or run it until validation evidence, backup/restore rehearsal, retention decision, and release approval are complete.

## Null owners and old history

Null-owner history is preserved as null. The migration does not infer AI-analysis author from `Buyer.createdById`; existing AI analyses remain hidden from per-user APIs until reliable authorship evidence is independently found. `BuyerCRM` backfill applies only where `createdById IS NOT NULL`; all Buyer CRM values are additionally copied to `LegacyBuyerCRM` for reconciliation.

Exact record counts require a database query and were not measured here. Use the baseline SQL before and after the staging migration and save outputs with the rehearsal record.

## Prisma migration transaction behavior

Verified locally from project files: the migration provider is PostgreSQL, `backend/package.json` invokes `prisma migrate deploy`, and the installed Prisma package is 6.19.3. The pending migration file has explicit `BEGIN`/`COMMIT`. Prisma's ORM 6 guidance states PostgreSQL migrations are not automatically wrapped in a transaction; PostgreSQL transactions are opted into by adding those boundaries. This behavior was not tested against a database in this project. See [Prisma's migration transaction guidance](https://www.prisma.io/blog/prisma-migrate-dx-primitives).

## Backup, restoration, rehearsal, and rollback

1. Take a provider snapshot/PITR point and a custom-format `pg_dump`; store it encrypted with restricted access. Export roles/grants separately if required by the provider. Example commands (not run here):
   ```bash
   pg_dump --format=custom --file="$BACKUP_FILE" "$SOURCE_DATABASE_URL"
   pg_restore --list "$BACKUP_FILE"
   pg_restore --no-owner --dbname="$RESTORE_DATABASE_URL" "$BACKUP_FILE"
   ```
   `$RESTORE_DATABASE_URL` must target a newly created isolated staging database, never production.
2. Verify the restore before using it; never restore over production during rehearsal.
3. Stop app/worker writers in staging. Run `hybrid_ownership_preflight.sql`, capture `hybrid_ownership_baseline.sql`, and inspect duplicate groups and null-owner counts. Example read-only commands (not run here):
   ```bash
   psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_preflight.sql
   psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_baseline.sql
   ```
4. Confirm the pending migration list in staging. Apply the expand migration to staging only. Then run the post-backfill validator and compare baseline counts for notes, activities, campaigns, reports, automations, notifications, suppressions, and all other unchanged legacy tables:
   ```bash
   psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f backend/prisma/validation/hybrid_ownership_backfill_validation.sql
   ```
5. Exercise the new application and RBAC against staging; keep the original Buyer fields and `LegacyBuyerCRM` intact through a validation window.
6. Before production, create a new verified backup, schedule a writer/worker maintenance window, validate the exact pending migration list, and obtain database-owner release approval.
7. If the expand migration fails, explicit transaction boundaries are intended to roll back its DDL and data changes on PostgreSQL. Confirm actual state through the approved operator runbook before retrying. If deployment succeeds and later application writes occur, prefer a forward repair or a controlled application rollback with data reconciliation; restoring a snapshot over the current database would lose post-snapshot writes.
8. Treat the contract SQL as a later, separately approved change. It drops obsolete Buyer columns and the old global suppression index; it is not part of the current Prisma migration set.

No database connection, migration, seed, or database-writing test was run while preparing this design.
