const DEVICE_ID_KEY = 'savepoint-device-id';
const SIM_SLOT_KEY = 'savepoint-sim-slot';

export function getSimSlot(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('sim');
    if (param === 'laptop' || param === 'tablet') {
      sessionStorage.setItem(SIM_SLOT_KEY, param);
      return param;
    }
    const stored = sessionStorage.getItem(SIM_SLOT_KEY);
    return stored === 'laptop' || stored === 'tablet' ? stored : null;
  } catch {
    return null;
  }
}

export function getDeviceId(): string {
  const slot = getSimSlot();
  if (slot) {
    try {
      const key = `${DEVICE_ID_KEY}-${slot}`;
      let id = sessionStorage.getItem(key);
      if (!id) {
        id = `dev_sim_${slot}_${crypto.randomUUID().slice(0, 8)}`;
        sessionStorage.setItem(key, id);
      }
      return id;
    } catch {
      return `dev_sim_${slot}`;
    }
  }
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
  const slot = getSimSlot();
  if (slot === 'laptop') return 'Laptop A (Chrome)';
  if (slot === 'tablet') return 'Tablet B (Safari)';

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
