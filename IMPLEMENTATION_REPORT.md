# Implementation Report — Hybrid Ownership and Security

## Implemented in source

- Separated global buyer facts from per-user CRM with `BuyerCRM`, and preserved discovery provenance through `DiscoveryResult`.
- Added a migration that copies known-owner CRM data, archives all former denormalized buyer CRM values, backfills attributable campaign log ownership, and keeps unknown-owner history inaccessible. The migration remains unapplied.
- Scoped buyer notes, activity, AI analysis, discovery history, campaigns, Gmail connections, automations/runs, reports/files, notifications, email logs, suppressions, and dashboard data to the authenticated user.
- Limited buyer verification/shared public fact edits and market data writes to administrators; public registration grants only `MEMBER`; the initial admin seed requires an explicitly supplied password.
- Replaced browser token storage with an HttpOnly session cookie and added origin checks. Added secret encryption for Gmail OAuth tokens, a guarded one-time legacy token encryption command, email approval controls, unsubscribe handling, and public URL checks for fetched websites.
- Updated the frontend role controls and dashboard to distinguish shared verified data from personal CRM counts.
- Updated API, database, integration, deployment, and verification documentation.

## Verification performed

See `TEST_REPORT.md`. The schema validates; generated client, backend/frontend types, and production build pass; 12 isolated backend unit tests and 1 frontend UI test pass. The API suite could not bind its local test socket in this execution environment. No database migration, integration test, seed, Redis/Gemini/Gmail call, real email, or deployment was performed.

## Risks and release gates

- The ownership migration removes old Buyer columns after copying to archive/normalized models. Back up, rehearse, and inspect counts before any production approval.
- Historical ownerless rows remain inaccessible until an explicit attribution/retention review; do not assign them to an arbitrary account.
- Existing Gmail token values must be encrypted under the configured key or users must reconnect. Keep the key backed up and stable.
- Email delivery remains a live external side effect; test it only with designated non-production accounts and recipients.
- Website URL validation rejects private address ranges and redirects, but DNS rebinding has not been eliminated by IP pinning; treat untrusted URL fetching as requiring further hardening before production exposure.
- Production launch, backup restore rehearsal, RBAC cross-user integration tests, and live integration verification are outstanding.
