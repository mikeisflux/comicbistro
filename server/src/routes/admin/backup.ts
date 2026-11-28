import { Router } from 'express';
import { prisma } from '../../db.js';

const router = Router();

/**
 * Produces a JSON export of all app data (excluding secrets).
 *
 * For a production backup you'd also want `pg_dump` at the DB level — this
 * endpoint is the *application-level* backup: a deterministic snapshot of
 * the data the admin sees, suitable for diffing, seeding a dev env, or
 * restoring selectively into another install.
 */
router.get('/export', async (_req, res) => {
  const [users, partners, retailers, cycles, listings, orders, orderItems, payments, coupons, emailTemplates, emailSubscribers, emailLists, emailListMembers, emailCampaigns, emailAttachments, emailSends, settings] = await Promise.all([
    prisma.user.findMany({ select: { id: true, email: true, firstName: true, lastName: true, role: true, partnerId: true, retailerId: true, createdAt: true } }),
    prisma.partner.findMany(),
    prisma.retailer.findMany({ omit: { integrationKeyHash: true, webhookSecret: true } }),
    prisma.catalogCycle.findMany(),
    prisma.listing.findMany(),
    prisma.order.findMany(),
    prisma.orderItem.findMany(),
    prisma.payment.findMany({ select: { id: true, orderId: true, provider: true, providerRef: true, amountCents: true, status: true, createdAt: true } }),
    prisma.coupon.findMany(),
    prisma.emailTemplate.findMany(),
    prisma.emailSubscriber.findMany(),
    prisma.emailList.findMany(),
    prisma.emailListMember.findMany(),
    prisma.emailCampaign.findMany(),
    prisma.emailAttachment.findMany(),
    prisma.emailSend.findMany(),
    // Include non-secret settings; mask secrets.
    prisma.setting.findMany({ where: { encrypted: false } }),
  ]);
  const payload = {
    generatedAt: new Date().toISOString(),
    schemaVersion: 2,
    data: { users, partners, retailers, cycles, listings, orders, orderItems, payments, coupons, emailTemplates, emailSubscribers, emailLists, emailListMembers, emailCampaigns, emailAttachments, emailSends, settings },
  };
  const filename = `comicbistro-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.json(payload);
});

/** Quick stats so the admin can see what would be included in a backup. */
router.get('/stats', async (_req, res) => {
  const [listings, orders, users, subscribers, templates, campaigns, sends] = await Promise.all([
    prisma.listing.count(), prisma.order.count(), prisma.user.count(), prisma.emailSubscriber.count(), prisma.emailTemplate.count(), prisma.emailCampaign.count(), prisma.emailSend.count(),
  ]);
  res.json({ listings, orders, users, subscribers, templates, campaigns, sends });
});

export default router;
