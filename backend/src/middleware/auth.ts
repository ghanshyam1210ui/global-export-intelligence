import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  companyName: string | null;
  role: Role;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signAccessToken(payload: { userId: string; role: Role; sessionId: string }): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  const cookieToken = req.cookies?.gei_token as string | undefined;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookieToken;

  if (!token) {
    throw new UnauthorizedError('Missing authentication token');
  }

  let decoded: { userId: string; role: Role; sessionId: string };
  try {
    decoded = jwt.verify(token, env.JWT_SECRET) as { userId: string; role: Role; sessionId: string };
  } catch {
    throw new UnauthorizedError('Invalid or expired authentication token');
  }

  const session = await prisma.session.findUnique({
    where: { id: decoded.sessionId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          companyName: true,
          role: true,
          isActive: true,
        },
      },
    },
  });

  if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
    throw new UnauthorizedError('Session is invalid, expired, or revoked');
  }

  req.user = {
    id: session.user.id,
    email: session.user.email,
    fullName: session.user.fullName,
    companyName: session.user.companyName,
    role: session.user.role,
    sessionId: session.id,
  };

  next();
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    if (!allowedRoles.includes(req.user.role)) {
      throw new ForbiddenError(`Requires one of roles: ${allowedRoles.join(', ')}`);
    }
    next();
  };
}
