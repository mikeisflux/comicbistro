/**
 * POST /api/webhooks/divinity
 *
 * Divinity signs each delivery: `X-Webhook-Signature: t=<unix>,v1=<hex>`,
 * where v1 is HMAC-SHA256 of `<t>.<raw body>` under the webhook secret.
 * Payment events carry our order id in `pledgeId` (the partner API's name
 * for the reference we passed when the checkout session was opened).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma } from '../../db.js';
import { readDivinityConfig } from '../../lib/payments/divinity/client.js';
import { getCheckoutSession } from '../../lib/payments/divinity/checkout.js';
import { PROVIDER, markSessionFailed, recordOrderPaid } from '../../lib/payments/divinity/order-payment.js';

const router = Router();

export function verifyDivinitySignature(rawBody: string, header: string, secret: string, nowMs = Date.now()): boolean {
  const parts = header.split(',').map((p) => p.trim());
  const t = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1 = parts.find((p) => p.startsWith('v1='))?.slice(3);
  if (!t || !v1) return false;
  const age = nowMs / 1000 - Number.parseInt(t, 10);
  // Up to 30s of clock skew ahead, five minutes behind.
  if (!Number.isFinite(age) || age < -30 || age > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(v1);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The order a payment event is about: by our reference, else by a payment row we hold. */
async function orderIdFor(data: Record<string, unknown>): Promise<string | null> {
  const ref = str(data.pledgeId) ?? str(data.pledge_id);
  if (ref && (await prisma.order.findUnique({ where: { id: ref }, select: { id: true } }))) return ref;
  const refs = [str(data.sessionId), str(data.paymentIntentId), str(data.stripePaymentIntentId), str(data.paymentId)].filter((r): r is string => !!r);
  if (!refs.length) return null;
  const payment = await prisma.payment.findFirst({ where: { provider: PROVIDER, providerRef: { in: refs } }, select: { orderId: true } });
  return payment?.orderId ?? null;
}

router.post('/', async (req, res) => {
  const cfg = await readDivinityConfig();
  if (!cfg.webhookSecret) return res.status(503).json({ error: 'Webhook secret not configured' });
  const signature = String(req.headers['x-webhook-signature'] ?? '');
  const rawBody: string = (req as any).rawBody ?? '';
  if (!signature || !verifyDivinitySignature(rawBody, signature, cfg.webhookSecret)) {
    return res.status(400).json({ error: 'Invalid signature' });
  }

  const event = String((req.body as any)?.event ?? '');
  const data = (((req.body as any)?.data ?? {}) as Record<string, unknown>) || {};

  if (event === 'test.ping') {
    return res.json({ success: true, message: 'Webhook received successfully', partnerId: cfg.partnerId || 'unknown', sandboxMode: process.env.NODE_ENV !== 'production' });
  }

  const orderId = await orderIdFor(data);
  if (!orderId) {
    console.warn(`[divinity-webhook] ${event}: no order matches`, { keys: Object.keys(data) });
    return res.json({ success: true, message: 'No matching order' });
  }
  const sessionId = str(data.sessionId);
  const intentId = str(data.paymentIntentId) ?? str(data.stripePaymentIntentId) ?? str(data.paymentId);
  const amount = typeof data.amount === 'number' ? data.amount : null;
  const note = (message: string, kind = 'payment') => prisma.orderStatusEvent.create({ data: { orderId, kind, message } });

  switch (event) {
    case 'payment.succeeded':
      await recordOrderPaid({ orderId, sessionId, paymentIntentId: intentId, amountCents: amount, source: 'webhook payment.succeeded' });
      break;
    case 'checkout.completed': {
      // Take the amount and intent from the session itself rather than
      // trusting the event to carry them.
      const looked = sessionId ? await getCheckoutSession(sessionId) : null;
      if (looked?.ok && looked.session.status === 'complete' && looked.session.referenceId === orderId) {
        await recordOrderPaid({ orderId, sessionId, paymentIntentId: looked.session.paymentIntentId ?? intentId, amountCents: looked.session.amountCents, source: 'webhook checkout.completed' });
      }
      break;
    }
    case 'payment.failed':
    case 'checkout.failed': {
      const reason = str(data.error) ?? str(data.reason) ?? str(data.declineCode) ?? str(data.code) ?? 'declined';
      for (const ref of [sessionId, intentId]) if (ref) await markSessionFailed(orderId, ref, reason);
      break;
    }
    case 'checkout.expired':
    case 'checkout.canceled':
      // The shop walked away from the form. The order stays open to pay.
      if (sessionId) await prisma.payment.deleteMany({ where: { orderId, provider: PROVIDER, providerRef: sessionId, status: 'PENDING' } });
      break;
    case 'refund.completed': {
      // Money went back from Divinity's side. The payment row follows a full
      // refund; the order itself is voided by staff (Distribution → Orders),
      // which also unwinds what the catalog lock raised for it.
      const payment = await prisma.payment.findFirst({ where: { orderId, provider: PROVIDER, status: 'CAPTURED' }, orderBy: { createdAt: 'desc' } });
      if (payment && (amount === null || amount >= payment.amountCents)) {
        await prisma.payment.update({ where: { id: payment.id }, data: { status: 'REFUNDED' } });
      }
      await note(`Card refund${amount !== null ? ` of $${(amount / 100).toFixed(2)}` : ''} completed${str(data.refundId) ? ` (${str(data.refundId)})` : ''}. If the order should be voided, void it from Distribution orders.`);
      break;
    }
    case 'dispute.created':
    case 'chargeback.created':
      await note(`The cardholder disputed this payment${str(data.reason) ? ` (${str(data.reason)})` : ''}${str(data.evidenceDueBy) ? `; evidence is due by ${str(data.evidenceDueBy)}` : ''}.`, 'note');
      console.error('[divinity-webhook] dispute opened', { orderId, disputeId: str(data.disputeId) });
      break;
    case 'dispute.closed':
    case 'dispute.updated':
    case 'dispute.won':
    case 'dispute.withdrawn':
    case 'chargeback.closed':
    case 'chargeback.reversed':
      await note(`Card dispute update: ${event}${str(data.status) ? ` (${str(data.status)})` : ''}.`, 'note');
      break;
    default:
      console.info(`[divinity-webhook] ignoring ${event}`);
  }

  res.json({ success: true });
});

export default router;
