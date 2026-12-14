interface Env {
  BACKEND_API_ORIGIN?: string;
  GEI_PREVIEW_MODE?: string;
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incoming = new URL(request.url);

    if (incoming.pathname === '/api' || incoming.pathname.startsWith('/api/')) {
      // Worker Previews must never proxy to production. No isolated preview API is
      // currently provisioned, so keep preview UI safe and API routes explicitly disabled.
      if (env.GEI_PREVIEW_MODE === 'true') {
        return Response.json({
          success: false,
          error: { code: 'PREVIEW_API_DISABLED' },
        }, {
          status: 503,
          headers: { 'Cache-Control': 'no-store' },
        });
      }

      let backend: URL;

      try {
        if (!env.BACKEND_API_ORIGIN) throw new Error();
        backend = new URL(env.BACKEND_API_ORIGIN);
        if (
          backend.protocol !== 'https:' ||
          backend.username ||
          backend.password ||
          (backend.pathname !== '/' && backend.pathname !== '')
        ) throw new Error();
      } catch {
        return Response.json({
          success: false,
          error: { code: 'PROXY_MISCONFIGURED' }
        }, { status: 502 });
      }

      const target = new URL(
        incoming.pathname + incoming.search,
        backend
      );

      const headers = new Headers(request.headers);
      for (const name of HOP_BY_HOP) headers.delete(name);

      headers.set('x-forwarded-host', incoming.host);
      headers.set('x-forwarded-proto', 'https');

      try {
        const method = request.method.toUpperCase();
        const upstream = await fetch(target.toString(), {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD'
            ? undefined
            : request.body,
          redirect: 'manual',
        });

        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: upstream.headers,
        });
      } catch {
        return Response.json({
          success: false,
          error: { code: 'BACKEND_UNAVAILABLE' }
        }, { status: 502 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
