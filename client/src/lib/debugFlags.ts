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
 * State Inspector is hidden in normal product usage (especially for candidates).
 * Enable for demos/tests via `VITE_ENABLE_INSPECTOR=true` or
 * `localStorage.setItem('savepoint-inspector', '1')`.
 */
export function isInspectorEnabled(): boolean {
  return readDebugFlag(import.meta.env.VITE_ENABLE_INSPECTOR, INSPECTOR_STORAGE_KEY);
}

/**
 * QA UI overrides (e.g. Force State Pill) are hidden by default.
 * Enable via `VITE_ENABLE_QA_TOOLS=true` or
 * `localStorage.setItem('savepoint-qa-tools', '1')`.
 */
export function isQaToolsEnabled(): boolean {
  return readDebugFlag(import.meta.env.VITE_ENABLE_QA_TOOLS, QA_TOOLS_STORAGE_KEY);
}
