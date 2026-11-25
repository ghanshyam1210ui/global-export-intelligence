import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const app = createApp();

describe('API Security, Validation & Route Enforcement', () => {
  it('sets Helmet security headers on responses', async () => {
    const res = await request(app).get('/api/unknown-route');
    expect(res.status).toBe(404);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const endpoints = [
      '/api/dashboard/overview',
      '/api/buyers',
      '/api/automations',
      '/api/campaigns',
      '/api/reports',
      '/api/admin/users',
    ];

    for (const ep of endpoints) {
      const res = await request(app).get(ep);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }
  });

  it('validates login and register payloads with Zod', async () => {
    const badLogin = await request(app).post('/api/auth/login').send({ email: 'not-email', password: '' });
    expect(badLogin.status).toBe(400);
    expect(badLogin.body.error.code).toBe('VALIDATION_ERROR');

    const badRegister = await request(app)
      .post('/api/auth/register')
      .send({ email: 'valid@example.com', password: '123', fullName: 'A' });
    expect(badRegister.status).toBe(400);
  });
});

describe('Gmail OAuth callback validation', () => {
  it('rejects callback when OAuth code is missing', async () => {
    const res = await request(app)
      .get('/api/integrations/gmail/callback')
      .query({ state: 'a'.repeat(64) });

    expect(res.status).toBe(400);
  });

  it('rejects callback when OAuth state is missing', async () => {
    const res = await request(app)
      .get('/api/integrations/gmail/callback')
      .query({ code: 'test-oauth-code' });

    expect(res.status).toBe(400);
  });

  it('rejects malformed OAuth state', async () => {
    const res = await request(app)
      .get('/api/integrations/gmail/callback')
      .query({ code: 'test-oauth-code', state: 'invalid-state' });

    expect(res.status).toBe(400);
  });
});
