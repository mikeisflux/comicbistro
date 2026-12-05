/**
 * The admin API. Every area needs its permission (admins have all; see
 * lib/permissions.ts). Distribution is the heart of the site; the rest is
 * the shared machinery around it (users, email, media, settings, backups).
 */
import { Router } from 'express';
import users from './users.js';
import settings from './settings.js';
import email from './email.js';
import security from './security.js';
import backup from './backup.js';
import media from './media.js';
import coupons from './coupons.js';
import shop from './shop.js';
import shipping from './shipping.js';
import pod from './pod.js';
import sentinel from './sentinel.js';
import accounting, { managerDetail } from './accounting.js';
import podPreflight from './pod-preflight.js';
import { requireAdmin } from '../../middleware/auth.js';
import { requirePermission } from '../../lib/permissions.js';

const router = Router();
router.use(requireAdmin);

router.use('/users', users);
router.use('/settings', requirePermission('settings'), settings);
router.use('/email', requirePermission('email'), email);
router.use('/security', requirePermission('settings'), security);
router.use('/sentinel', requirePermission('settings'), sentinel);
router.use('/backup', requirePermission('settings'), backup);
router.use('/media', requirePermission('products'), media);
router.use('/coupons', requirePermission('marketing'), coupons);
router.use('/shop', requirePermission('shop'), shop);
// Any staff account that manages shops can see its own commission (and only its own).
router.get('/my-commission', async (req, res) => {
  const { getRotation, getDefaultManagerId } = await import('../../lib/accounting.js');
  const { prisma } = await import('../../db.js');
  const me = req.session!.sub;
  const isManager = (await getRotation()).includes(me) || (await getDefaultManagerId()) === me || (await prisma.retailer.count({ where: { managerId: me } })) > 0;
  if (!isManager) return res.json({ isManager: false });
  const d = (v: unknown, end: boolean) => { const s = String(v ?? ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z`) : null; };
  const [period, all] = await Promise.all([managerDetail(me, { from: d(req.query.from, false), to: d(req.query.to, true) }), managerDetail(me, { from: null, to: null })]);
  const { listStatements } = await import('../../lib/manager-statements.js');
  res.json({ isManager: true, ...period, earnedAllCents: all.lines.reduce((n, l) => n + l.commissionCents, 0), statements: await listStatements(me) });
});
router.use('/accounting', requirePermission('accounting'), accounting);
// Labels serve both the shop and Distribution; the router checks the permission per order.
router.use('/shipping', shipping);
// Preflight first: it has its own guard (pod OR preflight) and must not be
// swallowed by the pod router's permission check.
router.use('/pod/preflight', podPreflight);
router.use('/pod', requirePermission('pod'), pod);

export default router;
