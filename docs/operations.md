# GEI Operations Runbook

## Before a release

1. Fetch latest `main`; branch from it and review the complete diff.
2. Run schema validation, typecheck, unit tests, isolated integration tests and production build.
3. Inspect every migration. It must be backward-compatible, additive, reversible at the application level and must not drop, truncate, reseed or overwrite live records.
4. Confirm GitHub CI is green before merge.
5. Confirm Railway source commit and deployment logs after merge. Do not infer successful deployment from a merged PR.
6. Deploy Cloudflare only with an authenticated account. Retain Worker vars/secrets and verify frontend + proxied `/api/health`.

## Backups and recovery

- Use Railway's managed PostgreSQL backup/restore controls or a securely stored `pg_dump` created by an authorized operator before schema changes.
- Store backups outside the app's report volume and protect them with restricted access/encryption.
- Record the backup timestamp and verify that restore procedures are documented before release.
- If a release fails, roll the app back to the last successful deployment. Additive nullable columns can remain in place; do not remove them during app rollback.
- Restore database data only for an actual data-loss incident and after explicit approval. Never use a reset/reseed as a rollback mechanism.

## Discovery support

- Review `DiscoverySearch.diagnostics` to see query-level raw hits, domains, fetch status, parse success, exclusion reasons, candidate types, importer proof, country mismatches, AI failures, duplicate counts, potential prospects and RFQs.
- The optional ImportYeti adapter is disabled by default. When enabled for a U.S. IMPORTER search it makes one bounded request (maximum 10 rows), reports credit usage and remaining credits, and stores the ImportYeti company profile as evidence only. Do not treat provider website candidates as official websites until independently verified.
- A verified importer requires retrieved source text connecting import activity, product and target destination.
- Prospects require independent product/procurement and target-market evidence. They remain potential until separately verified.
- RFQs remain separate, public and unverified.
- Diagnose zero-result runs using source coverage; never make up a buyer or reduce the importer evidence gate solely to increase counts.

## Email and queue guardrails

- Test OAuth, token encryption and refresh without sending mail.
- Never approve or launch campaign sends during automated QA.
- Keep suppression/unsubscribe, daily/hourly rate limits and audit logging active.
- Test BullMQ using dedicated Redis; do not launch production automation for smoke testing.

## Infrastructure signals

- Backend health: `/api/health`.
- Confirm PostgreSQL and Redis are healthy and have no crash loops.
- Check mounted report storage path and permissions.
- Compare the exact deployed commit SHA with the merged `main` SHA.
- Review Cloudflare Worker logs/version and verify `/api/health` is proxied to the intended Railway origin.
