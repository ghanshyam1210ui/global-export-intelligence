import { summarizeSearch } from '../utils/discovery-summary.js';
import { Router } from 'express';
import { z } from 'zod';
import type { VerificationStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { extractPublicContacts, runBuyerDiscovery } from '../services/discovery.service.js';
import { auditExistingDiscoveryRecords } from '../services/discovery-audit.service.js';
import { normalizeWebsiteUrl } from '../utils/normalize.js';
import { BadRequestError } from '../utils/errors.js';

const router = Router();

const discoverySchema = z.object({
  productName: z.string().trim().min(2).max(150),
  productCategory: z.string().max(120).optional(),
  targetCountry: z.string().trim().min(2).max(100),
  targetCity: z.string().trim().max(100).optional(),
  cityOnly: z.boolean().optional(),
  buyerType: z
    .enum(['IMPORTER', 'WHOLESALER', 'DISTRIBUTOR', 'RETAILER', 'MANUFACTURER', 'TRADING_COMPANY', 'PROCUREMENT_COMPANY'])
    .optional(),
  industry: z.string().max(120).optional(),
  keywords: z.array(z.string()).optional(),
  maxResults: z.number().int().min(1).max(30).optional(),
}).refine(input => !input.cityOnly || Boolean(input.targetCity), { message: 'Enter a target city for a city-only search.' });

const extractUrlSchema = z.object({
  url: z.string().min(4).max(500),
});

router.post('/search', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(discoverySchema), async (req, res) => {
  const body = req.body as z.infer<typeof discoverySchema>;
  const result = await runBuyerDiscovery({
    ...body,
    userId: req.user!.id,
  });

  const { diagnostics, search, ...results } = result;
  res.status(201).json({
    success: true,
    data: {
      ...results,
      search: summarizeSearch(search),
      ...(req.user!.role === 'ADMIN' ? { diagnostics } : {}),
    },
  });
});

router.post('/extract', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(extractUrlSchema), async (req, res) => {
  const { url } = req.body as z.infer<typeof extractUrlSchema>;
  const normalized = normalizeWebsiteUrl(url);
  if (!normalized) {
    throw new BadRequestError('Invalid website URL');
  }
  const metadata = await extractPublicContacts(normalized);
  res.json({
    success: true,
    data: {
      url: normalized,
      ...metadata,
    },
  });
});

const queryLimitSchema = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((val) => Number(val))
    .refine((num) => Number.isSafeInteger(num) && num >= 1 && num <= max, {
      message: `limit must be an integer between 1 and ${max}`,
    });

export function parseQueryLimit(rawLimit: unknown, defaultLimit: number, maxLimit: number): number {
  if (rawLimit === undefined || rawLimit === null || rawLimit === '') {
    return defaultLimit;
  }
  if (typeof rawLimit !== 'string') {
    throw new BadRequestError(`limit must be an integer between 1 and ${maxLimit}`);
  }
  const parsed = queryLimitSchema(maxLimit).safeParse(rawLimit);
  if (!parsed.success) {
    throw new BadRequestError(parsed.error.issues[0]?.message ?? `limit must be an integer between 1 and ${maxLimit}`);
  }
  return parsed.data;
}

router.get('/history', requireAuth, async (req, res) => {
  const limit = parseQueryLimit(req.query.limit, 50, 100);
  const searches = await prisma.discoverySearch.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      user: { select: { fullName: true, email: true } },
    },
  });
  res.json({ success: true, data: searches.map(summarizeSearch) });
});

router.get('/audit', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const sourceProvider =
    typeof req.query.sourceProvider === 'string' && req.query.sourceProvider.trim()
      ? req.query.sourceProvider.trim()
      : undefined;
  const rawStatus = typeof req.query.verificationStatus === 'string' ? req.query.verificationStatus.trim() : undefined;
  const validStatuses = new Set(['PENDING', 'VERIFIED', 'PARTIALLY_VERIFIED', 'UNVERIFIED', 'REJECTED']);
  const verificationStatus = rawStatus && validStatuses.has(rawStatus) ? (rawStatus as VerificationStatus) : undefined;
  const limit = parseQueryLimit(req.query.limit, 100, 200);

  const report = await auditExistingDiscoveryRecords({
    sourceProvider,
    verificationStatus,
    limit,
  });

  res.json({ success: true, data: report });
});

export default router;
