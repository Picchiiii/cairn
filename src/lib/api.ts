import { isNative, prefs } from './platform';

let base = '';
let token: string | null = null;
const unauthorizedHandlers = new Set<() => void>();

export class ApiError extends Error {
  constructor(public status: number, public body: any) {
    super(body?.message || body?.error || `HTTP ${status}`);
  }
}

export async function initApi() {
  if (isNative) {
    base = ((await prefs.get('server')) || import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
    token = await prefs.get('token');
  }
}

export const apiBase = () => base;
export const defaultServer = () => (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
export const deviceName = () => (isNative ? 'Android app' : /Android|iPhone|iPad|Mobile/.test(navigator.userAgent) ? 'Mobile browser' : 'Browser');
export const hasNativeToken = () => Boolean(token);

export async function setServer(url: string) {
  base = url.trim().replace(/\/$/, '');
  await prefs.set('server', base);
}

export async function setToken(t: string | null) {
  token = t;
  await prefs.set('token', t);
}

export function onUnauthorized(fn: () => void) {
  unauthorizedHandlers.add(fn);
  return () => {
    unauthorizedHandlers.delete(fn);
  };
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-cairn-client': '1' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${base}/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: isNative ? 'omit' : 'same-origin',
      signal: opts.signal,
      cache: 'no-store',
    });
  } catch (e) {
    throw new ApiError(0, { error: 'network', message: 'Can’t reach the server' });
  }
  const body = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : await res.text();
  if (res.status === 401 && (!path.startsWith('/auth/') || path === '/auth/session' || path === '/auth/me')) for (const h of unauthorizedHandlers) h();
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}
