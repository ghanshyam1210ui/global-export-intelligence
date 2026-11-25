interface Env {
  BACKEND_API_ORIGIN?: string;
}

interface EventContext {
  request: Request;
  env: Env;
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
]);

function resolveAllowedBackendOrigin(rawOrigin?: string): URL | null {
  if (!rawOrigin) return null;
  try {
    const parsed = new URL(rawOrigin.trim());
    if (!['https:', 'http:'].includes(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function onRequest(context: EventContext): Promise<Response> {
  const backendOrigin = resolveAllowedBackendOrigin(context.env.BACKEND_API_ORIGIN);
  if (!backendOrigin) {
    return new Response(
      JSON.stringify({
        success: false,
        error: { code: 'PROXY_MISCONFIGURED', message: 'Backend API origin is not configured.' },
      }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const incomingUrl = new URL(context.request.url);
  if (!incomingUrl.pathname.startsWith('/api/')) {
    return new Response(
      JSON.stringify({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Proxy only handles /api/* routes.' },
      }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, backendOrigin);
  const forwardHeaders = new Headers();
  context.request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });
  forwardHeaders.set('x-forwarded-host', incomingUrl.host);
  forwardHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  const hasBody = !['GET', 'HEAD'].includes(context.request.method.toUpperCase());
  const upstreamResponse = await fetch(targetUrl.toString(), {
    method: context.request.method,
    headers: forwardHeaders,
    body: hasBody ? context.request.body : undefined,
    redirect: 'manual',
  });

  const responseHeaders = new Headers(upstreamResponse.headers);
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}
