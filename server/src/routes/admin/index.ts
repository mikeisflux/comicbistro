/**
 * The admin API. Every area needs its permission (admins have all; see
 * lib/permissions.ts). Distribution is the heart of the site; the rest is
 * the shared machinery around it (users, email, media, settings, backups).
 */
import mailbox from './mailbox.js';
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
import catalogExport from './catalog-export.js';
import crm from './crm.js';
import { requireAdmin } from '../../middleware/auth.js';
import { requirePermission } from '../../lib/permissions.js';

const router = Router();
router.use(requireAdmin);

router.use('/users', users);
router.use('/settings', requirePermission('settings'), settings);
// Email checks its own access (routes/admin/email.ts): the Email permission, or a mailbox of one's own for the inbox only.
router.use('/email', email);
router.use('/mailbox', mailbox);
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
  const { managerIds } = await import('../../lib/accounting.js');
  const isManager = (await managerIds()).has(me);
  if (!isManager) return res.json({ isManager: false });
  const d = (v: unknown, end: boolean) => { const s = String(v ?? ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z`) : null; };
  const [period, all] = await Promise.all([managerDetail(me, { from: d(req.query.from, false), to: d(req.query.to, true) }), managerDetail(me, { from: null, to: null })]);
  const { listStatements } = await import('../../lib/manager-statements.js');
  res.json({ isManager: true, ...period, earnedAllCents: all.lines.reduce((n, l) => n + l.commissionCents, 0), statements: await listStatements(me) });
});
/** A manager's own payout details. Masked once saved; only they and the admins can change them. */
router.get('/my-payout-account', async (req, res) => {
  const { payoutSummary } = await import('../../lib/payout-accounts.js');
  res.json({ account: await payoutSummary({ userId: req.session!.sub }) });
});
router.put('/my-payout-account', async (req, res) => {
  const { savePayoutAccount, PayoutInputError } = await import('../../lib/payout-accounts.js');
  const { managerIds } = await import('../../lib/accounting.js');
  if (!(await managerIds()).has(req.session!.sub)) return res.status(403).json({ error: 'Only managers keep payout details here.' });
  try { res.json({ account: await savePayoutAccount({ userId: req.session!.sub }, req.body ?? {}, { email: req.session!.email ?? null, ip: req.ip ?? null }) }); }
  catch (e) { if (e instanceof PayoutInputError) return res.status(400).json({ error: e.message }); throw e; }
});
router.use('/accounting', requirePermission('accounting'), accounting);
// The managers' CRM: the shops and publishers they are courting, from lead to confirmed applicant.
router.use('/crm', requirePermission('pod'), crm);
// Labels serve both the shop and Distribution; the router checks the permission per order.
router.use('/shipping', shipping);
// Preflight first: it has its own guard (pod OR preflight) and must not be
// swallowed by the pod router's permission check.
router.use('/pod/preflight', podPreflight);
router.use('/pod/catalog-export', requirePermission('pod'), catalogExport);
router.use('/pod', requirePermission('pod'), pod);

export default router;
