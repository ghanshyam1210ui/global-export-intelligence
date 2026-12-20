import { Router } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { z } from 'zod';
import type { FollowUpStatus, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditLog } from '../middleware/audit.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { cleanEmail, cleanPhone, extractDomain, normalizeCompanyName, normalizeWebsiteUrl } from '../utils/normalize.js';
import { findDuplicateBuyer } from '../services/discovery.service.js';
import { verifyBuyerRecord } from '../services/verification.service.js';
import { analyzeBuyerWithGemini } from '../services/ai.service.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const buyerFields = z.object({
  companyName: z.string().min(2).max(200), website: z.string().max(500).optional().nullable(),
  country: z.string().min(2).max(100), city: z.string().max(100).optional().nullable(),
  address: z.string().max(300).optional().nullable(), businessCategory: z.string().max(120).optional().nullable(),
  industry: z.string().max(120).optional().nullable(),
  buyerType: z.enum(['IMPORTER', 'WHOLESALER', 'DISTRIBUTOR', 'RETAILER', 'MANUFACTURER', 'TRADING_COMPANY', 'PROCUREMENT_COMPANY']),
  productsHandled: z.array(z.string()), businessEmail: z.string().max(255).optional().nullable(),
  publicPhone: z.string().max(60).optional().nullable(), contactPerson: z.string().max(150).optional().nullable(),
  jobTitle: z.string().max(150).optional().nullable(), linkedinUrl: z.string().max(500).optional().nullable(),
  sourceUrl: z.string().max(500).optional().nullable(), tags: z.array(z.string()),
  segment: z.string().max(100).optional().nullable(), isFavorite: z.boolean().optional(),
  followUpStatus: z.enum(['NONE', 'NEEDED', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED']).optional(),
  followUpDate: z.string().datetime().optional().nullable(),
});
// Apply defaults only on creation. PATCH must preserve omitted fields.
const buyerCreateSchema = buyerFields.extend({
  buyerType: buyerFields.shape.buyerType.default('IMPORTER'),
  productsHandled: buyerFields.shape.productsHandled.default([]),
  tags: buyerFields.shape.tags.default([]),
});
const buyerUpdateSchema = buyerFields.partial().extend({
  verificationStatus: z.enum(['PENDING', 'VERIFIED', 'PARTIALLY_VERIFIED', 'UNVERIFIED', 'REJECTED']).optional(),
});
const crmUpdateSchema = z.object({
  tags: z.array(z.string()).optional(), segment: z.string().max(100).nullable().optional(),
  isFavorite: z.boolean().optional(),
  followUpStatus: z.enum(['NONE', 'NEEDED', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED']).optional(),
  followUpDate: z.string().datetime().nullable().optional(),
});
const noteSchema = z.object({ content: z.string().min(1).max(4000) });
const bulkActionSchema = z.object({ ids: z.array(z.string()).min(1).max(200), action: z.enum(['DELETE', 'VERIFY', 'TAG', 'SEGMENT', 'FAVORITE', 'UNFAVORITE']), value: z.string().optional() });

const visibleBuyerWhere = (userId: string): Prisma.BuyerWhereInput => ({
  OR: [{ verificationStatus: 'VERIFIED' }, { crmProfiles: { some: { userId } } }],
});

async function ensureBuyerCrm(userId: string, buyerId: string) {
  return prisma.buyerCRM.upsert({
    where: { userId_buyerId: { userId, buyerId } },
    update: {},
    create: { userId, buyerId },
  });
}

function csvSafe(value: unknown): string | number {
  if (typeof value === 'number') return value;
  const stringValue = String(value ?? '');
  return /^[\s\u0000-\u001f]*[=+@\-]/.test(stringValue) ? `'${stringValue}` : stringValue;
}

router.get('/', requireAuth, async (req, res) => {
  const userId = req.user!.id;
  const { page, pageSize, buyerType, verificationStatus } = z.object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    buyerType: buyerCreateSchema.shape.buyerType.unwrap().optional(),
    verificationStatus: buyerUpdateSchema.shape.verificationStatus,
  }).parse(req.query);
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const country = typeof req.query.country === 'string' ? req.query.country.trim() : '';
  const industry = typeof req.query.industry === 'string' ? req.query.industry.trim() : '';
  const favoriteOnly = req.query.favorite === 'true';
  const visibility = req.user!.role === 'ADMIN' ? {} : visibleBuyerWhere(userId);
  const where: Prisma.BuyerWhereInput = { AND: [visibility] };
  if (search) (where.AND as Prisma.BuyerWhereInput[]).push({ OR: [
    { companyName: { contains: search, mode: 'insensitive' } }, { businessEmail: { contains: search, mode: 'insensitive' } },
    { country: { contains: search, mode: 'insensitive' } }, { city: { contains: search, mode: 'insensitive' } },
    { contactPerson: { contains: search, mode: 'insensitive' } },
  ] });
  if (country) (where.AND as Prisma.BuyerWhereInput[]).push({ country: { contains: country, mode: 'insensitive' } });
  if (industry) (where.AND as Prisma.BuyerWhereInput[]).push({ industry: { contains: industry, mode: 'insensitive' } });
  if (buyerType) (where.AND as Prisma.BuyerWhereInput[]).push({ buyerType });
  if (verificationStatus) (where.AND as Prisma.BuyerWhereInput[]).push({ verificationStatus });
  if (favoriteOnly) (where.AND as Prisma.BuyerWhereInput[]).push({ crmProfiles: { some: { userId, isFavorite: true } } });
  const sortField = ['createdAt', 'companyName', 'country', 'verificationStatus'].includes(String(req.query.sortBy)) ? String(req.query.sortBy) : 'createdAt';
  const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc';
  const [total, rows] = await Promise.all([
    prisma.buyer.count({ where }),
    prisma.buyer.findMany({ where, orderBy: [{ [sortField]: sortOrder }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
      include: {
        crmProfiles: { where: { userId }, take: 1 },
        notes: { where: { userId }, orderBy: { createdAt: 'desc' }, take: 5 },
        activities: { where: { userId }, orderBy: { createdAt: 'desc' }, take: 10 },
        aiAnalyses: { where: { userId }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    }),
  ]);
  const items = rows.map(({ crmProfiles, aiAnalyses, ...buyer }) => ({
    ...buyer,
    crm: crmProfiles[0] ?? null,
    isFavorite: crmProfiles[0]?.isFavorite ?? false,
    followUpStatus: crmProfiles[0]?.followUpStatus ?? 'NONE',
    followUpDate: crmProfiles[0]?.followUpDate ?? null,
    tags: crmProfiles[0]?.tags ?? [],
    segment: crmProfiles[0]?.segment ?? null,
    aiScore: aiAnalyses[0]?.overallScore ?? null,
    aiCategory: aiAnalyses[0]?.scoreBand ?? null,
  }));
  if (req.query.sortBy === 'aiScore') {
    items.sort((a, b) => {
      const sa = a.aiScore ?? -1;
      const sb = b.aiScore ?? -1;
      return sortOrder === 'asc' ? sa - sb : sb - sa;
    });
  }
  res.json({ success: true, data: { items, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } } });
});

router.get('/export/csv', requireAuth, async (req, res) => {
  const buyers = await prisma.buyer.findMany({
    where: { crmProfiles: { some: { userId: req.user!.id } } }, orderBy: { createdAt: 'desc' }, take: 2000,
    include: { crmProfiles: { where: { userId: req.user!.id }, take: 1 } },
  });
  const rows = buyers.map((b) => [b.companyName, b.website ?? '', b.country, b.city ?? '', b.industry ?? '', b.buyerType,
    b.productsHandled.join('; '), b.businessEmail ?? '', b.publicPhone ?? '', b.contactPerson ?? '', b.jobTitle ?? '', b.verificationStatus,
    b.crmProfiles[0]?.aiScore ?? '', b.sourceUrl ?? ''].map(csvSafe));
  const csv = stringify([['Company Name','Website','Country','City','Industry','Buyer Type','Products Handled','Business Email','Public Phone','Contact Person','Job Title','Verification Status','AI Score','Source URL'], ...rows]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="gei_buyers_export.csv"');
  res.send(csv);
});

router.post('/import/csv', requireAuth, requireRole('ADMIN', 'MEMBER'), upload.single('file'), async (req, res) => {
  if (!req.file) throw new BadRequestError('CSV file is required');
  let records: Array<Record<string, string>>;
  try {
    records = parse(req.file.buffer.toString('utf-8'), { bom: true, columns: true, skip_empty_lines: true, trim: true });
  } catch {
    throw new BadRequestError('Invalid CSV. Check column counts and quotation marks.');
  }
  let imported = 0; let duplicates = 0; let skipped = 0;
  for (const row of records) {
    const companyName = (row.companyName || row['Company Name'] || row.company || '').trim();
    const country = (row.country || row.Country || '').trim();
    if (!companyName || !country) { skipped++; continue; }
    const website = normalizeWebsiteUrl(row.website || row.Website || '');
    const businessEmail = cleanEmail(row.businessEmail || row['Business Email'] || row.email || row.Email || '');
    let buyer = await findDuplicateBuyer({ companyName, website, businessEmail, userId: req.user!.id });
    if (buyer) duplicates++;
    else {
      buyer = await prisma.buyer.create({ data: {
        companyName, normalizedName: normalizeCompanyName(companyName), website, normalizedDomain: extractDomain(website), country,
        city: (row.city || row.City || '').trim() || null, industry: (row.industry || row.Industry || '').trim() || null,
        businessEmail, publicPhone: cleanPhone(row.publicPhone || row['Public Phone'] || row.phone || ''),
        sourceUrl: normalizeWebsiteUrl(row.sourceUrl || row['Source URL'] || ''), sourceProvider: 'user_import', verificationStatus: 'PENDING',
      } });
      imported++;
    }
    await ensureBuyerCrm(req.user!.id, buyer.id);
  }
  res.status(201).json({ success: true, data: { imported, duplicates, skipped } });
});

router.post('/', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(buyerCreateSchema), async (req, res) => {
  const body = req.body as z.infer<typeof buyerCreateSchema>;
  const website = normalizeWebsiteUrl(body.website);
  const businessEmail = cleanEmail(body.businessEmail);
  const duplicate = await findDuplicateBuyer({ companyName: body.companyName, website, businessEmail, userId: req.user!.id });
  if (duplicate) {
    const existingCrm = await prisma.buyerCRM.findUnique({
      where: { userId_buyerId: { userId: req.user!.id, buyerId: duplicate.id } },
    });
    if (existingCrm) {
      throw new ConflictError('Buyer already exists in your CRM');
    }
    const crm = await ensureBuyerCrm(req.user!.id, duplicate.id);
    const existing = await prisma.buyer.findUnique({ where: { id: duplicate.id } });
    res.status(200).json({ success: true, data: { ...existing, crm, alreadyExists: true } });
    return;
  }
  const buyer = await prisma.buyer.create({ data: {
    companyName: body.companyName.trim(), normalizedName: normalizeCompanyName(body.companyName), website,
    normalizedDomain: extractDomain(website), country: body.country.trim(), city: body.city?.trim() || null,
    address: body.address?.trim() || null, businessCategory: body.businessCategory?.trim() || null,
    industry: body.industry?.trim() || null, buyerType: body.buyerType, productsHandled: body.productsHandled,
    businessEmail, publicPhone: cleanPhone(body.publicPhone), contactPerson: body.contactPerson?.trim() || null,
    jobTitle: body.jobTitle?.trim() || null, linkedinUrl: normalizeWebsiteUrl(body.linkedinUrl), sourceUrl: normalizeWebsiteUrl(body.sourceUrl),
    sourceProvider: 'user_import', verificationStatus: 'PENDING',
  } });
  const crm = await prisma.buyerCRM.create({ data: {
    buyerId: buyer.id, userId: req.user!.id, tags: body.tags, segment: body.segment ?? null,
    isFavorite: body.isFavorite ?? false, followUpStatus: (body.followUpStatus as FollowUpStatus) ?? 'NONE',
    followUpDate: body.followUpDate ? new Date(body.followUpDate) : null,
  } });
  await prisma.buyerActivity.create({ data: { buyerId: buyer.id, userId: req.user!.id, action: 'BUYER_ADDED_TO_CRM', description: 'Buyer candidate added to personal CRM; pending shared verification.' } });
  res.status(201).json({ success: true, data: { ...buyer, crm } });
});

router.get('/:id', requireAuth, async (req, res) => {
  const buyerVisibility = req.user!.role === 'ADMIN' ? {} : visibleBuyerWhere(req.user!.id);
  const buyer = await prisma.buyer.findFirst({ where: { id: String(req.params.id), ...buyerVisibility }, include: {
    crmProfiles: { where: { userId: req.user!.id }, take: 1 },
    notes: { where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, include: { user: { select: { fullName: true } } } },
    activities: { where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 30 },
    aiAnalyses: { where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 5 },
  } });
  if (!buyer) throw new NotFoundError('Buyer not found');
  const crm = buyer.crmProfiles[0] ?? null;
  const latestAnalysis = buyer.aiAnalyses[0] ?? null;
  const { crmProfiles: _privateLinks, ...publicBuyer } = buyer;
  res.json({ success: true, data: {
    ...publicBuyer,
    crm,
    isFavorite: crm?.isFavorite ?? false,
    followUpStatus: crm?.followUpStatus ?? 'NONE',
    followUpDate: crm?.followUpDate ?? null,
    tags: crm?.tags ?? [],
    segment: crm?.segment ?? null,
    aiScore: latestAnalysis?.overallScore ?? null,
    aiCategory: latestAnalysis?.scoreBand ?? null,
  } });
});

router.patch('/:id', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(buyerUpdateSchema), async (req, res) => {
  const id = String(req.params.id);
  const body = req.body as z.infer<typeof buyerUpdateSchema>;
  const visibility = req.user!.role === 'ADMIN' ? {} : visibleBuyerWhere(req.user!.id);
  const buyer = await prisma.buyer.findFirst({ where: { id, ...visibility } });
  if (!buyer) throw new NotFoundError('Buyer not found');
  const publicKeys = ['companyName','website','country','city','address','businessCategory','industry','buyerType','productsHandled','businessEmail','publicPhone','contactPerson','jobTitle','linkedinUrl','sourceUrl','verificationStatus'];
  const changesPublicData = publicKeys.some((key) => Object.prototype.hasOwnProperty.call(body, key));
  if (changesPublicData && req.user!.role !== 'ADMIN') throw new ForbiddenError('Only administrators can edit shared buyer information');
  const crm = await ensureBuyerCrm(req.user!.id, id);
  const privateData: Prisma.BuyerCRMUpdateInput = {};
  if (body.tags !== undefined) privateData.tags = body.tags;
  if (body.segment !== undefined) privateData.segment = body.segment?.trim() || null;
  if (body.isFavorite !== undefined) privateData.isFavorite = body.isFavorite;
  if (body.followUpStatus !== undefined) privateData.followUpStatus = body.followUpStatus;
  if (body.followUpDate !== undefined) privateData.followUpDate = body.followUpDate ? new Date(body.followUpDate) : null;
  await prisma.buyerCRM.update({ where: { id: crm.id }, data: privateData });
  let updated = buyer;
  if (changesPublicData) {
    const publicData: Prisma.BuyerUpdateInput = {};
    if (body.companyName !== undefined) { publicData.companyName = body.companyName.trim(); publicData.normalizedName = normalizeCompanyName(body.companyName); }
    if (body.website !== undefined) { const clean = normalizeWebsiteUrl(body.website); publicData.website = clean; publicData.normalizedDomain = extractDomain(clean); }
    if (body.country !== undefined) publicData.country = body.country.trim();
    if (body.city !== undefined) publicData.city = body.city?.trim() || null;
    if (body.address !== undefined) publicData.address = body.address?.trim() || null;
    if (body.businessCategory !== undefined) publicData.businessCategory = body.businessCategory?.trim() || null;
    if (body.industry !== undefined) publicData.industry = body.industry?.trim() || null;
    if (body.buyerType !== undefined) publicData.buyerType = body.buyerType;
    if (body.productsHandled !== undefined) publicData.productsHandled = body.productsHandled;
    if (body.businessEmail !== undefined) publicData.businessEmail = cleanEmail(body.businessEmail);
    if (body.publicPhone !== undefined) publicData.publicPhone = cleanPhone(body.publicPhone);
    if (body.contactPerson !== undefined) publicData.contactPerson = body.contactPerson?.trim() || null;
    if (body.jobTitle !== undefined) publicData.jobTitle = body.jobTitle?.trim() || null;
    if (body.linkedinUrl !== undefined) publicData.linkedinUrl = normalizeWebsiteUrl(body.linkedinUrl);
    if (body.sourceUrl !== undefined) publicData.sourceUrl = normalizeWebsiteUrl(body.sourceUrl);
    if (body.verificationStatus !== undefined) publicData.verificationStatus = body.verificationStatus;
    updated = await prisma.buyer.update({ where: { id }, data: publicData });
    await recordAuditLog({ userId: req.user!.id, action: 'SHARED_BUYER_UPDATED', resource: 'Buyer', resourceId: id, ipAddress: req.ip });
  }
  const freshCrm = await prisma.buyerCRM.findUnique({ where: { userId_buyerId: { userId: req.user!.id, buyerId: id } } });
  res.json({ success: true, data: { ...updated, crm: freshCrm } });
});

router.delete('/:id', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const buyerId = String(req.params.id);
  const link = await prisma.buyerCRM.findUnique({ where: { userId_buyerId: { userId: req.user!.id, buyerId } } });
  if (!link) throw new NotFoundError('Buyer is not in your CRM');
  await prisma.buyerCRM.delete({ where: { id: link.id } });
  res.json({ success: true, message: 'Buyer removed from your CRM' });
});

router.post('/bulk', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(bulkActionSchema), async (req, res) => {
  const { ids, action, value } = req.body as z.infer<typeof bulkActionSchema>;
  if (action === 'VERIFY') {
    if (req.user!.role !== 'ADMIN') throw new ForbiddenError('Only administrators can verify shared buyers');
    if (ids.length > 20) throw new BadRequestError('Select up to 20 records per verification batch.');
    const reports = [];
    for (const id of ids) reports.push(await verifyBuyerRecord(id, req.user!.id));
    return res.json({ success: true, data: { affected: reports.length, reports } });
  }
  if (action === 'DELETE') {
    const result = await prisma.buyerCRM.deleteMany({ where: { userId: req.user!.id, buyerId: { in: ids } } });
    return res.json({ success: true, data: { affected: result.count } });
  }
  const links = await prisma.buyerCRM.findMany({ where: { userId: req.user!.id, buyerId: { in: ids } } });
  for (const link of links) {
    if (action === 'FAVORITE' || action === 'UNFAVORITE') await prisma.buyerCRM.update({ where: { id: link.id }, data: { isFavorite: action === 'FAVORITE' } });
    if (action === 'SEGMENT') await prisma.buyerCRM.update({ where: { id: link.id }, data: { segment: value ?? null } });
    if (action === 'TAG' && value) await prisma.buyerCRM.update({ where: { id: link.id }, data: { tags: Array.from(new Set([...link.tags, value.trim()])) } });
  }
  return res.json({ success: true, data: { affected: links.length } });
});

router.post('/:id/notes', requireAuth, requireRole('ADMIN', 'MEMBER'), validateBody(noteSchema), async (req, res) => {
  const buyerId = String(req.params.id);
  const buyer = await prisma.buyer.findFirst({ where: { id: buyerId, ...visibleBuyerWhere(req.user!.id) } });
  if (!buyer) throw new NotFoundError('Buyer not found');
  const content = (req.body as z.infer<typeof noteSchema>).content.trim();
  const note = await prisma.buyerNote.create({ data: { buyerId, userId: req.user!.id, content } });
  await prisma.buyerActivity.create({ data: { buyerId, userId: req.user!.id, action: 'NOTE_ADDED', description: 'Added CRM note' } });
  res.status(201).json({ success: true, data: note });
});

router.post('/:id/verify', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const report = await verifyBuyerRecord(String(req.params.id), req.user!.id);
  await recordAuditLog({ userId: req.user!.id, action: 'SHARED_BUYER_VERIFIED', resource: 'Buyer', resourceId: String(req.params.id), ipAddress: req.ip });
  res.json({ success: true, data: report });
});

router.post('/:id/analyze', requireAuth, requireRole('ADMIN', 'MEMBER'), async (req, res) => {
  const productContext = typeof req.body?.productContext === 'string' ? req.body.productContext : undefined;
  const analysis = await analyzeBuyerWithGemini(String(req.params.id), req.user!.id, productContext);
  res.json({ success: true, data: analysis });
});

export default router;
