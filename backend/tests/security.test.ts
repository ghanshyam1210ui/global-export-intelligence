import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const { mockCampaignFindFirst, mockSessionFindUnique } = vi.hoisted(() => ({
  mockCampaignFindFirst: vi.fn(),
  mockSessionFindUnique: vi.fn(),
}));

vi.mock('../src/config/env.js', () => ({
  env: {
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
    JWT_EXPIRES_IN: '1h',
    TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    BACKEND_PUBLIC_URL: 'http://localhost:4000',
    EMAIL_RATE_LIMIT_PER_HOUR: 15,
  },
  integrationAvailability: {
    gemini: false,
    gmail: true,
    serper: false,
    serpapi: false,
    supabase: false,
  },
}));

vi.mock('../src/config/prisma.js', () => ({
  prisma: {
    emailCampaign: { findFirst: mockCampaignFindFirst },
    session: { findUnique: mockSessionFindUnique },
  },
}));

import {
  createUnsubscribeToken,
  sendApprovedCampaign,
  verifyUnsubscribeToken,
} from '../src/services/gmail.service.js';
import { decryptSecret, encryptSecret, protectSecret } from '../src/utils/secret-storage.js';
import { requireAuth, requireRole, signAccessToken } from '../src/middleware/auth.js';

describe('Security Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Campaign Approval Gate & Dual Control', () => {
    it.each(['DRAFT', 'PENDING_APPROVAL', 'SENDING', 'COMPLETED', 'FAILED'])(
      'rejects sending campaign in %s status',
      async (status) => {
        mockCampaignFindFirst.mockResolvedValue({
          id: 'camp_1',
          userId: 'user_owner',
          status,
          approvedById: 'admin_approver',
          logs: [],
        });

        await expect(sendApprovedCampaign('camp_1', 'user_owner')).rejects.toThrow(
          'Campaign must be explicitly approved before sending',
        );
      },
    );

    it('rejects sending an APPROVED campaign when approvedById is missing', async () => {
      mockCampaignFindFirst.mockResolvedValue({
        id: 'camp_2',
        userId: 'user_owner',
        status: 'APPROVED',
        approvedById: null,
        logs: [],
      });

      await expect(sendApprovedCampaign('camp_2', 'user_owner')).rejects.toThrow(
        'Campaign must be explicitly approved before sending',
      );
    });

    it('rejects self-approved campaigns (approvedById === userId)', async () => {
      mockCampaignFindFirst.mockResolvedValue({
        id: 'camp_3',
        userId: 'admin_1',
        status: 'APPROVED',
        approvedById: 'admin_1',
        logs: [],
      });

      await expect(sendApprovedCampaign('camp_3', 'admin_1')).rejects.toThrow(
        'Campaign must be explicitly approved before sending',
      );
    });

    it('rejects cross-user campaign send attempts when campaign is not owned by caller', async () => {
      mockCampaignFindFirst.mockResolvedValue(null);
      await expect(sendApprovedCampaign('camp_other', 'user_attacker')).rejects.toThrow('Campaign not found');
    });
  });

  describe('OAuth Token Encryption (AES-256-GCM)', () => {
    it('encrypts, protects idempotently, and decrypts secrets', () => {
      const raw = 'ya29.a0AfH6SMBx-secret-oauth-token';
      const encrypted = encryptSecret(raw);
      expect(encrypted.startsWith('enc:v1:')).toBe(true);
      expect(encrypted).not.toContain(raw);
      expect(decryptSecret(encrypted)).toBe(raw);
      expect(protectSecret(encrypted)).toBe(encrypted);
    });

    it('returns null for tampered or unencrypted values', () => {
      expect(decryptSecret('plain-text-token')).toBeNull();
      const encrypted = encryptSecret('secret');
      const tampered = `${encrypted.slice(0, -2)}AA`;
      expect(() => decryptSecret(tampered)).toThrow();
    });
  });

  describe('Scoped Unsubscribe HMAC Tokens', () => {
    it('creates and verifies user-scoped unsubscribe tokens and rejects tampering', () => {
      const token = createUnsubscribeToken('user_123', 'Buyer@Example.COM');
      expect(verifyUnsubscribeToken(token)).toEqual({
        userId: 'user_123',
        email: 'buyer@example.com',
      });
      expect(verifyUnsubscribeToken(`${token}tampered`)).toBeNull();
      expect(verifyUnsubscribeToken('invalid.token')).toBeNull();
    });
  });

  describe('Auth & RBAC Middleware', () => {
    it('rejects missing or invalid JWT tokens', async () => {
      const req = { headers: {}, cookies: {} } as unknown as Request;
      const res = {} as Response;
      await expect(requireAuth(req, res, vi.fn())).rejects.toThrow('Missing authentication token');

      const badReq = { headers: { authorization: 'Bearer invalid.jwt.token' }, cookies: {} } as unknown as Request;
      await expect(requireAuth(badReq, res, vi.fn())).rejects.toThrow('Invalid or expired authentication token');
    });

    it('rejects revoked sessions even with a valid JWT', async () => {
      const token = signAccessToken({ userId: 'u1', role: 'MEMBER', sessionId: 'sess_revoked' });
      mockSessionFindUnique.mockResolvedValue({
        id: 'sess_revoked',
        revokedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: 'u1', email: 'u1@test.local', fullName: 'U1', companyName: null, role: 'MEMBER', isActive: true },
      });

      const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} } as unknown as Request;
      await expect(requireAuth(req, {} as Response, vi.fn())).rejects.toThrow('Session is invalid, expired, or revoked');
    });

    it('enforces role checks via requireRole', () => {
      const adminOnly = requireRole('ADMIN');
      const memberReq = {
        user: { id: 'u1', email: 'm@test.local', fullName: 'M', companyName: null, role: 'MEMBER', sessionId: 's1' },
      } as unknown as Request;
      expect(() => adminOnly(memberReq, {} as Response, vi.fn())).toThrow('Requires one of roles: ADMIN');

      const next = vi.fn();
      const adminReq = {
        user: { id: 'a1', email: 'a@test.local', fullName: 'A', companyName: null, role: 'ADMIN', sessionId: 's2' },
      } as unknown as Request;
      adminOnly(adminReq, {} as Response, next);
      expect(next).toHaveBeenCalledOnce();
    });
  });
});
