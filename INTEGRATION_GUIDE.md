# Global Export Intelligence (GEI) — Integration Guide

## 1. PostgreSQL 16 & Redis (Local / Managed)
- Configure `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `REDIS_HOST`, and `REDIS_PORT` in the backend environment. The database URL is required; there is no personal-database default.
- Test from the UI under **Integrations** -> **Test Connection** or `GET /api/health`.
- Redis enables BullMQ recurring schedules and OAuth state storage. Without Redis, manual automations can fall back to in-process execution, but recurring schedules and Gmail OAuth state are unavailable.

## 2. Google Gemini AI (Buyer Intelligence)
1. Create an API key in [Google AI Studio](https://aistudio.google.com/).
2. Set `GEMINI_API_KEY` and a supported `GEMINI_MODEL` in the backend environment.
3. Restart the backend and click **Test Connection** on **Google Gemini AI** in the Integrations page.

## 3. Gmail API OAuth 2.0 (Outreach Campaigns)
1. In Google Cloud Console, enable the **Gmail API** and create an **OAuth 2.0 Web Application** credential.
2. Add Authorized Redirect URI: `http://localhost:4000/api/integrations/gmail/callback` (or your production domain callback).
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and a stable private `TOKEN_ENCRYPTION_KEY` (32 bytes, encoded as hex or base64) in the backend environment. Back up the encryption key separately; rotating or losing it requires reauthorizing Gmail connections.
4. In the GEI UI, open **Integrations** -> **Connect Gmail OAuth** to authorize your sender account.
5. Campaigns are private to their owner and require approval by a different administrator before sending. Test only with an account and recipients explicitly designated for testing; the application does not provide a dry-run sender mode.

## 4. Buyer Discovery Providers
- **Built-in**: Public web discovery + Cheerio website metadata extractor works out of the box.
- **Optional Enhanced Search**: Set `SERPER_API_KEY` (Serper.dev) or `SERPAPI_KEY` (SerpAPI) in `backend/.env` for higher-volume search results.

## 5. Supabase Storage (Optional Report Archiving)
- Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET` in `backend/.env`. By default, reports are stored locally in `backend/storage/reports`.
