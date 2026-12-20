import { google } from 'googleapis';
import { randomBytes } from 'node:crypto';
import { createHmac, timingSafeEqual } from 'node:crypto';
import * as cheerio from 'cheerio';
import { getRedisConnection } from '../config/redis.js';
import { env, integrationAvailability } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { AppError, BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { decryptSecret, protectSecret } from '../utils/secret-storage.js';

export function createUnsubscribeToken(userId: string, email: string): string {
  const payload = Buffer.from(JSON.stringify({ userId, email: email.toLowerCase(), expiresAt: Date.now() + 180 * 24 * 60 * 60 * 1000 })).toString('base64url');
  const signature = createHmac('sha256', env.JWT_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyUnsubscribeToken(token: string): { userId: string; email: string } | null {
  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length) return null;
  const expected = createHmac('sha256', env.JWT_SECRET).update(payload).digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { userId?: unknown; email?: unknown; expiresAt?: unknown };
    if (typeof data.userId !== 'string' || typeof data.email !== 'string' || typeof data.expiresAt !== 'number' || data.expiresAt <= Date.now()) return null;
    return { userId: data.userId, email: data.email.toLowerCase() };
  } catch { return null; }
}

function createOAuth2Client() {
  if (!integrationAvailability.gmail) {
    throw new AppError(
      'Gmail OAuth 2.0 is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in environment variables.',
      503,
      'INTEGRATION_NOT_CONFIGURED',
    );
  }
  return new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

type Mailbox = { accessToken: string | null; refreshToken: string | null; tokenExpiry: Date | null; emailAddress: string };

function mailboxClient(conn: Mailbox) {
  const auth = createOAuth2Client();
  const access = decryptSecret(conn.accessToken);
  if (!access) throw new BadRequestError('Reconnect Gmail in Integrations');
  auth.setCredentials({
    access_token: access, refresh_token: decryptSecret(conn.refreshToken) ?? undefined,
    expiry_date: conn.tokenExpiry?.getTime(),
  });
  return auth;
}

export async function checkMailbox(conn: Mailbox) {
  const auth = mailboxClient(conn);
  const profile = await google.oauth2({ version: 'v2', auth }).userinfo.get({}, { timeout: 8000, retry: false });
  return profile.data.email?.toLowerCase() === conn.emailAddress.toLowerCase();
}

// Only a designated active administrator can act as the platform recovery sender.
export async function recoverySender() {
  const email = env.GEI_RECOVERY_SENDER?.trim().toLowerCase();
  if (!email || !integrationAvailability.gmail) return null;
  return prisma.gmailConnection.findFirst({
    where: {
      emailAddress: { equals: email, mode: 'insensitive' }, isConnected: true, accessToken: { not: null },
      user: { isActive: true, role: 'ADMIN', email: { equals: email, mode: 'insensitive' } },
    },
    select: { accessToken: true, refreshToken: true, emailAddress: true, tokenExpiry: true },
  });
}

export async function deliverRecoveryCode(
  sender: NonNullable<Awaited<ReturnType<typeof recoverySender>>>, recipient: string, code: string,
) {
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(recipient)) throw new BadRequestError('Invalid recipient');
  const auth = mailboxClient(sender);
  const raw = Buffer.from([
    'From: ' + sender.emailAddress.replace(/[\r\n]/g, ''), 'To: ' + recipient,
    'Subject: Your Global Export Intelligence recovery code',
    'Content-Type: text/plain; charset=utf-8', '',
    'Use this code in Forgot password on your GEI sign-in screen within 15 minutes.', '', code, '',
    'Never share this code. If you did not request a reset, ignore this email. Your password has not changed.',
  ].join('\r\n')).toString('base64url');
  const response = await google.gmail({ version: 'v1', auth }).users.messages.send({
    userId: 'me', requestBody: { raw },
  }, { timeout: 10000, retry: false });
  if (!response.data.id) throw new Error('Recovery email was not accepted');
}

export async function getGmailAuthUrl(userId: string): Promise<string> {
  const oauth2Client = createOAuth2Client();
  const redis = getRedisConnection();

  if (redis.status === 'wait') {
    await redis.connect();
  }

  const state = randomBytes(32).toString('hex');
  const stored = await redis.set(
    `gei:gmail-oauth:state:${state}`,
    userId,
    'EX',
    600,
    'NX',
  );

  if (stored !== 'OK') {
    throw new AppError('Could not create Gmail OAuth state', 503, 'OAUTH_STATE_ERROR');
  }

  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    state,
  });
}

export async function consumeGmailOAuthState(state: string): Promise<string> {
  const redis = getRedisConnection();

  if (redis.status === 'wait') {
    await redis.connect();
  }

  const userId = await redis.eval(
    "local value = redis.call('GET', KEYS[1]); if value then redis.call('DEL', KEYS[1]); end; return value",
    1,
    `gei:gmail-oauth:state:${state}`,
  );

  if (typeof userId !== 'string' || !userId) {
    throw new UnauthorizedError('Invalid, expired, or already-used Gmail OAuth state');
  }

  return userId;
}

export async function handleGmailCallback(code: string, userId: string) {
  const oauth2Client = createOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
  const userInfo = await oauth2.userinfo.get();
  const emailAddress = userInfo.data.email;

  if (!emailAddress) {
    throw new BadRequestError('Could not retrieve Gmail address from Google OAuth');
  }

  const connection = await prisma.gmailConnection.upsert({
    where: { userId },
    update: {
      emailAddress,
      accessToken: protectSecret(tokens.access_token) ?? undefined,
      refreshToken: tokens.refresh_token ? protectSecret(tokens.refresh_token) : undefined,
      tokenExpiry: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      isConnected: true,
      lastSyncAt: new Date(),
    },
    create: {
      userId,
      emailAddress,
      accessToken: protectSecret(tokens.access_token),
      refreshToken: protectSecret(tokens.refresh_token),
      tokenExpiry: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      isConnected: true,
      lastSyncAt: new Date(),
    },
  });

  return { emailAddress: connection.emailAddress, isConnected: connection.isConnected, lastSyncAt: connection.lastSyncAt };
}

export function interpolateTemplate(
  template: string,
  variables: Record<string, string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => variables[key] ?? '');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

export function sanitizeEmailHtml(template: string, variables: Record<string, string>): string {
  const interpolated = template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => escapeHtml(variables[key] ?? ''));
  const $ = cheerio.load(interpolated);
  const allowedTags = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'a']);
  $('script,style,iframe,object,embed,svg,math').remove();
  $('*').each((_index, element) => {
    if (element.type !== 'tag') return;
    const tag = element.name.toLowerCase();
    if (tag === 'html' || tag === 'head' || tag === 'body') return;
    const node = $(element);
    if (!allowedTags.has(tag)) {
      node.replaceWith(node.contents());
      return;
    }
    const href = tag === 'a' ? node.attr('href') : undefined;
    node.attr({});
    for (const attribute of Object.keys(element.attribs ?? {})) node.removeAttr(attribute);
    if (href && /^(https?:|mailto:)/i.test(href)) {
      node.attr('href', href);
      node.attr('rel', 'noopener noreferrer');
    }
  });
  return $('body').html() ?? '';
}

export function getEmailRateLimitReason(hourlySentCount: number, dailySentCount: number): 'HOURLY' | 'DAILY' | null {
  if (hourlySentCount >= env.EMAIL_RATE_LIMIT_PER_HOUR) return 'HOURLY';
  if (dailySentCount >= env.EMAIL_DAILY_LIMIT) return 'DAILY';
  return null;
}

export async function sendApprovedCampaign(campaignId: string, userId: string) {
  const campaign = await prisma.emailCampaign.findFirst({
    where: { id: campaignId, userId },
    include: {
      logs: {
        include: { buyer: true },
      },
    },
  });

  if (!campaign) {
    throw new NotFoundError('Campaign not found');
  }

  if (campaign.status !== 'APPROVED' || !campaign.approvedById || campaign.approvedById === userId) {
    throw new BadRequestError('Campaign must be explicitly approved before sending');
  }

  const gmailConn = await prisma.gmailConnection.findUnique({ where: { userId } });
  if (!gmailConn || !gmailConn.isConnected || !gmailConn.accessToken) {
    throw new AppError(
      'Gmail account is not connected. Connect your Gmail account via OAuth 2.0 in Integrations first.',
      400,
      'GMAIL_NOT_CONNECTED',
    );
  }

  const accessToken = decryptSecret(gmailConn.accessToken);
  const refreshToken = decryptSecret(gmailConn.refreshToken);
  if (!accessToken) throw new AppError('Gmail credentials require reconnection before sending.', 409, 'GMAIL_REAUTH_REQUIRED');

  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken ?? undefined,
  });

  oauth2Client.on('tokens', (tokens) => {
    void prisma.gmailConnection.update({
      where: { userId },
      data: {
        ...(tokens.access_token ? { accessToken: protectSecret(tokens.access_token) ?? undefined } : {}),
        ...(tokens.refresh_token ? { refreshToken: protectSecret(tokens.refresh_token) ?? undefined } : {}),
        ...(tokens.expiry_date ? { tokenExpiry: new Date(tokens.expiry_date) } : {}),
        lastSyncAt: new Date(),
      },
    }).catch(() => {});
  });

  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
  const sender = await prisma.user.findUnique({ where: { id: userId } });

  // Enforce both hourly and rolling 24-hour per-user limits before claiming the campaign.
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);
  const [recentSentCount, recentDailySentCount] = await Promise.all([
    prisma.emailLog.count({ where: { status: 'SENT_CONFIRMED', sentAt: { gte: oneHourAgo }, userId } }),
    prisma.emailLog.count({ where: { status: 'SENT_CONFIRMED', sentAt: { gte: oneDayAgo }, userId } }),
  ]);
  const rateLimitReason = getEmailRateLimitReason(recentSentCount, recentDailySentCount);
  if (rateLimitReason === 'HOURLY') {
    throw new AppError(
      `Hourly email rate limit (${env.EMAIL_RATE_LIMIT_PER_HOUR}/hr) reached. Try again later.`,
      429,
      'EMAIL_RATE_LIMIT',
    );
  }
  if (rateLimitReason === 'DAILY') {
    throw new AppError(
      `Daily email limit (${env.EMAIL_DAILY_LIMIT}/day) reached. Try again after the rolling 24-hour window resets.`,
      429,
      'EMAIL_DAILY_LIMIT',
    );
  }

  const claimed = await prisma.emailCampaign.updateMany({
    where: { id: campaign.id, userId, status: 'APPROVED', approvedById: { not: userId } },
    data: { status: 'SENDING' },
  });
  if (!claimed.count) throw new BadRequestError('Campaign is already being processed or approval is no longer valid');

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let rateLimited = false;

  for (const log of campaign.logs) {
    if (log.status === 'SENT_CONFIRMED') continue;
    const hourlyLimitReached = recentSentCount + sentCount >= env.EMAIL_RATE_LIMIT_PER_HOUR;
    const dailyLimitReached = recentDailySentCount + sentCount >= env.EMAIL_DAILY_LIMIT;
    if (hourlyLimitReached || dailyLimitReached) {
      rateLimited = true;
      break;
    }

    // Check suppression list
    const suppressed = await prisma.emailSuppression.findFirst({
      where: { email: log.recipientEmail.toLowerCase(), OR: [{ userId }, { userId: null }] },
    });
    if (suppressed) {
      await prisma.emailLog.update({
        where: { id: log.id },
        data: { status: 'SUPPRESSED', errorMessage: `Suppressed: ${suppressed.reason}` },
      });
      skippedCount++;
      continue;
    }

    // Duplicate send prevention within 7 days for same campaign/buyer
    const recentDup = await prisma.emailLog.findFirst({
      where: {
        id: { not: log.id },
        recipientEmail: log.recipientEmail.toLowerCase(),
        userId,
        status: 'SENT_CONFIRMED',
        sentAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
    });

    if (recentDup) {
      await prisma.emailLog.update({
        where: { id: log.id },
        data: { status: 'DUPLICATE_SKIPPED', errorMessage: 'Recently contacted within 7 days' },
      });
      skippedCount++;
      continue;
    }

    const vars = {
      contactPerson: log.buyer.contactPerson || 'Procurement Team',
      companyName: log.buyer.companyName,
      country: log.buyer.country,
      industry: log.buyer.industry || 'Trade',
      productName: log.buyer.productsHandled[0] || 'Export Products',
      senderName: sender?.fullName || 'Export Team',
      senderCompany: sender?.companyName || 'Indian Exporter',
    };

    const subject = interpolateTemplate(campaign.subject, vars).replace(/[\r\n]+/g, ' ').trim();
    const unsubscribeToken = createUnsubscribeToken(userId, log.recipientEmail);
    const unsubscribeUrl = `${env.BACKEND_PUBLIC_URL.replace(/\/$/, '')}/api/campaigns/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
    const bodyHtml = `${sanitizeEmailHtml(campaign.bodyHtml, vars)}<hr><p style="font-size:12px;color:#64748b">You received this message as a business contact. <a href="${unsubscribeUrl}">Unsubscribe</a></p>`;
    if (!/^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(log.recipientEmail)) {
      await prisma.emailLog.update({ where: { id: log.id }, data: { status: 'FAILED', errorMessage: 'Recipient address is invalid.' } });
      failedCount++;
      continue;
    }

    const rawMessage = [
      `From: ${gmailConn.emailAddress.replace(/[\r\n]+/g, '')}`,
      `To: ${log.recipientEmail}`,
      `Subject: ${subject}`,
      `List-Unsubscribe: <${unsubscribeUrl}>`,
      'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      bodyHtml,
    ].join('\r\n');

    const encodedMessage = Buffer.from(rawMessage)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    try {
      const response = await gmail.users.messages.send({
        userId: 'me',
        requestBody: { raw: encodedMessage },
      });

      await prisma.emailLog.update({
        where: { id: log.id },
        data: {
          status: 'SENT_CONFIRMED',
          gmailMessageId: response.data.id ?? null,
          gmailThreadId: response.data.threadId ?? null,
          sentAt: new Date(),
          followUpDueAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        },
      });

      await prisma.buyerActivity.create({
        data: {
          buyerId: log.buyerId,
          userId,
          action: 'EMAIL_SENT',
          description: `Outreach email sent via Gmail (${subject})`,
        },
      });

      sentCount++;
    } catch (err) {
      await prisma.emailLog.update({
        where: { id: log.id },
        data: {
          status: 'FAILED',
          errorMessage: 'Gmail delivery failed; reconnect or review the provider status before retrying.',
        },
      });
      failedCount++;
    }
  }

  const finalStatus = rateLimited ? 'PAUSED' : failedCount > 0 && sentCount === 0 ? 'FAILED' : 'COMPLETED';
  const updatedCampaign = await prisma.emailCampaign.update({
    where: { id: campaign.id, userId },
    data: {
      status: finalStatus,
      sentCount,
      failedCount,
      skippedCount,
      completedAt: rateLimited ? null : new Date(),
    },
  });

  await prisma.notification.create({
    data: {
      userId,
      type: 'EMAIL_CAMPAIGN_STATUS',
      title: `Campaign "${campaign.name}" ${finalStatus}`,
      message: `Sent: ${sentCount}, Skipped: ${skippedCount}, Failed: ${failedCount}.`,
      link: '/campaigns',
    },
  });

  return updatedCampaign;
}
