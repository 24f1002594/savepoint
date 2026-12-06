const INSPECTOR_STORAGE_KEY = 'savepoint-inspector';
const QA_TOOLS_STORAGE_KEY = 'savepoint-qa-tools';

function readDebugFlag(envValue: unknown, storageKey: string): boolean {
  if (envValue === 'true') return true;
  if (typeof window === 'undefined') return false;
  try {
    const val = window.localStorage.getItem(storageKey);
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

/**
 * State Inspector is enabled by default for judges & demo walkthroughs (`Ctrl + .` or header button).
 * Can be explicitly turned off via `VITE_ENABLE_INSPECTOR=false` or `localStorage.setItem('savepoint-inspector', '0')`.
 */
export function isInspectorEnabled(): boolean {
  if (import.meta.env.VITE_ENABLE_INSPECTOR === 'false') return false;
  if (typeof window !== 'undefined') {
    try {
      const val = window.localStorage.getItem(INSPECTOR_STORAGE_KEY);
      if (val === '0' || val === 'false') return false;
    } catch {
      // Ignore storage read errors
    }
  }
  return true;
}

/**
 * QA UI overrides (e.g. Force State Pill) are hidden by default.
 * Enable via `VITE_ENABLE_QA_TOOLS=true` or
 * `localStorage.setItem('savepoint-qa-tools', '1')`.
 */
export function isQaToolsEnabled(): boolean {
  return readDebugFlag(import.meta.env.VITE_ENABLE_QA_TOOLS, QA_TOOLS_STORAGE_KEY);
}
