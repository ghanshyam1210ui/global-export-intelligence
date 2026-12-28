# GEI on a free Render web service and Neon Postgres

[Open the Render deployment](https://render.com/deploy?repo=https://github.com/ghanshyam1210ui/global-export-intelligence/tree/gei-free-hosting)

## Deploy a separate instance

1. Use a free Neon project in Oregon. Copy the **direct** PostgreSQL connection string with TLS enabled (pooling off). Use an empty database for a fresh workspace, or a separately restored copy for a migration. Never commit a connection string or put it in a URL.
2. Open the deployment link in the owner's free Render workspace. Review the plan for **both** services. Proceed only when both are free, there is no payment method or paid overage, and there is no payment or verification charge. Stop if a paid resource is proposed. If the workspace already has a free Key Value instance, do not replace it or share its queue.
3. Enter the connection string as the private DATABASE_URL when Render prompts. The start script also uses it as DIRECT_URL unless explicitly set. Render generates session signing secrets and links the private queue. The server applies pending Prisma migrations. It never seeds admin credentials.
4. Verify /api/health on the new HTTPS address, then test sign-in and a report download. The React app and API use the same origin. A fresh workspace requires registration and starts with member accounts. It does not restore existing customers, their roles, or private data.
5. Only after verification and owner review, point the Cloudflare Worker BACKEND_API_ORIGIN at the exact new HTTPS origin without /api. Update the tracked wrangler.jsonc value as well. Set FRONTEND_URL and CORS_ORIGIN on Render to the approved Worker origin. Recheck health, login, session cookies and reports through the Worker.

## Data and limits

Keep the Railway volumes until an export has been restored and checked. Test migration on a copy. Preserve the original token encryption key privately for any migrated Gmail connections, or reconnect Gmail. Configure provider credentials only in the private service settings. Recheck OAuth redirect addresses. Existing disk reports require their own file export. New files on Render use a separate PostgreSQL table and count against the database quota. Report downloads remain scoped to the owner.

Render can sleep when idle. Background jobs may run late and free Key Value can lose queued work on restart. Never rely on this setup for guaranteed delivery or unattended campaigns. External search and AI provider quotas are separate. Keep automated sends disabled until reviewed.

The deployment link creates a separate service. It does not change the current production Worker, delete any volumes, or switch live traffic.
