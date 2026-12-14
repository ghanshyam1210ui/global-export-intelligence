import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../worker';

type WorkerEnv = Parameters<typeof worker.fetch>[1];

describe('Cloudflare Worker API proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('forwards API requests to the configured HTTPS backend and preserves the path/query', async () => {
    const upstreamResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse);
    vi.stubGlobal('fetch', fetchMock);
    const assetsFetch = vi.fn();

    const env = {
      BACKEND_API_ORIGIN: 'https://gei-backend-api-production.up.railway.app',
      ASSETS: { fetch: assetsFetch },
    } as unknown as WorkerEnv;
    const request = new Request('https://global-export-intelligence.example/api/health?probe=1');

    const response = await worker.fetch(request, env);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [target, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(target).toBe('https://gei-backend-api-production.up.railway.app/api/health?probe=1');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    const headers = new Headers(init.headers);
    expect(headers.get('x-forwarded-host')).toBe('global-export-intelligence.example');
    expect(headers.get('x-forwarded-proto')).toBe('https');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('returns a safe 502 response when the backend origin is missing or invalid', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      BACKEND_API_ORIGIN: 'http://localhost:4000',
      ASSETS: { fetch: vi.fn() },
    } as unknown as WorkerEnv;

    const response = await worker.fetch(
      new Request('https://global-export-intelligence.example/api/health'),
      env,
    );

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'PROXY_MISCONFIGURED' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns a safe 502 response when the upstream backend cannot be reached', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network details must not reach clients'));
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      BACKEND_API_ORIGIN: 'https://gei-backend-api-production.up.railway.app',
      ASSETS: { fetch: vi.fn() },
    } as unknown as WorkerEnv;

    const response = await worker.fetch(
      new Request('https://global-export-intelligence.example/api/health'),
      env,
    );

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'BACKEND_UNAVAILABLE' },
    });
  });

  it('disables API proxying in Cloudflare previews to prevent production data access', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      BACKEND_API_ORIGIN: 'https://gei-backend-api-production.up.railway.app',
      GEI_PREVIEW_MODE: 'true',
      ASSETS: { fetch: vi.fn() },
    } as unknown as WorkerEnv;

    const response = await worker.fetch(
      new Request('https://preview.global-export-intelligence.workers.dev/api/health'),
      env,
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'PREVIEW_API_DISABLED' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves non-API routes through the static assets binding', async () => {
    const request = new Request('https://global-export-intelligence.example/discovery');
    const assetResponse = new Response('single-page-app', { status: 200 });
    const assetsFetch = vi.fn().mockResolvedValue(assetResponse);
    const env = { ASSETS: { fetch: assetsFetch } } as unknown as WorkerEnv;

    const response = await worker.fetch(request, env);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('single-page-app');
    expect(assetsFetch).toHaveBeenCalledWith(request);
  });
});
