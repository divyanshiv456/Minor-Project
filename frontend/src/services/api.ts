import axios from 'axios';

const rawBaseUrl =
  import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || '';
const API_BASE_URL = String(rawBaseUrl).trim().replace(/\/+$/, '');

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const AUTH_PUBLIC_PATHS = ['/api/auth/login', '/api/auth/register', '/api/health'];
const WARM_TTL_MS = 4 * 60 * 1000;
let backendWarmAt = 0;
let inflightWarmup: Promise<boolean> | null = null;

export function isTransientServerWakeError(err: unknown): boolean {
  const axiosErr = err as { response?: { status?: number } };
  if (!axiosErr?.response) return true;
  const st = axiosErr.response.status;
  return st === 502 || st === 503 || st === 504;
}

export async function warmUpBackend(retries = 2, force = false): Promise<boolean> {
  if (!API_BASE_URL) return true;
  if (force) {
    backendWarmAt = 0;
  }
  if (Date.now() - backendWarmAt < WARM_TTL_MS) return true;
  if (inflightWarmup && !force) return inflightWarmup;

  const currentPromise = (async () => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        await api.get('/api/health', { timeout: 35000 });
        backendWarmAt = Date.now();
        return true;
      } catch (err) {
        if (!isTransientServerWakeError(err) || attempt === retries) {
          return false;
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    }
    return false;
  })().finally(() => {
    if (inflightWarmup === currentPromise) {
      inflightWarmup = null;
    }
  });

  inflightWarmup = currentPromise;
  return currentPromise;
}

export function extractApiErrorMessage(
  err: unknown,
  fallback: string,
  networkFallback?: string
): string {
  const axiosErr = err as {
    response?: { status?: number; data?: { detail?: unknown } };
    request?: unknown;
  };
  if (!axiosErr?.response) {
    return networkFallback || fallback;
  }
  const detail = axiosErr.response.data?.detail;
  if (typeof detail === 'string' && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const msgs = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'msg' in item) {
          const loc = Array.isArray((item as { loc?: unknown[] }).loc)
            ? (item as { loc: unknown[] }).loc.filter((part) => part !== 'body').join('.')
            : '';
          const msg = String((item as { msg: unknown }).msg || '');
          return loc ? `${loc}: ${msg}` : msg;
        }
        return '';
      })
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join('; ');
  }
  if ((axiosErr.response.status ?? 0) >= 502) {
    return networkFallback || fallback;
  }
  return fallback;
}

api.interceptors.request.use((config) => {
  const isPublicAuth = AUTH_PUBLIC_PATHS.some((p) => config.url?.includes(p));
  const token = localStorage.getItem('carebridge_token');
  if (token && !isPublicAuth) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.url?.includes('/api/auth/login')) {
      localStorage.removeItem('carebridge_token');
      localStorage.removeItem('carebridge_auth');
    }
    return Promise.reject(error);
  }
);
