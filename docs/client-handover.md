# GEI Client Handover

**Status date:** 15 December 2026  
**Canonical repository:** [ghanshyam1210ui/global-export-intelligence](https://github.com/ghanshyam1210ui/global-export-intelligence)

## Current release identity

| System | Verified state |
| --- | --- |
| GitHub main | `9e9b4ae6e48e5fb72eb2ad60de94daf45eb75c20` after PR #10 and PR #11 |
| PR #10 | Merged — backend dependency health correctness and Gemini model guidance |
| PR #11 | Merged — Cloudflare build/deploy commands, Worker dry-run CI and Cloudflare setup instructions |
| GitHub main CI | Run #45 SUCCESS; all steps passed, including Wrangler Worker dry-run and backend Docker image build |
| Cloudflare Workers build | Conflicting provider evidence for main: earlier build `acbf82ac-b3fd-4ca4-a57c-b7fb7888718a` reported SUCCESS, but the latest recorded check points to build `74ae18a9-f106-4165-abb4-670c13a7cda2` and reports FAILURE. Cloudflare build logs are inaccessible in this session. The official Workers Builds API requires a **user-scoped** Cloudflare API token with `Workers Builds Configuration: Edit`; `Workers Scripts: Read` is only needed to discover the immutable Worker tag. Account-scoped tokens are not accepted. Supply this through a secure Cloudflare/API integration or a protected CI secret—not chat. |
| Railway backend | Deployment `a56afce1-4e01-41fa-9f45-7410e6017682` SUCCESS on the exact main SHA |
| Railway Redis/Postgres | Both online; one replica each, no crashes or active critical/warning alerts |
| Railway startup | Current backend logged “No pending migrations”, “Global Export Intelligence backend listening” and “BullMQ Automation Worker initialized” |
| Persistent reports volume | Attached at `/app/backend/storage/reports` |
| Railway Worker dashboard | Five observability panels created for backend CPU/memory and Postgres/reports/Redis volume usage; no alert monitors are configured |

## Work completed in this release sequence

- Strengthened source-evidence and importer qualification / diagnostics in earlier merged work.
- Preserved target-city evidence provenance in earlier merged work.
- Fixed container healthcheck port handling and made backend image build part of CI in earlier merged work.
- Made API health require both PostgreSQL and Redis, return 503 if either fails, and avoid returning dependency error detail in public responses.
- Removed unverified Gemini auto-routing guidance and documented current provider verification steps.
- Added dedicated frontend asset build and pinned Wrangler deployment commands.
- Added non-deploying Wrangler bundle validation to GitHub CI.
- Documented Cloudflare Workers Build settings, environment variables and operations.

## What has been verified

- CI run #44 on PR #11 passed all steps, including typecheck, unit/frontend tests, isolated PostgreSQL/Redis integration tests, production build, Wrangler Worker dry-run and Docker image build.
- Railway reports exact main commit deployed and settled successfully; all three production services are online.
- Runtime migration/startup/worker logs were reviewed.
- PostgreSQL and Redis service audits were performed. No critical database finding was reported.
- The public health route has tests for the combined database+Redis condition.
- PR #12 CI run #52 passed the added zero-evidence discovery state and Worker proxy tests, as well as isolated Postgres/Redis integration, Wrangler dry-run and Docker build.

## Not yet accepted as client-ready

The following are explicit outstanding acceptance tests and are not represented as completed:

1. **Live browser/Worker smoke tests:** a direct HTTP/browser fetch of the homepage and proxied `/api/health` could not be completed from the connected execution environment. Cloudflare's latest recorded build check failed (despite an earlier successful build check); neither check proves that the public hostname, SPA route loading, or Worker proxy works end to end.
2. **Cloudflare release status:** resolve the failed main build `74ae18a9-f106-4165-abb4-670c13a7cda2` and failed PR preview build `edfeb011-abcf-4204-b9ce-124d9bdded61` in the Worker dashboard. PR comments reference two distinct Cloudflare account contexts for a Worker with the same name; confirm which account owns the production `workers.dev` hostname before changing either configuration. Programmatic build/log inspection requires a user-scoped token with Workers Builds Configuration Edit and (for Worker tag lookup) Workers Scripts Read.
3. **Authenticated workflows:** there is no authenticated GEI browser session available in this task. Login, role enforcement, Dashboard, Discovery, Buyer DB, CRM, Integrations, Reports, Downloads and user-to-user data isolation still require a real signed-in browser session and controlled test accounts.
4. **Live discovery acceptance:** no new production search was launched. The target acceptance query is Indian Cotton Tote Bags / Textile & Retail / United States / Chicago / IMPORTER. Such a search writes discovery history and may add properly qualified records; it was not run without the authenticated session. Preserve the strict import-evidence gate.
5. **Licensed shipment data:** ImportYeti is optional and disabled. Production variable inventory did not include ImportYeti key/enablement names. An authorized paid account, accepted terms and credits are required before it can be enabled.
6. **Gemini/Gmail/Serper:** variable names were present for Gemini, OAuth and Serper, but no authenticated provider request or OAuth flow was completed. Variable presence alone does not establish connectivity, quota, authorization or deliverability. Do not send email during validation.
7. **Backups:** Railway reports no configured scheduled volume backups and no existing volume backups for the backend, Redis or PostgreSQL. PostgreSQL point-in-time recovery is off. Configure a backup policy through the account plan/dashboard before the production acceptance sign-off; backup policy changes and fees require owner awareness.
8. **PC access:** the current session has no local computer/desktop permission or local Mac filesystem tool. It cannot grant macOS permissions, inspect the user's local clone or operate the browser on the user's behalf.

## Safe next acceptance sequence

1. Main CI run #45 and the latest PR #12 CI run #52 have both completed successfully. PR #12 remains open because its Cloudflare preview check failed.
2. Open the Cloudflare Worker build history, resolve the newest failed build, confirm the actual active production version and hostname. The repository build scripts are ready; the Worker root directory is the repository root, build command is `npm run build:worker`, and deploy command is `npm run deploy:worker`. Also set Cloudflare **Build watch paths** (dashboard-only setting): Include `frontend/*`, `wrangler.jsonc`, `package.json`, `package-lock.json`; exclude `frontend/src/test/*` because unit-test files do not change the deployed Worker assets. This prevents docs-only commits from invoking Worker builds; it does not fix a failed build caused by an invalid command or other Cloudflare configuration.
3. With an authorized browser/PC session, verify the homepage, `/discovery`, authentication, dashboard and proxied `/api/health`.
4. Use dedicated non-production test users to verify ADMIN/MEMBER/VIEWER permissions and shared Buyer vs private CRM/report ownership.
5. Validate PDF/XLSX/CSV report creation, persistent storage and user-scoped downloads.
6. Test Gemini and Gmail OAuth safely; do not send mail, launch campaigns or run scheduled automations.
7. Run the stated discovery query only after reviewing its production data-write behavior; record the actual source-backed results without relaxing importer proof.
8. Arrange protected PostgreSQL and volume backup schedules before formal client sign-off.

## Security and data handling

- No production secrets or resolved database/Redis credentials are in this handover.
- No production reset, manual SQL, destructive migration or reseed was run.
- No email, campaign or scheduled automation was sent/triggered by this release work.
- Do not publish fake leads or infer Importer status from retail/wholesale catalogues.
- Keep user-private CRM, notes, reports and workspace state scoped server-side.

## Relevant provider URLs

- Frontend: https://global-export-intelligence.ghanshyamsahu2457.workers.dev/
- Buyer Discovery: https://global-export-intelligence.ghanshyamsahu2457.workers.dev/discovery
- Backend health: https://gei-backend-api-production.up.railway.app/api/health
- Railway observability: https://railway.com/project/0c176d68-87b2-497d-a984-fd7c15b3ac53/observability?environmentId=f8ea7fbc-6ed9-4cf6-bfd5-a1036d60a4bb

**Release decision:** backend deployment and GitHub CI are successful, but Cloudflare build status is unresolved and full client acceptance remains open until live authenticated smoke tests and backup/provider checks above pass.
