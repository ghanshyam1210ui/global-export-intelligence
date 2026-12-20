import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { enqueueAutomationRun, scheduleToCron, syncAutomationSchedule } from '../services/automation.service.js';

const router = Router();

const automationFields = z.object({
  name: z.string().min(2).max(150),
  productName: z.string().trim().min(2).max(150),
  productCategory: z.string().max(120).optional(),
  targetCountry: z.string().trim().min(2).max(100),
  targetCity: z.string().trim().max(100).optional(),
  buyerType: z
    .enum(['IMPORTER', 'WHOLESALER', 'DISTRIBUTOR', 'RETAILER', 'MANUFACTURER', 'TRADING_COMPANY', 'PROCUREMENT_COMPANY'])
    .optional(),
  industry: z.string().max(120).optional(),
  keywords: z.array(z.string()),
  schedule: z.enum(['MANUAL', 'DAILY', 'WEEKLY', 'MONTHLY']),
  maxBuyersPerRun: z.number().int().min(1).max(30),
  runAIAnalysis: z.boolean(),
  generateReport: z.boolean(),
});

// Apply defaults only on creation. PATCH must preserve omitted fields.
const automationCreateSchema = automationFields.extend({
  keywords: automationFields.shape.keywords.default([]),
  schedule: automationFields.shape.schedule.default('MANUAL'),
  maxBuyersPerRun: automationFields.shape.maxBuyersPerRun.default(15),
  runAIAnalysis: automationFields.shape.runAIAnalysis.default(true),
  generateReport: automationFields.shape.generateReport.default(true),
});
const automationUpdateSchema = automationFields.partial();

router.get('/', requireAuth, async (req, res) => {
  const automations = await prisma.automation.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    include: {
      runs: {
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
    },
  });
  res.json({ success: true, data: automations });
});

router.post('/', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(automationCreateSchema), async (req, res) => {
  const body = req.body as z.infer<typeof automationCreateSchema>;
  const cronExpression = scheduleToCron(body.schedule);

  const automation = await prisma.automation.create({
    data: {
      ...body,
      cronExpression,
      userId: req.user!.id,
      status: 'ACTIVE',
    },
  });
  await syncAutomationSchedule(automation.id);

  res.status(201).json({ success: true, data: automation });
});

router.patch('/:id', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(automationUpdateSchema), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.automation.findFirst({ where: { id, userId: req.user!.id } });
  if (!existing) throw new NotFoundError('Automation not found');
  const body = req.body as z.infer<typeof automationUpdateSchema>;
  const updated = await prisma.automation.update({
    where: { id },
    data: {
      ...body,
      ...(body.schedule ? { cronExpression: scheduleToCron(body.schedule) } : {}),
    },
  });
  await syncAutomationSchedule(id);

  res.json({ success: true, data: updated });
});

router.post('/:id/run', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.automation.findFirst({ where: { id, userId: req.user!.id } });
  if (!existing) throw new NotFoundError('Automation not found');
  if (existing.status !== 'ACTIVE') throw new BadRequestError('Only active automations can be run');

  const result = await enqueueAutomationRun(id);
  res.status(202).json({ success: true, data: result });
});

router.post('/:id/pause', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const id = String(req.params.id);
  const updated = await prisma.automation.updateMany({ where: { id, userId: req.user!.id }, data: { status: 'PAUSED' } });
  if (!updated.count) throw new NotFoundError('Automation not found');
  await syncAutomationSchedule(id);
  res.json({ success: true, data: await prisma.automation.findUnique({ where: { id } }) });
});

router.post('/:id/resume', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const id = String(req.params.id);
  const updated = await prisma.automation.updateMany({ where: { id, userId: req.user!.id }, data: { status: 'ACTIVE' } });
  if (!updated.count) throw new NotFoundError('Automation not found');
  await syncAutomationSchedule(id);
  res.json({ success: true, data: await prisma.automation.findUnique({ where: { id } }) });
});

router.post('/:id/stop', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const id = String(req.params.id);
  const updated = await prisma.automation.updateMany({ where: { id, userId: req.user!.id }, data: { status: 'STOPPED' } });
  if (!updated.count) throw new NotFoundError('Automation not found');
  await syncAutomationSchedule(id);
  res.json({ success: true, data: await prisma.automation.findUnique({ where: { id } }) });
});

router.delete('/:id', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const removed = await prisma.automation.deleteMany({ where: { id: String(req.params.id), userId: req.user!.id } });
  if (!removed.count) throw new NotFoundError('Automation not found');
  await syncAutomationSchedule(String(req.params.id));
  res.json({ success: true, message: 'Automation deleted' });
});

router.get('/runs/history', requireAuth, async (req, res) => {
  const runs = await prisma.automationRun.findMany({
    where: { automation: { userId: req.user!.id } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: { automation: { select: { name: true, productName: true, targetCountry: true } } },
  });
  res.json({ success: true, data: runs });
});

router.post('/runs/:runId/retry', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const run = await prisma.automationRun.findFirst({ where: { id: String(req.params.runId), automation: { userId: req.user!.id } } });
  if (!run) throw new NotFoundError('Automation run not found');

  const result = await enqueueAutomationRun(run.automationId);
  res.status(202).json({ success: true, data: result });
});

export default router;
