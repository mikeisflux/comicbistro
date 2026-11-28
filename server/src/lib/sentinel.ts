/**
 * Sentinel: the site's own bug catcher. Anything that goes wrong on the server
 * (a 500, an unhandled rejection) or in a browser (a page crash, an uncaught
 * exception, an API call that failed with a server error) is recorded here,
 * grouped by fingerprint so one bug is one row with a count. Staff read and
 * resolve them at /admin/sentinel. Recording never throws: a broken bug
 * catcher must not make a bad moment worse.
 */
import { createHash } from 'node:crypto';
import { prisma } from '../db.js';

export interface Capture {
  source: 'server' | 'browser';
  kind?: 'error' | 'crash' | 'rejection' | 'api';
  message: string;
  stack?: string | null;
  url?: string | null;
  method?: string | null;
  status?: number | null;
  userEmail?: string | null;
  userAgent?: string | null;
  release?: string | null;
}

const clip = (v: string | null | undefined, n: number) => (v ? String(v).slice(0, n) : null);

/** Strip the parts that change every time (ids, numbers, hashes) so the same bug groups together. */
function normalize(s: string): string {
  return s.replace(/https?:\/\/[^\s)]+/g, (u) => u.replace(/[?#].*$/, '')).replace(/\b[a-z0-9]{20,}\b/gi, ':id').replace(/\b\d+\b/g, 'N').replace(/index-[\w-]+\.js/g, 'index.js');
}

function fingerprint(c: Capture): string {
  const top = (c.stack ?? '').split('\n').slice(0, 3).join('|');
  const where = c.source === 'server' ? `${c.method ?? ''} ${(c.url ?? '').replace(/\?.*$/, '')}` : '';
  return createHash('sha1').update(normalize(`${c.source}|${c.kind ?? 'error'}|${c.message}|${top}|${where}`)).digest('hex');
}

// A storm of the same failure should not hammer the database.
const recent = new Map<string, number>();
let windowStart = Date.now();
let inWindow = 0;

export async function captureError(c: Capture): Promise<void> {
  try {
    if (!c.message) return;
    const now = Date.now();
    if (now - windowStart > 60_000) { windowStart = now; inWindow = 0; recent.clear(); }
    if (++inWindow > 300) return;
    const fp = fingerprint(c);
    const last = recent.get(fp) ?? 0;
    recent.set(fp, last + 1);
    if (last > 20) return;
    const data = {
      source: c.source, kind: c.kind ?? 'error', message: clip(c.message, 1000)!, stack: clip(c.stack, 8000), url: clip(c.url, 500), method: clip(c.method, 10),
      status: c.status ?? null, userEmail: clip(c.userEmail, 200), userAgent: clip(c.userAgent, 300), release: clip(c.release, 80),
    };
    await prisma.errorReport.upsert({
      where: { fingerprint: fp },
      create: { fingerprint: fp, ...data },
      // A bug that comes back after being resolved opens again.
      update: { ...data, count: { increment: 1 }, lastSeenAt: new Date(), resolvedAt: null, resolvedBy: null },
    });
  } catch (e) {
    console.warn('[sentinel] could not record an error:', (e as Error)?.message ?? e);
  }
}

/** Catch what never reaches a request handler. */
export function watchProcess(): void {
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[unhandledRejection]', err);
    void captureError({ source: 'server', kind: 'rejection', message: err.message, stack: err.stack });
  });
  process.on('uncaughtExceptionMonitor', (err) => {
    void captureError({ source: 'server', kind: 'crash', message: err.message, stack: err.stack });
  });
}
