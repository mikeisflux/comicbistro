/**
 * Security overview: accounts, recent sign-ins and failed attempts, from the
 * user event log. (The storefront's IP blocker did not come along.)
 */
import { Router } from 'express';
import { prisma } from '../../db.js';

const router = Router();

router.get('/stats', async (_req, res) => {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [activeUsers, staff, logins24h, failed24h] = await Promise.all([
    prisma.user.count({ where: { active: true } }),
    prisma.user.count({ where: { role: { in: ['ADMIN', 'STAFF'] }, active: true } }),
    prisma.userEvent.count({ where: { action: 'login', createdAt: { gt: since } } }),
    prisma.userEvent.count({ where: { action: 'login_failed', createdAt: { gt: since } } }),
  ]);
  res.json({ activeUsers, staff, logins24h, failedLogins24h: failed24h, blockedIPs: 0, users2FAEnabled: 0, blockedPreview: [] });
});

router.get('/recent', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 200), 1000);
  const events = await prisma.userEvent.findMany({ where: { action: { in: ['login', 'login_failed', 'password_set', 'password_reset_used', 'disabled', 'role_changed', 'permissions_changed'] } }, orderBy: { createdAt: 'desc' }, take: limit, include: { user: { select: { email: true, role: true } } } });
  res.json({ events });
});

export default router;
