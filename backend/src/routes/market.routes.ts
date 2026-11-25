import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { analyzeMarketWithGemini } from '../services/ai.service.js';

const router = Router();

const marketSchema = z.object({
  country: z.string().min(2).max(100),
  countryCode: z.string().max(10).optional(),
  productName: z.string().min(2).max(150),
  productCategory: z.string().min(2).max(120),
  industry: z.string().min(2).max(120),
  opportunityScore: z.number().int().min(0).max(100),
  demandIndicator: z.string().min(2).max(200),
  importTrendPercent: z.number().optional(),
  marketSizeUsdM: z.number().optional(),
  tariffNotes: z.string().optional(),
  competitorInsights: z.string().optional(),
  dataSource: z.string().min(2).max(200),
  sourceUrl: z.string().url().optional(),
  dataDate: z.string().min(2).max(50),
});

const marketAnalyzeSchema = z.object({
  productName: z.string().min(2).max(150),
  hsCode: z.string().max(20).optional(),
  targetCountry: z.string().min(2).max(100),
  industry: z.string().max(120).optional(),
});

router.get('/', requireAuth, async (req, res) => {
  const country = typeof req.query.country === 'string' ? req.query.country.trim() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

  const opportunities = await prisma.marketOpportunity.findMany({
    where: {
      ...(country ? { country: { contains: country, mode: 'insensitive' } } : {}),
      ...(category ? { productCategory: { contains: category, mode: 'insensitive' } } : {}),
    },
    orderBy: { opportunityScore: 'desc' },
  });

  res.json({ success: true, data: opportunities });
});

router.post('/', requireAuth, requireRole('ADMIN'), validateBody(marketSchema), async (req, res) => {
  const body = req.body as z.infer<typeof marketSchema>;
  const created = await prisma.marketOpportunity.create({ data: body });
  res.status(201).json({ success: true, data: created });
});

router.post('/analyze', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(marketAnalyzeSchema), async (req, res) => {
  const body = req.body as z.infer<typeof marketAnalyzeSchema>;
  const analysis = await analyzeMarketWithGemini(body);
  res.json({ success: true, data: analysis });
});

export default router;
