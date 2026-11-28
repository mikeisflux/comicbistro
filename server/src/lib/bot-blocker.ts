/**
 * Bot blocker, ported from IndieCrowdfund (src/lib/bot-blocker.ts and the
 * detection in its proxy): database-backed IP blocking with an in-memory
 * cache, an audit trail of what was seen, and a hand-off to the firewall.
 *
 *  - A request for a path only a scanner would ask for (/.env, /wp-login.php,
 *    anything ending .php/.asp/.jsp …) or from a known attack tool blocks the
 *    address at once, for seven days.
 *  - An address that floods the API earns a strike per minute it stays over
 *    the limit; five strikes in an hour is a one-hour block.
 *  - A blocked address gets 403 from everything. Each new block is also
 *    appended to /tmp/botblock-pending, which the botblock watcher
 *    (deploy/botblock/) turns into a firewall DROP rule within seconds.
 *
 * Never blocked: loopback, signed-in staff, search and social crawlers (they
 * fetch pages for link previews), and our payment/email/shipping webhooks.
 */
import type { NextFunction, Request, Response } from 'express';
import { appendFile } from 'node:fs/promises';
import { prisma } from '../db.js';

const STRIKES_TO_BLOCK = 5;
const STRIKE_WINDOW_MS = 60 * 60 * 1000;
const BLOCK_MS = 60 * 60 * 1000;
const SCANNER_BLOCK_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
/** Requests a minute from one address with no staff session. The admin and portals are exempt; a visitor's page makes a handful. */
const RATE_LIMIT = 240;
const PENDING_FILE = process.env.BOTBLOCK_PENDING_FILE || '/tmp/botblock-pending';

// Paths that only scanners probe: instant block on the first hit.
const SCANNER_PATHS = ['/.env', '/wp-admin', '/wp-login', '/wp-content', '/xmlrpc.php', '/admin.php', '/phpmyadmin', '/actuator', '/config.json', '/.git', '/cgi-bin'];
const SCANNER_PATH_PATTERN = /\.(php[0-9]?|phtml|asp|aspx|ashx|jsp|jspx|cgi|pl|cfm)$|^\/(vendor|wp-includes|wp-json|administrator|joomla|typo3|magento|owa|autodiscover|solr|jenkins|manager\/html|\.aws|\.ssh|\.svn|\.hg|\.DS_Store|server-status|telescope|_ignition)(\/|$)/i;
// Tools that announce themselves.
const ATTACK_TOOL_UA = /sqlmap|nikto|nmap|masscan|zgrab|wpscan|nuclei|dirbuster|gobuster|acunetix|nessus|openvas|hydra|havij|fimap|w3af|jndi:|\$\{/i;

const GOOGLE_UA = ['googlebot', 'adsbot-google', 'mediapartners-google', 'google-inspectiontool', 'google-site-verification', 'google-searchconsole', 'googleother', 'storebot-google', 'feedfetcher-google', 'apis-google', 'pagespeed', 'lighthouse'];
const GOOGLE_IP_PREFIXES = ['66.249.', '64.233.', '72.14.', '74.125.', '142.250.', '172.253.', '209.85.', '216.58.', '216.239.'];
const CRAWLER_UA = ['facebookexternalhit', 'facebookbot', 'facebot', 'meta-externalagent', 'twitterbot', 'linkedinbot', 'pinterest', 'redditbot', 'slackbot', 'slack-imgproxy', 'discordbot', 'telegrambot', 'whatsapp', 'bingbot', 'adidxbot', 'msnbot', 'bingpreview', 'duckduckbot', 'duckduckgo-favicons-bot', 'applebot', 'yandexbot', 'embedly', 'bitlybot', 'skypeuripreview', 'iframely', 'mastodon', 'bluesky'];

export function isTrustedCrawler(ip: string, userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  return GOOGLE_UA.some((p) => ua.includes(p)) || CRAWLER_UA.some((p) => ua.includes(p)) || GOOGLE_IP_PREFIXES.some((p) => ip.startsWith(p));
}

const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'localhost';
export function isScannerPath(path: string): boolean {
  const p = path.split('?')[0]!.toLowerCase();
  return SCANNER_PATHS.some((s) => p.startsWith(s)) || SCANNER_PATH_PATTERN.test(p);
}

// ---------------------------------------------------------------------------
// The block list: database of record, memory for speed
// ---------------------------------------------------------------------------

const blocked = new Map<string, number>(); // ip → expiresAt (ms)
let lastSync = 0;
let syncing: Promise<void> | null = null;

/** Load live blocks from the database (at start, then every minute) so restarts and manual edits are honored. */
export function syncBlockedIPs(force = false): Promise<void> {
  if (syncing) return syncing;
  if (!force && Date.now() - lastSync < 60_000) return Promise.resolve();
  syncing = prisma.blockedIP.findMany({ where: { expiresAt: { gt: new Date() } }, select: { ipAddress: true, expiresAt: true } })
    .then((rows) => { blocked.clear(); for (const r of rows) blocked.set(r.ipAddress, r.expiresAt.getTime()); lastSync = Date.now(); })
    .catch((e) => { console.warn('[bot-blocker] could not load the block list:', e?.message ?? e); lastSync = Date.now(); })
    .finally(() => { syncing = null; });
  return syncing;
}

function isBlockedFast(ip: string): boolean {
  const until = blocked.get(ip);
  if (!until) return false;
  if (until > Date.now()) return true;
  blocked.delete(ip);
  return false;
}

interface Meta { path?: string; userAgent?: string }
const clip = (s: string | undefined, n: number) => (s ? s.slice(0, n) : null);

export async function blockIP(ip: string, reason: string, meta: Meta = {}, durationMs = BLOCK_MS): Promise<boolean> {
  if (!ip || ip === 'unknown' || isLoopback(ip)) return false;
  const expiresAt = new Date(Date.now() + durationMs);
  blocked.set(ip, expiresAt.getTime());
  try {
    await prisma.blockedIP.upsert({
      where: { ipAddress: ip },
      create: { ipAddress: ip, reason: reason.slice(0, 300), expiresAt, lastUserAgent: clip(meta.userAgent, 300), lastPath: clip(meta.path, 300) },
      update: { reason: reason.slice(0, 300), expiresAt, violationCount: { increment: 1 }, lastUserAgent: clip(meta.userAgent, 300), lastPath: clip(meta.path, 300) },
    });
    // The firewall watcher picks this up within seconds; without it the 403 above still holds.
    await appendFile(PENDING_FILE, `${ip}\n`).catch(() => undefined);
    console.log(`[bot-blocker] BLOCKED ${ip}: ${reason} (until ${expiresAt.toISOString()})`);
    return true;
  } catch (e: any) {
    console.warn('[bot-blocker] could not save a block:', e?.message ?? e);
    return false;
  }
}

export async function unblockIP(ip: string): Promise<void> {
  blocked.delete(ip);
  strikes.delete(ip);
  await prisma.blockedIP.deleteMany({ where: { ipAddress: ip } });
  await prisma.suspiciousActivity.deleteMany({ where: { ipAddress: ip } });
}

/** Note something suspicious; enough of it in an hour blocks the address. Returns true when it is now blocked. */
export async function recordSuspiciousActivity(ip: string, reason: string, meta: Meta = {}): Promise<boolean> {
  if (!ip || ip === 'unknown' || isLoopback(ip)) return false;
  try {
    await prisma.suspiciousActivity.create({ data: { ipAddress: ip, reason: reason.slice(0, 300), path: clip(meta.path, 300), userAgent: clip(meta.userAgent, 300) } });
    const recent = await prisma.suspiciousActivity.count({ where: { ipAddress: ip, createdAt: { gte: new Date(Date.now() - STRIKE_WINDOW_MS) } } });
    if (recent >= STRIKES_TO_BLOCK) return blockIP(ip, reason, meta);
  } catch (e: any) {
    console.warn('[bot-blocker] could not record activity:', e?.message ?? e);
  }
  return false;
}

/** Drop expired blocks and week-old activity. */
export async function cleanupBotBlocker(): Promise<void> {
  try {
    await prisma.blockedIP.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await prisma.suspiciousActivity.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
  } catch { /* next run */ }
}

// ---------------------------------------------------------------------------
// The middleware
// ---------------------------------------------------------------------------

const rate = new Map<string, { count: number; start: number; struck: boolean }>();
const strikes = new Map<string, number>();
let lastSweep = Date.now();

function overRate(ip: string): boolean {
  const now = Date.now();
  if (now - lastSweep > 5 * RATE_WINDOW_MS) { for (const [k, v] of rate) if (now - v.start > RATE_WINDOW_MS) rate.delete(k); lastSweep = now; }
  const r = rate.get(ip);
  if (!r || now - r.start > RATE_WINDOW_MS) { rate.set(ip, { count: 1, start: now, struck: false }); return false; }
  r.count++;
  // One strike per window, the moment the limit is passed.
  if (r.count > RATE_LIMIT && !r.struck) { r.struck = true; return true; }
  return false;
}

const refuse = (res: Response) => res.status(403).type('text/plain').send('Forbidden');

export function botGuard(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || 'unknown';
  const ua = req.get('user-agent') ?? '';
  const path = req.originalUrl || req.url;
  void syncBlockedIPs();

  if (isLoopback(ip) || ip === 'unknown') { next(); return; }
  // Signed-in staff are never locked out of the admin by this.
  const staff = req.session?.role === 'ADMIN' || req.session?.role === 'STAFF';
  if (staff) { next(); return; }
  if (isTrustedCrawler(ip, ua)) { next(); return; }

  if (isBlockedFast(ip)) { refuse(res); return; }

  if (isScannerPath(path)) {
    void prisma.suspiciousActivity.create({ data: { ipAddress: ip, reason: 'Scanner path', path: clip(path, 300), userAgent: clip(ua, 300) } }).catch(() => undefined);
    void blockIP(ip, `Scanner path: ${path.split('?')[0]!.slice(0, 120)}`, { path, userAgent: ua }, SCANNER_BLOCK_MS);
    refuse(res); return;
  }
  if (ATTACK_TOOL_UA.test(ua)) {
    void prisma.suspiciousActivity.create({ data: { ipAddress: ip, reason: 'Attack tool user agent', path: clip(path, 300), userAgent: clip(ua, 300) } }).catch(() => undefined);
    void blockIP(ip, 'Attack tool user agent', { path, userAgent: ua }, SCANNER_BLOCK_MS);
    refuse(res); return;
  }

  // Our own providers call the webhooks in bursts; a signed-in publisher or shop works the portal hard. Neither is rate-struck.
  if (!path.startsWith('/api/webhooks/') && !req.session && overRate(ip)) {
    void recordSuspiciousActivity(ip, `More than ${RATE_LIMIT} requests in a minute`, { path, userAgent: ua });
  }
  next();
}

/** Start the periodic sync and cleanup. */
export function startBotBlocker(): void {
  void syncBlockedIPs(true);
  setInterval(() => void cleanupBotBlocker(), 60 * 60 * 1000).unref();
}
