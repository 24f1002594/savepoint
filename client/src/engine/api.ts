import { useEngineStore, type AuthUser } from './store/useEngineStore';

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let refreshInFlight: Promise<string | null> | null = null;

async function tryRefreshToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        authenticated?: boolean;
        token: string | null;
        user: AuthUser | null;
      };
      if (!data.token || !data.user) return null;
      useEngineStore.getState().setAuth(data.token, data.user);
      return data.token;
    } catch {
      return null;
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export function isEffectivelyOnline(): boolean {
  if (typeof window === 'undefined') return true;
  if (!navigator.onLine) return false;
  return !(window as unknown as { __savepointSimOffline?: boolean }).__savepointSimOffline;
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  if (!isEffectivelyOnline()) {
    throw new ApiError(0, 'Simulated device offline');
  }
  let token = useEngineStore.getState().token;
  if (!token && retryOn401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/demo-login')) {
    token = await tryRefreshToken();
  }

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return apiFetch<T>(url, options, false);
    }
  }

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const msg =
      (parsed as { error?: string } | null)?.error ||
      `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, parsed);
  }

  return parsed as T;
}
