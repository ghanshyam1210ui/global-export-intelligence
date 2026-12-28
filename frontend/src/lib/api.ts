export const API_BASE = '/api';

export function resolveApiBase(_rawApiUrl?: string): string {
  return API_BASE;
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (normalizedPath === API_BASE) {
    return API_BASE;
  }
  const dedupedPath = normalizedPath.startsWith(`${API_BASE}/`)
    ? normalizedPath.slice(API_BASE.length)
    : normalizedPath;
  return `${resolveApiBase(import.meta.env.VITE_API_URL)}${dedupedPath}`;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code = 'API_ERROR';
    try {
      const errJson = (await res.json()) as { error?: { message?: string; code?: string } };
      if (errJson.error?.message) message = errJson.error.message;
      if (errJson.error?.code) code = errJson.error.code;
    } catch {
      // ignore json parse errors
    }
    if (res.status === 404 && code === 'API_ERROR' && buildApiUrl(path) === '/api/auth/login') {
      message = 'The sign-in service is unavailable. Please try again later.';
      code = 'LOGIN_SERVICE_UNAVAILABLE';
    }
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('gei:unauthorized'));
    }
    throw new ApiError(message, res.status, code);
  }

  const json = (await res.json()) as { data: T };
  return json.data;
}

export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(buildApiUrl(path), {
    credentials: 'include',
  });
  if (!res.ok) {
    throw new ApiError('File download failed', res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
