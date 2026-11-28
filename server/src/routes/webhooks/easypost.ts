/**
 * POST /api/webhooks/easypost
 *
 * EasyPost tells us when a package moves. We act on `tracker.updated`: a
 * label's shipment follows the carrier's status, and an order whose every
 * label has been delivered is marked DELIVERED.
 *
 * When a webhook secret is set (Admin → Settings → Shipping, the same secret
 * entered on the webhook in EasyPost), each delivery must carry
 * `X-Hmac-Signature: hmac-sha256-hex=<hex>`, the HMAC-SHA256 of the raw body.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma } from '../../db.js';
import { getSetting } from '../../lib/settings.js';

const router = Router();

export function verifyEasypostSignature(rawBody: string, header: string, secret: string): boolean {
  const given = header.replace(/^hmac-sha256-hex=/i, '').trim();
  if (!given || !secret) return false;
  const expected = crypto.createHmac('sha256', secret.normalize('NFKD')).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const STATUS: Record<string, string> = { pre_transit: 'PURCHASED', in_transit: 'IN_TRANSIT', out_for_delivery: 'IN_TRANSIT', available_for_pickup: 'IN_TRANSIT', delivered: 'DELIVERED' };

router.post('/', async (req, res) => {
  const secret = String((await getSetting<string>('easypost.webhookSecret')) ?? '').trim();
  if (!secret) return res.status(503).json({ error: 'EasyPost webhook secret not configured' });
  if (!verifyEasypostSignature((req as any).rawBody ?? '', String(req.headers['x-hmac-signature'] ?? ''), secret)) return res.status(401).json({ error: 'Invalid signature' });

  const evt = req.body as { description?: string; result?: { tracking_code?: string; status?: string; shipment_id?: string } };
  if (evt?.description !== 'tracker.updated' && evt?.description !== 'tracker.created') return res.json({ ok: true, ignored: evt?.description ?? 'unknown' });
  const code = String(evt.result?.tracking_code ?? '');
  const carrierStatus = String(evt.result?.status ?? '');
  const next = STATUS[carrierStatus];
  if (!code || !next) return res.json({ ok: true });

  const shipment = await prisma.shipment.findFirst({ where: { trackingCode: code, easypostShipmentId: { not: null } }, include: { order: { select: { id: true, status: true } } } });
  if (!shipment || shipment.status === 'VOIDED' || shipment.status === next) return res.json({ ok: true });
  // Status only moves forward: a late "in transit" does not undo "delivered".
  const rank: Record<string, number> = { PURCHASED: 0, IN_TRANSIT: 1, DELIVERED: 2 };
  if ((rank[next] ?? 0) < (rank[shipment.status] ?? 0)) return res.json({ ok: true });
  await prisma.shipment.update({ where: { id: shipment.id }, data: { status: next } });

  if (next === 'DELIVERED' && shipment.order.status === 'SHIPPED') {
    const open = await prisma.shipment.count({ where: { orderId: shipment.orderId, easypostShipmentId: { not: null }, status: { notIn: ['DELIVERED', 'VOIDED'] } } });
    if (open === 0) {
      await prisma.order.update({ where: { id: shipment.orderId }, data: { status: 'DELIVERED', events: { create: { kind: 'status', fromStatus: 'SHIPPED', toStatus: 'DELIVERED', actorName: 'Carrier', message: `Delivered (${code})` } } } });
    }
  }
  res.json({ ok: true });
});

export default router;
