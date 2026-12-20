import { Router } from 'express';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import { env, integrationAvailability } from '../config/env.js';
import { checkDatabaseConnection, prisma } from '../config/prisma.js';
import { checkRedisConnection } from '../config/redis.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../middleware/audit.js';
import { checkMailbox, consumeGmailOAuthState, getGmailAuthUrl, handleGmailCallback } from '../services/gmail.service.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

const router = Router();

const updateUserRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']).optional(),
  isActive: z.boolean().optional(),
});

// ============================================================================
// NOTIFICATIONS (Phase 11)
// ============================================================================

router.get('/notifications', requireAuth, async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json({ success: true, data: notifications });
});

router.post('/notifications/:id/read', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const updated = await prisma.notification.updateMany({
    where: { id: String(req.params.id), userId: req.user!.id },
    data: { isRead: true },
  });
  if (!updated.count) throw new NotFoundError('Notification not found');
  res.json({ success: true, data: updated });
});

router.post('/notifications/read-all', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user!.id, isRead: false },
    data: { isRead: true },
  });
  res.json({ success: true, message: 'All notifications marked as read' });
});

// ============================================================================
// INTEGRATIONS (Phase 12)
// ============================================================================

router.get('/integrations', requireAuth, async (req, res) => {
  const [configs, gmailConn] = await Promise.all([
    prisma.integrationConfig.findMany({ orderBy: { category: 'asc' } }),
    prisma.gmailConnection.findUnique({ where: { userId: req.user!.id }, select: { emailAddress: true, isConnected: true, lastSyncAt: true } }),
  ]);

  const enriched = configs.map((c) => {
    let envConfigured = c.isConfigured;
    if (c.providerKey === 'gemini_ai') envConfigured = integrationAvailability.gemini;
    if (c.providerKey === 'gmail_oauth') envConfigured = integrationAvailability.gmail;
    if (c.providerKey === 'serper_search') envConfigured = integrationAvailability.serper;
    if (c.providerKey === 'supabase_storage') envConfigured = integrationAvailability.supabase;
    return {
      ...c,
      isConfigured: envConfigured,
      isConnected: c.providerKey === 'gmail_oauth' ? Boolean(gmailConn?.isConnected) : c.isConnected,
      ...(c.providerKey === 'gmail_oauth' ? { gmailAccount: gmailConn } : {}),
    };
  });

  res.json({ success: true, data: enriched });
});

router.post('/integrations/:providerKey/test', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const providerKey = String(req.params.providerKey);
  if (req.user!.role === 'VIEWER') throw new ForbiddenError('Viewers cannot run integration tests');
  if (providerKey !== 'gmail_oauth' && req.user!.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can test platform-wide integrations');
  }
  let ok = false;
  let message = '';

  if (providerKey === 'postgresql') {
    const db = await checkDatabaseConnection();
    ok = db.ok;
    message = db.ok ? 'PostgreSQL connection healthy' : db.error || 'Connection failed';
  } else if (providerKey === 'redis') {
    const rd = await checkRedisConnection();
    ok = rd.ok;
    message = rd.ok ? 'Redis PONG received' : rd.error || 'Redis unreachable';
  } else if (providerKey === 'gemini_ai') {
    if (!integrationAvailability.gemini) {
      ok = false;
      message = 'GEMINI_API_KEY is not set in environment variables';
    } else {
      try {
        const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
        const result = await ai.models.generateContent({
          model: env.GEMINI_MODEL,
          contents: 'Reply with OK',
        });
        ok = Boolean(result.text);
        message = ok ? `Gemini ${env.GEMINI_MODEL} responded` : 'Empty response from Gemini';
      } catch (err) {
        ok = false;
        message = 'Gemini connection failed; verify the integration settings and provider status.';
      }
    }
  } else if (providerKey === 'gmail_oauth') {
    const conn = await prisma.gmailConnection.findUnique({ where: { userId: req.user!.id } });
    if (!integrationAvailability.gmail) {
      message = 'Gmail OAuth configuration is incomplete.';
    } else if (!conn?.isConnected) {
      message = 'Connect your Gmail account first.';
    } else {
      try {
        ok = await checkMailbox(conn);
        message = ok ? 'Google confirmed the linked account. No email was sent.' : 'The linked Google account does not match. Reconnect Gmail.';
      } catch {
        message = 'Google could not confirm the linked account. Retry or reconnect Gmail.';
      }
    }
  } else if (providerKey === 'web_discovery') {
    ok = true;
    message = 'Public web discovery provider ready';
  } else if (providerKey === 'serper_search') {
    if (!integrationAvailability.serper) {
      ok = false;
      message = 'SERPER_API_KEY is not set in environment variables';
    } else {
      try {
        const response = await fetch('https://google.serper.dev/search', {
          method: 'POST',
          headers: {
            'X-API-KEY': env.SERPER_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ q: 'B2B importer wholesale', num: 1 }),
          signal: AbortSignal.timeout(env.DISCOVERY_REQUEST_TIMEOUT_MS),
        });

        if (!response.ok) {
          ok = false;
          if (response.status === 401 || response.status === 403) {
            message = `Serper rejected the API credentials or access (HTTP ${response.status}). Verify the API key and account status.`;
          } else if (response.status === 429) {
            message = 'Serper rate limit or search quota reached (HTTP 429). Check the Serper account quota.';
          } else if (response.status >= 500) {
            message = `Serper service is temporarily unavailable (HTTP ${response.status}). Try again later.`;
          } else {
            message = `Serper rejected the test request (HTTP ${response.status}). Check the integration settings.`;
          }
        } else {
          const payload: unknown = await response.json();
          const hasExpectedShape =
            typeof payload === 'object' &&
            payload !== null &&
            'organic' in payload &&
            Array.isArray((payload as { organic?: unknown }).organic);
          ok = hasExpectedShape;
          message = ok
            ? 'Serper API connection successful'
            : 'Serper returned an unexpected response format.';
        }
      } catch (err) {
        ok = false;
        message = err instanceof Error && err.name === 'TimeoutError'
          ? 'Serper API request timed out. Try again later.'
          : 'Serper network request failed. Check backend network access and try again.';
      }
    }
  } else if (providerKey === 'supabase_storage') {
    ok = integrationAvailability.supabase;
    message = ok ? 'Supabase Storage configured' : 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set';
  } else {
    throw new NotFoundError('Unknown integration provider');
  }

  if (providerKey !== 'gmail_oauth') {
    await prisma.integrationConfig.updateMany({
      where: { providerKey },
      data: { isConnected: ok, lastTestedAt: new Date(), lastError: ok ? null : message },
    });
  }

  res.json({ success: true, data: { providerKey, ok, message } });
});

router.get('/integrations/gmail/auth-url', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const url = await getGmailAuthUrl(req.user!.id);
  res.json({ success: true, data: { url } });
});

router.get('/integrations/gmail/callback', async (req, res) => {
  const code = String(req.query.code ?? '');
  const state = String(req.query.state ?? '');

  if (!code || !state || !/^[a-f0-9]{64}$/.test(state)) {
    res.status(400).send('Missing or invalid OAuth code/state');
    return;
  }

  const userId = await consumeGmailOAuthState(state);
  await handleGmailCallback(code, userId);
  res.redirect(`${env.FRONTEND_URL}/integrations?gmail=connected`);
});

router.post('/integrations/gmail/disconnect', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  await prisma.gmailConnection.deleteMany({ where: { userId: req.user!.id } });
  res.json({ success: true, message: 'Gmail disconnected' });
});

// ============================================================================
// ADMIN PANEL (Phase 11)
// ============================================================================

router.get('/admin/users', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      fullName: true,
      companyName: true,
      role: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ success: true, data: users });
});

router.patch('/admin/users/:id', requireAuth, requireRole('ADMIN'), validateBody(updateUserRoleSchema), async (req, res) => {
  const id = String(req.params.id);
  const body = req.body as z.infer<typeof updateUserRoleSchema>;

  const updated = await prisma.user.update({
    where: { id },
    data: body,
    select: { id: true, email: true, fullName: true, role: true, isActive: true },
  });

  await recordAuditLog({
    userId: req.user!.id,
    action: 'ADMIN_USER_UPDATED',
    resource: 'User',
    resourceId: id,
    ipAddress: req.ip,
    details: body,
  });

  res.json({ success: true, data: updated });
});

router.get('/admin/system', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const [
    dbHealth,
    redisHealth,
    usersCount,
    buyersCount,
    analysesCount,
    failedRunsCount,
    reportsCount,
    auditLogs,
  ] = await Promise.all([
    checkDatabaseConnection(),
    checkRedisConnection(),
    prisma.user.count(),
    prisma.buyer.count(),
    prisma.aIAnalysis.count(),
    prisma.automationRun.count({ where: { status: 'FAILED' } }),
    prisma.report.count(),
    prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { user: { select: { email: true, fullName: true } } },
    }),
  ]);

  res.json({
    success: true,
    data: {
      health: {
        database: dbHealth,
        redis: redisHealth,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      },
      stats: {
        usersCount,
        buyersCount,
        analysesCount,
        failedRunsCount,
        reportsCount,
      },
      auditLogs,
    },
  });
});

export default router;
