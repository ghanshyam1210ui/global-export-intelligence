# GEI QA and Deployment Report

**Report date:** 15 December 2026  
**Repository:** `ghanshyam1210ui/global-export-intelligence`  
**Production main SHA:** `9e9b4ae6e48e5fb72eb2ad60de94daf45eb75c20`

## Release summary

| Area | Evidence | Result |
| --- | --- | --- |
| Source control | Main SHA above; PRs #10 and #11 merged | Pass |
| GitHub main CI | Run #45, all job steps completed with SUCCESS | Pass |
| GitHub PR #12 CI | Run #52 on head `b9bb1165637abcf56909e74b76ca7d13d43b0d76`; all steps passed including discovery empty-state test, Worker proxy tests, isolated DB/Redis, Wrangler dry-run and Docker build | Pass |
| TypeScript / Prisma | Typecheck and Prisma schema validation in CI | Pass |
| Unit + frontend tests | Backend and frontend Vitest suite in CI | Pass |
| Database/queue integration | Isolated PostgreSQL and Redis integration tests in CI | Pass |
| Production build | Root production build in CI | Pass |
| Cloudflare Worker package | Wrangler `deploy --dry-run` in CI | Pass |
| Backend container | Docker image build in CI | Pass |
| Railway backend | Deployment `a56afce1-4e01-41fa-9f45-7410e6017682`, source SHA matches main | Pass |
| Railway Postgres / Redis | Both online, one replica each, no active warning/critical alert | Pass |
| Railway runtime | Three migrations found; no pending migrations; API listening; BullMQ worker initialized | Pass |
| Cloudflare production build check | Earlier build `acbf82ac-b3fd-4ca4-a57c-b7fb7888718a` reported success; latest recorded main check points to build `74ae18a9-f106-4165-abb4-670c13a7cda2` and reports failure. Private build log unavailable. The official Workers Builds API requires a user-scoped token with `Workers Builds Configuration: Edit` and optionally `Workers Scripts: Read` for Worker-tag lookup; account-scoped tokens are not accepted. | Conflicting / not accepted |
| Public frontend + proxy | No successful external HTTP/browser response observed from this execution session | Not verified |
| Authentication / RBAC end-to-end | No signed-in production browser test session available | Not verified |
| Buyer Discovery production smoke | Not run; it can write search history and qualified Buyer/CRM records | Not run |
| CRM ownership isolation | Existing tests reviewed through CI; no live two-user browser test | Not verified in production |
| Reports and downloads | Reports volume exists; no live PDF/XLSX/CSV download test in this session | Not verified |
| Gemini / Serper / Gmail | Variable names present; provider API/OAuth connectivity not confirmed | Not verified |
| Licensed shipment source | ImportYeti key/enablement absent in observed backend variable-name inventory; adapter disabled | Blocked by paid account authorization |
| Backup/restore readiness | No Railway volume backup schedules or existing backups observed; PostgreSQL PITR off | Action required |
| Computer / local Mac access | No local device/desktop permission tool in this session | Unavailable |

## Verified release identifiers

### GitHub
- PR #10: [Harden backend dependency health reporting](https://github.com/ghanshyam1210ui/global-export-intelligence/pull/10), merged as `cace91436fe0c5e00eea62d7e852f168f588dbdc`.
- PR #11: [Make Cloudflare Worker builds reproducible](https://github.com/ghanshyam1210ui/global-export-intelligence/pull/11), merged as `9e9b4ae6e48e5fb72eb2ad60de94daf45eb75c20`.
- CI run #45: [GEI CI](https://github.com/ghanshyam1210ui/global-export-intelligence/actions/runs/49378384208), SUCCESS.

### Railway
- Project: `GLOBAL-EXPORT-INTELLIGENCE-PROD`.
- Environment: `production`.
- Backend deployment: `a56afce1-4e01-41fa-9f45-7410e6017682`.
- Backend URL: https://gei-backend-api-production.up.railway.app
- Health path: `/api/health`.
- Reports volume mount: `/app/backend/storage/reports`.

### Cloudflare
- Worker: `global-export-intelligence`.
- Production Worker URL: https://global-export-intelligence.ghanshyamsahu2457.workers.dev/
- Discovery route: `/discovery`.
- Earlier successful build check: `acbf82ac-b3fd-4ca4-a57c-b7fb7888718a` (active production version not independently confirmed).
- Latest recorded failed build check: `74ae18a9-f106-4165-abb4-670c13a7cda2`; the dashboard log was not accessible from the connected session.
- Repository configuration: root `wrangler.jsonc`; Worker assets directory `frontend/dist/`; backend proxy origin `https://gei-backend-api-production.up.railway.app`.
- Earlier Worker build check `acbf82ac-b3fd-4ca4-a57c-b7fb7888718a` succeeded, but the latest main build check and current PR preview check failed. An external browser/HTTP smoke test of the site and proxied `/api/health` was not available in this execution environment.
- PR build comments reference two different Cloudflare account IDs for a Worker with the same name. Confirm the account that owns the production hostname before changing build settings. The Builds API uses a user-scoped token with `Workers Builds Configuration: Edit`; `Workers Scripts: Read` is needed only for Worker tag lookup.

## Change history in this release sequence

Earlier verified merges:
- PR #7: discovery evidence and diagnostics, optional licensed ImportYeti adapter disabled by default.
- PR #8: preserve source-backed buyer-city provenance.
- PR #9: container healthcheck port follows configured `PORT`; Docker build added to CI.
- PR #10: API health requires both PostgreSQL and Redis; public health omits internal dependency error details; corrected Gemini lifecycle guidance.
- PR #11: Worker-specific build/deploy scripts, pinned Wrangler, non-deploying Worker bundle validation, Cloudflare Build-setting documentation.

Current root README, architecture reference, environment reference, operations runbook and client handover are committed in the repository. See [client handover](client-handover.md) and [operations runbook](operations.md).

## Safety and data integrity

- No production reset, reseed, truncate, destructive migration or ad-hoc SQL was run.
- No schema migration was pending or required for the latest release.
- No production secrets or resolved credentials were copied to this report.
- No email, live campaign or scheduled automation was sent or triggered.
- No new production Discovery search was run.
- Importer qualification remains source-evidence-gated; do not lower the gate to increase output volume.
- The optional ImportYeti adapter remains disabled.

## Acceptance blockers and required authorization

1. **Cloudflare release logs/settings:** grant access through a secure user-scoped Cloudflare Builds API integration/token (`Workers Builds Configuration: Edit`; optionally `Workers Scripts: Read` for Worker-tag lookup), or have the account owner inspect the latest failed build and configure the documented build settings/watch paths. Do not share tokens in chat.
2. **Live browser smoke test:** provide an authorized session/computer-access path for the GEI site, or a supported external browser execution path. Verify the homepage, `/discovery`, authentication and `/api/health` through the Cloudflare Worker.
2. **Authenticated module workflows:** use controlled ADMIN, MEMBER and VIEWER test accounts to verify permissions, two-user CRM/report isolation, Discovery history, reports/downloads, OAuth, and UI actions. Do not use production records as fixtures or trigger mail.
3. **Paid shipment provider:** an authorized ImportYeti account, accepted provider terms and available credits are needed before configuring `IMPORTYETI_API_KEY` and enabling the adapter.
4. **Gmail OAuth:** confirm consent and connection from a controlled Google account; only test connection/refresh, not message sending.
5. **Backups:** choose a Railway-supported backup schedule and/or PostgreSQL PITR under the account's plan. No schedules were enabled because plan costs and retention require owner choice.
6. **Local PC permissions:** the agent session has no local Mac filesystem or desktop-control permission. Only the device owner can grant access through a supported PC/computer-control session; access cannot be self-granted from repository or Railway credentials.

## Release decision

**Backend deployment, main CI and PR #12 GitHub CI are successful. Cloudflare build evidence is conflicting and the current PR preview has failed; GEI is not declared fully client-ready yet** because Cloudflare release status, public frontend/proxy smoke testing, authenticated user workflows, backup/restore readiness and external provider authorization remain unverified or unavailable. This is a bounded acceptance gap, not evidence of a Railway outage.
