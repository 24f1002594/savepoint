const DEVICE_ID_KEY = 'savepoint-device-id';

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `dev_${crypto.randomUUID().slice(0, 12)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getDeviceLabel(): string {
  const ua = navigator.userAgent;
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  const browser = ua.includes('Edg')
    ? 'Edge'
    : ua.includes('Chrome')
      ? 'Chrome'
      : ua.includes('Firefox')
        ? 'Firefox'
        : ua.includes('Safari')
          ? 'Safari'
          : 'Browser';

  const os = ua.includes('iPhone')
    ? 'iPhone'
    : ua.includes('Android')
      ? 'Android'
      : ua.includes('Mac')
        ? 'Mac'
        : ua.includes('Windows')
          ? 'Windows'
          : 'Linux';

  return isMobile ? `${browser} (${os} Mobile)` : `${browser} on ${os}`;
}

export async function measureClockOffset(): Promise<number | null> {
  try {
    const t0 = Date.now();
    const res = await fetch('/api/time', { cache: 'no-store' });
    if (!res.ok) return null;
    const t1 = Date.now();
    const data = (await res.json()) as { serverTimeMs: number };
    const rtt = t1 - t0;
    return Math.round(data.serverTimeMs - (t0 + rtt / 2));
  } catch {
    return null;
  }
}

export function getAuthoritativeNowMs(clockOffsetMs: number): number {
  return Date.now() + clockOffsetMs;
}
