import crypto from 'crypto';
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
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  companyName: z.string().max(150).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().min(16),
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

router.post('/forgot-password', validateBody(forgotPasswordSchema), async (req, res) => {
  // No reset-email delivery provider is implemented. Do not create an undisclosed token
  // or claim that a link has been delivered.
  res.status(503).json({
    success: false,
    error: { code: 'PASSWORD_RESET_DELIVERY_UNAVAILABLE', message: 'Password reset delivery is not configured.' },
  });
});

router.post('/reset-password', validateBody(resetPasswordSchema), async (req, res) => {
  const { token, newPassword } = req.body as z.infer<typeof resetPasswordSchema>;
  const tokenHash = hashToken(token);

  const user = await prisma.user.findFirst({
    where: {
      resetTokenHash: tokenHash,
      resetTokenExpiresAt: { gt: new Date() },
      isActive: true,
    },
  });

  if (!user) {
    throw new BadRequestError('Invalid or expired password reset token');
  }

  const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
      },
    });

    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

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
