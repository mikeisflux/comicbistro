/**
 * Sentinel, browser side: send every uncaught error to /api/errors so it
 * shows up in /admin/sentinel. Quiet by design: it never throws, never
 * reports the same thing twice in a row, and stops after a handful per page
 * load so a render loop cannot flood the server.
 */
type Kind = 'error' | 'crash' | 'rejection' | 'api';

let sent = 0;
const seen = new Set<string>();

export function reportError(kind: Kind, err: unknown, extra: { url?: string; method?: string; status?: number } = {}): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : (() => { try { return JSON.stringify(err); } catch { return String(err); } })());
    const message = e.message || 'Unknown error';
    // Noise that is not ours to fix: extensions, cancelled requests, the benign ResizeObserver warning.
    if (/ResizeObserver loop|AbortError|Load failed|Failed to fetch dynamically imported module|extension:\/\//i.test(`${message} ${e.stack ?? ''}`)) return;
    const key = `${kind}|${message}`;
    if (seen.has(key) || sent >= 10) return;
    seen.add(key); sent++;
    const body = JSON.stringify({ kind, message, stack: e.stack ?? null, url: extra.url ?? window.location.pathname + window.location.search.replace(/([?&](t|token|key)=)[^&]+/g, '$1…'), method: extra.method ?? null, status: extra.status ?? null, release: document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src') ?? null });
    void fetch('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'include' }).catch(() => undefined);
  } catch { /* never let the reporter be the bug */ }
}

export function installSentinel(): void {
  window.addEventListener('error', (ev) => { if (ev.error || ev.message) reportError('error', ev.error ?? ev.message); });
  window.addEventListener('unhandledrejection', (ev) => reportError('rejection', ev.reason));
}
