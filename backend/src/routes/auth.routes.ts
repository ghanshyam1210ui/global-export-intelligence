import crypto from 'crypto';
import { getRedisConnection } from '../config/redis.js';
import { deliverRecoveryCode, recoverySender } from '../services/gmail.service.js';
import { logger } from '../utils/logger.js';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { hashToken, requireAuth, signAccessToken } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../middleware/audit.js';
import { BadRequestError, ConflictError, UnauthorizedError } from '../utils/errors.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  companyName: z.string().max(150).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(128),
  newPassword: z.string().min(8).max(128),
});

const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  companyName: z.string().max(150).nullable().optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

router.post('/register', validateBody(registerSchema), async (req, res) => {
  const { email, password, fullName, companyName } = req.body as z.infer<typeof registerSchema>;
  const normalizedEmail = email.toLowerCase().trim();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  // Public self-registration never grants platform administrator privileges.
  const role = 'MEMBER' as const;
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: fullName.trim(),
        companyName: companyName?.trim() || null,
        role,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        companyName: true,
        role: true,
        createdAt: true,
      },
    });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const rawSessionId = crypto.randomUUID();
    const session = await tx.session.create({
      data: {
        id: rawSessionId,
        userId: user.id,
        tokenHash: hashToken(rawSessionId),
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt,
      },
    });

    return { user, session };
  });

  const token = signAccessToken({
    userId: result.user.id,
    role: result.user.role,
    sessionId: result.session.id,
  });

  res.cookie('gei_token', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  await recordAuditLog({
    userId: result.user.id,
    action: 'USER_REGISTERED',
    resource: 'User',
    resourceId: result.user.id,
    ipAddress: req.ip,
    details: { role: result.user.role },
  });

  res.status(201).json({
    success: true,
    data: {
      user: result.user,
    },
  });
});

router.post('/login', validateBody(loginSchema), async (req, res) => {
  const { email, password } = req.body as z.infer<typeof loginSchema>;
  const normalizedEmail = email.toLowerCase().trim();

  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user || !user.isActive) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const rawSessionId = crypto.randomUUID();

  const session = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return tx.session.create({
      data: {
        id: rawSessionId,
        userId: user.id,
        tokenHash: hashToken(rawSessionId),
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt,
      },
    });
  });

  const token = signAccessToken({
    userId: user.id,
    role: user.role,
    sessionId: session.id,
  });

  res.cookie('gei_token', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  await recordAuditLog({
    userId: user.id,
    action: 'USER_LOGIN',
    resource: 'Session',
    resourceId: session.id,
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        companyName: user.companyName,
        role: user.role,
      },
    },
  });
});

router.post('/logout', requireAuth, async (req, res) => {
  await prisma.session.update({
    where: { id: req.user!.sessionId },
    data: { revokedAt: new Date() },
  });

  await recordAuditLog({
    userId: req.user!.id,
    action: 'USER_LOGOUT',
    resource: 'Session',
    resourceId: req.user!.sessionId,
    ipAddress: req.ip,
  });

  res.clearCookie('gei_token', { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
  res.json({ success: true, message: 'Logged out successfully' });
});

// A user can prepare an offline code even when email is disabled.
router.post('/recovery-code', requireAuth, validateBody(z.object({ currentPassword: z.string().min(1).max(128) })), async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
    throw new BadRequestError('Current password is incorrect');
  }
  const code = 'gei-' + crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + 90 * 86400000);
  const changed = await prisma.user.updateMany({
    where: { id: user.id, isActive: true, passwordHash: user.passwordHash },
    data: { resetTokenHash: hashToken(code), resetTokenExpiresAt: expiresAt },
  });
  if (!changed.count) throw new BadRequestError('Sign in again to generate a recovery code');
  await recordAuditLog({ userId: user.id, action: 'RECOVERY_CODE_CREATED', resource: 'User', resourceId: user.id });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { code, expiresAt } });
});

async function requestRecoveryEmail(sender: NonNullable<Awaited<ReturnType<typeof recoverySender>>>, email: string) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, isActive: true, passwordHash: true } });
  if (!user?.isActive) return;
  const redis = getRedisConnection();
  const cooldown = 'gei:recovery:cooldown:' + user.id;
  if (await redis.set(cooldown, '1', 'EX', 120, 'NX') !== 'OK') return;
  const countKey = 'gei:recovery:daily:' + new Date().toISOString().slice(0, 10);
  const count = await redis.incr(countKey);
  if (count === 1) await redis.expire(countKey, 86400);
  if (count > env.EMAIL_DAILY_LIMIT) return;
  const code = 'mail-' + crypto.randomBytes(24).toString('base64url');
  const key = 'gei:recovery:email:' + hashToken(code);
  // Bind email codes to the current password so a password change invalidates all of them.
  await redis.set(key, user.id + ':' + hashToken(user.passwordHash), 'EX', 900);
  try {
    await deliverRecoveryCode(sender, email, code);
  } catch {
    await redis.del(key, cooldown);
    throw new Error('Recovery delivery failed');
  }
}

router.get('/recovery-options', async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ success: true, data: { emailEnabled: Boolean(await recoverySender()) } });
});

router.post('/forgot-password', validateBody(forgotPasswordSchema), async (req, res) => {
  const sender = await recoverySender();
  if (!sender) {
    res.status(503).json({ success: false, error: {
      code: 'PASSWORD_RESET_DELIVERY_UNAVAILABLE',
      message: 'Email recovery is unavailable. Use your saved recovery code or contact your administrator.',
    } });
    return;
  }
  // Do not expose registration status or mail provider errors to an unauthenticated requester.
  void requestRecoveryEmail(sender, req.body.email.toLowerCase()).catch(() => {
    logger.warn('Recovery email delivery failed. Check the recovery sender and Redis.');
  });
  res.status(202).json({ success: true, data: { requested: true } });
});

router.post('/reset-password', validateBody(resetPasswordSchema), async (req, res) => {
  const { token, newPassword } = req.body as z.infer<typeof resetPasswordSchema>;
  const tokenHash = hashToken(token);
  const invalid = () => new BadRequestError('Invalid or expired recovery code');
  const mail = token.startsWith('mail-');
  const mailKey = 'gei:recovery:email:' + tokenHash;
  const binding = mail ? await getRedisConnection().get(mailKey) : null;
  if (mail && !binding) throw invalid();
  const selector = binding ? { id: binding.split(':')[0] } : { resetTokenHash: tokenHash, resetTokenExpiresAt: { gt: new Date() } };
  const user = await prisma.user.findFirst({
    where: { ...selector, isActive: true }, select: { id: true, passwordHash: true },
  });
  if (!user || (binding && binding !== user.id + ':' + hashToken(user.passwordHash))) throw invalid();
  const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
  await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { ...selector, id: user.id, passwordHash: user.passwordHash, isActive: true },
      data: { passwordHash, resetTokenHash: null, resetTokenExpiresAt: null },
    });
    if (!updated.count) throw invalid();
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() },
    });
  });
  if (mail) await getRedisConnection().del(mailKey).catch(() => undefined);

  await recordAuditLog({
    userId: user.id,
    action: 'PASSWORD_RESET_COMPLETED',
    resource: 'User',
    resourceId: user.id,
    ipAddress: req.ip,
  });

  res.json({ success: true, message: 'Password has been reset successfully. Please log in.' });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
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
  });
  res.json({ success: true, data: user });
});

router.patch('/me', requireAuth, validateBody(updateProfileSchema), async (req, res) => {
  const { fullName, companyName, currentPassword, newPassword } = req.body as z.infer<typeof updateProfileSchema>;

  const updates: Record<string, unknown> = {};
  if (fullName !== undefined) updates.fullName = fullName.trim();
  if (companyName !== undefined) updates.companyName = companyName?.trim() || null;

  if (newPassword) {
    if (!currentPassword) {
      throw new BadRequestError('Current password is required to set a new password');
    }
    const existing = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!existing || !(await bcrypt.compare(currentPassword, existing.passwordHash))) {
      throw new BadRequestError('Current password is incorrect');
    }
    updates.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    updates.resetTokenHash = null;
    updates.resetTokenExpiresAt = null;
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.id },
    data: updates,
    select: {
      id: true,
      email: true,
      fullName: true,
      companyName: true,
      role: true,
    },
  });

  res.json({ success: true, data: updated });
});

router.get('/sessions', requireAuth, async (req, res) => {
  const sessions = await prisma.session.findMany({
    where: {
      userId: req.user!.id,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({
    success: true,
    data: sessions.map((s) => ({
      ...s,
      isCurrent: s.id === req.user!.sessionId,
    })),
  });
});

router.delete('/sessions/:id', requireAuth, async (req, res) => {
  const sessionId = String(req.params.id);
  const existing = await prisma.session.findFirst({
    where: { id: sessionId, userId: req.user!.id },
  });
  if (!existing) {
    throw new BadRequestError('Session not found');
  }

  await prisma.session.update({
    where: { id: sessionId },
    data: { revokedAt: new Date() },
  });

  res.json({ success: true, message: 'Session revoked' });
});

export default router;
