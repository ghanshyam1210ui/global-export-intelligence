import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { sendApprovedCampaign, verifyUnsubscribeToken } from '../services/gmail.service.js';
import { recordAuditLog } from '../middleware/audit.js';

const router = Router();

const templateSchema = z.object({
  name: z.string().min(2).max(150),
  subject: z.string().min(2).max(250),
  bodyHtml: z.string().min(10).max(20000),
  category: z.string().max(100).optional(),
  variables: z.array(z.string()).default([]),
});

const campaignSchema = z.object({
  name: z.string().min(2).max(150),
  templateId: z.string().optional(),
  subject: z.string().min(2).max(250),
  bodyHtml: z.string().min(10).max(20000),
  buyerIds: z.array(z.string()).min(1).max(200),
});

const suppressionSchema = z.object({
  email: z.string().email(),
  reason: z.string().max(200).default('UNSUBSCRIBED'),
});

router.get('/unsubscribe', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!verifyUnsubscribeToken(token)) throw new BadRequestError('Unsubscribe link is invalid or expired');
  res.type('html').send(`<!doctype html><html><body><main><h1>Unsubscribe from export outreach</h1><form method="post" action="/api/campaigns/unsubscribe"><input type="hidden" name="token" value="${token}"><button type="submit">Confirm unsubscribe</button></form></main></body></html>`);
});

router.post('/unsubscribe', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : typeof req.query.token === 'string' ? req.query.token : '';
  const scope = verifyUnsubscribeToken(token);
  if (!scope) throw new BadRequestError('Unsubscribe link is invalid or expired');
  await prisma.emailSuppression.upsert({
    where: { userId_email: { userId: scope.userId, email: scope.email } },
    update: { reason: 'UNSUBSCRIBED' },
    create: { userId: scope.userId, email: scope.email, reason: 'UNSUBSCRIBED' },
  });
  res.type('html').send('<!doctype html><html><body><main><h1>You have been unsubscribed</h1><p>No further outreach will be sent from this sender account.</p></main></body></html>');
});

router.get('/templates', requireAuth, async (req, res) => {
  const templates = await prisma.emailTemplate.findMany({ where: { OR: [{ userId: req.user!.id }, { isSystem: true }] }, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, data: templates });
});

router.post('/templates', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(templateSchema), async (req, res) => {
  const body = req.body as z.infer<typeof templateSchema>;
  const template = await prisma.emailTemplate.create({
    data: { ...body, userId: req.user!.id, isSystem: false },
  });
  res.status(201).json({ success: true, data: template });
});

router.get('/', requireAuth, async (req, res) => {
  const where = req.user!.role === 'ADMIN'
    ? { OR: [{ userId: req.user!.id }, { status: { in: ['PENDING_APPROVAL' as const, 'PAUSED' as const] } }] }
    : { userId: req.user!.id };
  const campaigns = await prisma.emailCampaign.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      logs: {
        take: 25,
        include: { buyer: { select: { companyName: true, country: true } } },
      },
    },
  });
  res.json({ success: true, data: campaigns });
});

router.post('/', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(campaignSchema), async (req, res) => {
  const { name, templateId, subject, bodyHtml, buyerIds } = req.body as z.infer<typeof campaignSchema>;

  if (templateId) {
    const template = await prisma.emailTemplate.findFirst({ where: { id: templateId, OR: [{ userId: req.user!.id }, { isSystem: true }] } });
    if (!template) throw new NotFoundError('Email template not found');
  }

  const buyers = await prisma.buyer.findMany({
    where: { id: { in: buyerIds }, businessEmail: { not: null }, OR: [
      { verificationStatus: 'VERIFIED' }, { crmProfiles: { some: { userId: req.user!.id } } },
    ] },
  });

  if (buyers.length === 0) {
    throw new BadRequestError('None of the selected buyers have a valid businessEmail');
  }

  const campaign = await prisma.emailCampaign.create({
    data: {
      userId: req.user!.id,
      templateId: templateId ?? null,
      name,
      subject,
      bodyHtml,
      status: 'PENDING_APPROVAL',
      totalTargets: buyers.length,
      logs: {
        create: buyers.map((b) => ({
          userId: req.user!.id,
          buyerId: b.id,
          recipientEmail: b.businessEmail!,
          subject,
          status: 'PENDING_APPROVAL',
        })),
      },
    },
    include: { logs: true },
  });

  res.status(201).json({ success: true, data: campaign });
});

router.post('/:id/approve', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.emailCampaign.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Campaign not found');
  if (existing.userId === req.user!.id) throw new BadRequestError('Campaign approver must be different from the sending user');
  if (!['PENDING_APPROVAL', 'PAUSED'].includes(existing.status)) throw new BadRequestError('Only pending or rate-limited campaigns can be approved');

  const approvedAt = new Date();
  const claim = await prisma.emailCampaign.updateMany({
    where: { id, userId: { not: req.user!.id }, status: { in: ['PENDING_APPROVAL', 'PAUSED'] } },
    data: {
      status: 'APPROVED',
      approvedById: req.user!.id,
      approvedAt,
    },
  });
  if (!claim.count) throw new BadRequestError('Campaign was already approved or is not awaiting approval');
  const updated = await prisma.emailCampaign.findUnique({ where: { id } });

  await recordAuditLog({ userId: req.user!.id, action: 'CAMPAIGN_APPROVED', resource: 'EmailCampaign', resourceId: id, ipAddress: req.ip, details: { ownerId: existing.userId } });

  res.json({ success: true, data: updated });
});

router.post('/:id/send', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const campaign = await prisma.emailCampaign.findFirst({ where: { id: String(req.params.id), userId: req.user!.id } });
  if (!campaign) throw new NotFoundError('Campaign not found');
  const result = await sendApprovedCampaign(String(req.params.id), req.user!.id);
  res.json({ success: true, data: result });
});

router.get('/suppressions', requireAuth, async (req, res) => {
  const list = await prisma.emailSuppression.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, data: list });
});

router.post('/suppressions', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(suppressionSchema), async (req, res) => {
  const { email, reason } = req.body as z.infer<typeof suppressionSchema>;
  const normalizedEmail = email.toLowerCase();
  const item = await prisma.emailSuppression.upsert({
    where: { userId_email: { userId: req.user!.id, email: normalizedEmail } },
    update: { reason },
    create: { userId: req.user!.id, email: normalizedEmail, reason },
  });
  res.status(201).json({ success: true, data: item });
});

export default router;
