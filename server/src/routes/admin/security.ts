/**
 * Security overview: accounts, recent sign-ins and failed attempts, from the
 * user event log, plus the bot blocker: who is blocked, what it has seen,
 * and unblocking or blocking an address by hand.
 */
import { Router } from 'express';
import { isIP } from 'node:net';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { blockIP, syncBlockedIPs, unblockIP } from '../../lib/bot-blocker.js';

const router = Router();

router.get('/stats', async (_req, res) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [blockedIPs, activeUsers, staff, logins24h, failed24h] = await Promise.all([
    prisma.blockedIP.count({ where: { expiresAt: { gt: new Date() } } }),
    prisma.user.count({ where: { active: true } }),
    prisma.user.count({ where: { role: { in: ['ADMIN', 'STAFF'] }, active: true } }),
    prisma.userEvent.count({ where: { action: 'login', createdAt: { gt: since } } }),
    prisma.userEvent.count({ where: { action: 'login_failed', createdAt: { gt: since } } }),
  ]);
  res.json({ activeUsers, staff, logins24h, failedLogins24h: failed24h, blockedIPs, users2FAEnabled: 0, blockedPreview: [] });
});

router.get('/recent', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 200), 1000);
  const events = await prisma.userEvent.findMany({ where: { action: { in: ['login', 'login_failed', 'password_set', 'password_reset_used', 'disabled', 'role_changed', 'permissions_changed'] } }, orderBy: { createdAt: 'desc' }, take: limit, include: { user: { select: { email: true, role: true } } } });
  res.json({ events });
});

/** The bot blocker: live blocks and the last things it flagged. */
router.get('/bots', async (_req, res) => {
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [blocked, activity, flagged24h] = await Promise.all([
    prisma.blockedIP.findMany({ where: { expiresAt: { gt: new Date() } }, orderBy: { blockedAt: 'desc' }, take: 300 }),
    prisma.suspiciousActivity.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.suspiciousActivity.count({ where: { createdAt: { gte: dayAgo } } }),
  ]);
  res.json({ blocked, activity, flagged24h });
});

router.post('/bots/unblock', async (req, res) => {
  const { ip } = z.object({ ip: z.string().trim().min(2).max(60) }).parse(req.body);
  await unblockIP(ip);
  res.json({ ok: true });
});

router.post('/bots/block', async (req, res) => {
  const body = z.object({ ip: z.string().trim(), days: z.coerce.number().min(1).max(365).default(7), reason: z.string().trim().max(200).optional() }).parse(req.body);
  if (!isIP(body.ip)) throw new HttpError(400, 'That is not an IP address.');
  if (body.ip === req.ip) throw new HttpError(400, 'That is your own address.');
  const ok = await blockIP(body.ip, body.reason || `Blocked by ${req.session?.email ?? 'staff'}`, {}, body.days * 86_400_000);
  if (!ok) throw new HttpError(400, 'That address cannot be blocked.');
  await syncBlockedIPs(true);
  res.json({ ok: true });
});

export default router;
