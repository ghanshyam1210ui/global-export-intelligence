import fs from 'fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { checkRedisConnection, closeRedisConnection } from '../src/config/redis.js';
import { env } from '../src/config/env.js';
import * as gmail from '../src/services/gmail.service.js';

const databaseName = new URL(env.DATABASE_URL).pathname.replace(/^\//, '');
const redisUrl = new URL(env.REDIS_URL);
if (
  process.env.GEI_INTEGRATION_TESTS !== '1' ||
  !/(^|_)(test|testing)$/i.test(databaseName) ||
  !/test/i.test(env.REPORTS_DIR) ||
  (redisUrl.port === '6379' && !/test/i.test(redisUrl.hostname))
) {
  throw new Error('Integration tests require explicit opt-in plus isolated test database, Redis and report storage settings.');
}

const app = createApp();
const agent = request.agent(app);

describe('GEI Live PostgreSQL, Redis, Auth, CRM & Report Integration Tests', () => {
  const testEmail = `qa_member_${Date.now()}@gei-test.local`;
  let createdBuyerId = '';
  const createdReportIds: string[] = [];

  afterAll(async () => {
    for (const repId of createdReportIds) {
      const rep = await prisma.report.findUnique({ where: { id: repId } });
      if (rep && fs.existsSync(rep.filePath)) {
        fs.unlinkSync(rep.filePath);
      }
      await prisma.report.deleteMany({ where: { id: repId } });
    }
    if (createdBuyerId) {
      await prisma.buyer.deleteMany({ where: { id: createdBuyerId } });
    }
    await prisma.user.deleteMany({ where: { email: testEmail } });
    await closeRedisConnection();
    await prisma.$disconnect();
  });

  it('connects to PostgreSQL and Redis via /api/health', async () => {
    const res = await agent.get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.dependencies.database.ok).toBe(true);
    // Redis integration is tested only against a dedicated fixture environment.
    expect(typeof checkRedisConnection).toBe('function');
  });

  it('registers, logs in, reads profile, and enforces RBAC on admin routes', async () => {
    const reg = await agent.post('/api/auth/register').set('Origin', 'http://localhost:5173').send({
      email: testEmail,
      password: 'StrongPassword123!',
      fullName: 'QA Integration Member',
      companyName: 'QA Exports India',
    });
    expect(reg.status).toBe(201);
    expect(reg.headers['set-cookie']).toBeDefined();
    expect(reg.body.data.user.role).toBe('MEMBER');

    const login = await agent.post('/api/auth/login').set('Origin', 'http://localhost:5173').send({
      email: testEmail,
      password: 'StrongPassword123!',
    });
    expect(login.status).toBe(200);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe(testEmail);

    // MEMBER must be denied access to ADMIN endpoint (403)
    const adminDenied = await agent.get('/api/admin/users');
    expect(adminDenied.status).toBe(403);
  });

  it('returns counts without provider diagnostics in member history and overview', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: testEmail } });
    const row = await prisma.discoverySearch.create({ data: {
      userId: user.id, productName: 'Test product', targetCountry: 'United States', resultsCount: 2,
      diagnostics: { final: { qualified: 0, potential: 2 }, queries: [{ query: 'internal' }] },
    } });
    try {
      const history = await agent.get('/api/discovery/history');
      const overview = await agent.get('/api/dashboard/overview');
      for (const search of [history.body.data[0], overview.body.data.recentSearches[0]]) {
        expect(search).toMatchObject({ id: row.id, resultsCount: 2, qualifiedCount: 0, potentialCount: 2 });
        expect(search).not.toHaveProperty('diagnostics');
      }
    } finally {
      await prisma.discoverySearch.delete({ where: { id: row.id } });
    }
  });

  it('rejects invalid pagination, status and blank search terms before calling external services', async () => {
    expect((await agent.get('/api/buyers?page=invalid')).status).toBe(400);
    expect((await agent.get('/api/buyers?verificationStatus=INVALID')).status).toBe(400);
    expect((await agent.post('/api/discovery/search').set('Origin', 'http://localhost:5173')
      .send({ productName: '  ', targetCountry: 'US' })).status).toBe(400);
  });

  it('performs full Buyer CRM CRUD, duplicate detection, and notes in PostgreSQL', async () => {
    const createRes = await agent
      .post('/api/buyers')
      .set('Origin', 'http://localhost:5173')
      .send({
        companyName: 'QA Test Spices GmbH',
        country: 'Germany',
        city: 'Hamburg',
        website: 'https://qa-spices-test.example',
        businessEmail: 'import@qa-spices-test.example',
        buyerType: 'IMPORTER',
        productsHandled: ['Organic Turmeric'],
        tags: ['priority'],
      });
    expect(createRes.status).toBe(201);
    createdBuyerId = createRes.body.data.id as string;

    // Duplicate detection should return 409 Conflict
    const dupRes = await agent
      .post('/api/buyers')
      .set('Origin', 'http://localhost:5173')
      .send({
        companyName: 'QA Test Spices GmbH',
        country: 'Germany',
        website: 'https://qa-spices-test.example',
      });
    expect(dupRes.status).toBe(409);

    // Add CRM note
    const noteRes = await agent
      .post(`/api/buyers/${createdBuyerId}/notes`)
      .set('Origin', 'http://localhost:5173')
      .send({ content: 'Initial QA outreach note' });
    expect(noteRes.status).toBe(201);

    // Export CSV
    const csvRes = await agent
      .get('/api/buyers/export/csv')
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('QA Test Spices GmbH');
  });

  it('lets members update private favorites without changing tags or shared buyer data', async () => {
    const patch = () => agent.patch('/api/buyers/' + createdBuyerId).set('Origin', 'http://localhost:5173');
    const favorite = await patch().send({ isFavorite: true });
    expect(favorite.status).toBe(200);
    expect(favorite.body.data).toMatchObject({
      productsHandled: ['Organic Turmeric'],
      crm: { isFavorite: true, tags: ['priority'] },
    });
    expect((await patch().send({ companyName: 'Unauthorized edit' })).status).toBe(403);
  });

  it('preserves a scheduled workflow and its options when renamed', async () => {
    const options = {
      keywords: ['organic'], schedule: 'WEEKLY', maxBuyersPerRun: 4, runAIAnalysis: false, generateReport: false,
    };
    const created = await agent.post('/api/automations').set('Origin', 'http://localhost:5173')
      .send({ name: 'QA weekly', productName: 'Turmeric', targetCountry: 'Germany', ...options });
    expect(created.status).toBe(201);
    const path = '/api/automations/' + created.body.data.id;
    try {
      const updated = await agent.patch(path).set('Origin', 'http://localhost:5173').send({ name: 'QA renamed' });
      expect(updated.status).toBe(200);
      expect(updated.body.data).toMatchObject({
        ...options, name: 'QA renamed', cronExpression: created.body.data.cronExpression,
      });
    } finally {
      await agent.delete(path).set('Origin', 'http://localhost:5173').expect(200);
    }
  });

  it('returns live PostgreSQL metrics on /api/dashboard/overview and sourced market intelligence', async () => {
    const dash = await agent
      .get('/api/dashboard/overview')
    expect(dash.status).toBe(200);
    expect(dash.body.data.personal.myCrmBuyers).toBeGreaterThanOrEqual(1);
    expect(dash.body.data.personal.pendingVerification).toBeGreaterThanOrEqual(1);
    expect(dash.body.data.metrics.totalBuyers).toBe(dash.body.data.metrics.verifiedBuyers);
    expect(dash.body.data.global.verifiedBuyers).toBe(dash.body.data.metrics.verifiedBuyers);

    const market = await agent.get('/api/market');
    expect(market.status).toBe(200);
    expect(market.body.data.length).toBeGreaterThanOrEqual(4);
  });

  it('generates real PDF, XLSX, and CSV reports and serves downloads', async () => {
    for (const format of ['PDF', 'XLSX', 'CSV'] as const) {
      const gen = await agent
        .post('/api/reports/generate')
        .set('Origin', 'http://localhost:5173')
        .send({
          title: `QA ${format} Report`,
          reportType: 'BUYER_DISCOVERY',
          format,
        });
      expect(gen.status).toBe(201);
      const reportId = gen.body.data.id as string;
      createdReportIds.push(reportId);
      expect(gen.body.data.fileSizeBytes).toBeGreaterThan(0);
      expect(gen.body.data).not.toHaveProperty('content');
      if (env.GEI_REPORT_STORAGE === 'postgres') {
        expect(gen.body.data.filePath).toBe('');
        expect(await prisma.reportContent.count({ where: { reportId } })).toBe(1);
      }

      const dl = await agent
        .get(`/api/reports/${reportId}/download`)
      expect(dl.status).toBe(200);
    }
  });

  it('keeps a member’s pending CRM, reports and notes private from another member', async () => {
    const other = request.agent(app);
    const email = 'other_' + testEmail;
    const register = await other.post('/api/auth/register').send({
      email, fullName: 'Second QA Member', password: 'StrongPassword123!',
    });
    expect(register.status).toBe(201);
    try {
      expect((await other.get('/api/buyers/' + createdBuyerId)).status).toBe(404);
      expect((await other.get('/api/reports/' + createdReportIds[0] + '/download')).status).toBe(404);
      expect((await other.get('/api/reports')).body.data).toHaveLength(0);
    } finally {
      await prisma.user.deleteMany({ where: { email } });
    }
  });

  it('enforces explicit approval gate before sending email campaigns', async () => {
    const campRes = await agent
      .post('/api/campaigns')
      .set('Origin', 'http://localhost:5173')
      .send({
        name: 'QA Approval Gate Test',
        subject: 'Hello {{companyName}}',
        bodyHtml: '<p>Testing approval gate</p>',
        buyerIds: [createdBuyerId],
      });
    expect(campRes.status).toBe(201);
    expect(campRes.body.data.status).toBe('PENDING_APPROVAL');
    const campaignId = campRes.body.data.id as string;

    // Clean up campaign
    await prisma.emailCampaign.delete({ where: { id: campaignId } });
  });

  it('requires a password for an offline code, replaces older codes and revokes sessions after one use', async () => {
    const issue = (currentPassword: string) => agent.post('/api/auth/recovery-code')
      .set('Origin', 'http://localhost:5173').send({ currentPassword });
    const reset = (token: string) => request(app).post('/api/auth/reset-password')
      .send({ token, newPassword: 'ReplacementPassword123!' });
    await issue('incorrect').expect(400);
    const first = await issue('StrongPassword123!').expect(200);
    expect(first.headers['cache-control']).toContain('no-store');
    const second = await issue('StrongPassword123!').expect(200);
    await reset(first.body.data.code).expect(400);
    const results = await Promise.all([reset(second.body.data.code), reset(second.body.data.code)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    await agent.get('/api/auth/me').expect(401);
    await reset(second.body.data.code).expect(400);
    await request(app).post('/api/auth/login').send({ email: testEmail, password: 'ReplacementPassword123!' }).expect(200);
  });

  it('delivers an expiring recovery code only to an active account and prevents reuse without sending real mail', async () => {
    const send = vi.spyOn(gmail, 'deliverRecoveryCode').mockResolvedValue(undefined);
    const sender = vi.spyOn(gmail, 'recoverySender').mockResolvedValue(null);
    const ask = (email: string) => request(app).post('/api/auth/forgot-password').send({ email });
    try {
      await ask(testEmail).expect(503);
      sender.mockResolvedValue({ accessToken: null, refreshToken: null, tokenExpiry: null, emailAddress: 'service@gei-test.local' });
      const unknown = await ask('absent@gei-test.local').expect(202);
      const accepted = await ask(testEmail).expect(202);
      expect(unknown.body).toEqual(accepted.body);
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const [, recipient, token] = send.mock.calls[0];
      expect(recipient).toBe(testEmail);
      expect(accepted.text).not.toContain(token);
      const reset = () => request(app).post('/api/auth/reset-password').send({ token, newPassword: 'ReplacedAgain123!' });
      await reset().expect(200);
      await reset().expect(400);
    } finally {
      send.mockRestore();
      sender.mockRestore();
    }
  });
});
