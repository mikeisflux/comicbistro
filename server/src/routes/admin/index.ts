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
import accounting from './accounting.js';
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
router.use('/accounting', requirePermission('accounting'), accounting);
// Labels serve both the shop and Distribution; the router checks the permission per order.
router.use('/shipping', shipping);
// Preflight first: it has its own guard (pod OR preflight) and must not be
// swallowed by the pod router's permission check.
router.use('/pod/preflight', podPreflight);
router.use('/pod', requirePermission('pod'), pod);

export default router;
