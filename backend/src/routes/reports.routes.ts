import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { NotFoundError } from '../utils/errors.js';
import { generateReport } from '../services/report.service.js';

const router = Router();

const reportSchema = z.object({
  title: z.string().max(200).optional(),
  reportType: z.enum([
    'BUYER_DISCOVERY',
    'VERIFIED_BUYERS',
    'COUNTRY_WISE',
    'PRODUCT_WISE',
    'AI_INTELLIGENCE',
    'MARKET_INTELLIGENCE',
    'AUTOMATION_EXECUTION',
    'EMAIL_CAMPAIGN',
  ]),
  format: z.enum(['PDF', 'XLSX', 'CSV']),
  country: z.string().optional(),
  productName: z.string().optional(),
});

router.get('/', requireAuth, async (req, res) => {
  const reports = await prisma.report.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({ success: true, data: reports });
});

router.post('/generate', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(reportSchema), async (req, res) => {
  const body = req.body as z.infer<typeof reportSchema>;
  const report = await generateReport({
    ...body,
    userId: req.user!.id,
    searchParameters: {
      ...(body.country ? { country: body.country } : {}),
      ...(body.productName ? { productName: body.productName } : {}),
    },
  });
  res.status(201).json({ success: true, data: report });
});

router.get('/:id/download', requireAuth, async (req, res) => {
  const report = await prisma.report.findFirst({ where: { id: String(req.params.id), userId: req.user!.id }, include: { content: true } });
  if (!report || (!report.content && !fs.existsSync(report.filePath))) {
    throw new NotFoundError('Report file not found');
  }
  const mimeMap: Record<string, string> = {
    PDF: 'application/pdf',
    XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    CSV: 'text/csv; charset=utf-8',
  };
  res.setHeader('Content-Type', mimeMap[report.format] || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
  if (report.content) {
    res.end(Buffer.from(report.content.bytes));
    return;
  }
  fs.createReadStream(report.filePath).pipe(res);
});

router.delete('/:id', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const id = String(req.params.id);
  const report = await prisma.report.findFirst({ where: { id, userId: req.user!.id } });
  if (!report) throw new NotFoundError('Report not found');

  if (report.filePath && fs.existsSync(report.filePath)) {
    fs.unlinkSync(report.filePath);
  }
  await prisma.report.deleteMany({ where: { id, userId: req.user!.id } });
  res.json({ success: true, message: 'Report deleted' });
});

export default router;
