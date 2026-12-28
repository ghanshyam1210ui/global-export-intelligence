import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE, apiRequest, buildApiUrl, downloadFile, resolveApiBase } from '../lib/api';

describe('api client URL routing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses exactly /api as the deterministic API base', () => {
    expect(API_BASE).toBe('/api');
    expect(resolveApiBase()).toBe('/api');
    expect(resolveApiBase('')).toBe('/api');
    expect(resolveApiBase('/')).toBe('/api');
    expect(resolveApiBase('/=')).toBe('/api');
    expect(resolveApiBase('=')).toBe('/api');
    expect(resolveApiBase('  /=  ')).toBe('/api');
    expect(resolveApiBase('/custom/malformed')).toBe('/api');
    expect(resolveApiBase('https://malicious.example.com')).toBe('/api');
  });

  it('builds exact /api paths without duplicate /api prefixes', () => {
    expect(buildApiUrl('/auth/login')).toBe('/api/auth/login');
    expect(buildApiUrl('auth/login')).toBe('/api/auth/login');
    expect(buildApiUrl('/api/auth/login')).toBe('/api/auth/login');
    expect(buildApiUrl('/api')).toBe('/api');
    expect(buildApiUrl('/auth/me')).toBe('/api/auth/me');
  });

  it('ignores invalid VITE_API_URL values during apiRequest and preserves credentials', async () => {
    vi.stubEnv('VITE_API_URL', '/=');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { user: { id: '1' } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'exporter@company.in', password: 'secret' }),
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/auth/login');
    expect(init?.credentials).toBe('include');
    expect(init?.method).toBe('POST');
  });

  it('explains a missing login service without treating it as a password error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'error', code: 404, message: 'Application not found' }), { status: 404 }),
    );
    await expect(apiRequest('/auth/login', { method: 'POST' })).rejects.toMatchObject({
      status: 404, code: 'LOGIN_SERVICE_UNAVAILABLE', message: expect.stringContaining('service is unavailable'),
    });
    await expect(apiRequest('/reports/missing')).rejects.toMatchObject({ status: 404, code: 'API_ERROR' });
  });

  it('uses /api base and credentials: include in downloadFile', async () => {
    vi.stubEnv('VITE_API_URL', '=');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('col1,col2\n1,2\n', {
        status: 200,
        headers: { 'Content-Type': 'text/csv' },
      }),
    );
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectUrlSpy = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, configurable: true, writable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      await downloadFile('/buyers/export/csv', 'gei_buyers.csv');

      expect(fetchSpy).toHaveBeenCalledWith('/api/buyers/export/csv', {
        credentials: 'include',
      });
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-url');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { value: originalCreateObjectURL, configurable: true, writable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: originalRevokeObjectURL, configurable: true, writable: true });
    }
  });
});
