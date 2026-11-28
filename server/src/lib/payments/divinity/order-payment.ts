/**
 * Paying for an order through Divinity's hosted checkout.
 *
 *   startOrderCheckout   opens (or reopens) the session for the order's total
 *   confirmOrderCheckout asks Divinity what happened to a session and settles
 *   recordOrderPaid      the one place a Divinity payment marks an order paid
 *
 * The browser's confirm call and the webhook can both arrive for the same
 * payment; the compare-and-set on the order's paymentStatus lets exactly one
 * of them settle it and send the receipt.
 */
import { prisma } from '../../../db.js';
import { HttpError } from '../../../middleware/error.js';
import { getSetting } from '../../settings.js';
import { orderPayLink } from '../../manual-order.js';
import { paidStatusFor, sendPaidReceipt, settlePaidOrder } from '../../paid-order.js';
import { createCheckoutSession, getCheckoutSession, type CheckoutSurface } from './checkout.js';

export const PROVIDER = 'divinity';

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

async function logoUrl(): Promise<string | undefined> {
  const logo = String((await getSetting<string>('store.logoUrl')) ?? '').trim();
  if (!logo) return undefined;
  if (/^https:\/\//i.test(logo)) return logo;
  const base = ((await getSetting<string>('store.publicUrl')) || process.env.PUBLIC_URL || 'https://comicbistro.com').replace(/\/$/, '');
  return logo.startsWith('/') ? `${base}${logo}` : undefined;
}

export async function startOrderCheckout(orderId: string, surface: CheckoutSurface): Promise<{ checkoutUrl: string; sessionId: string; surface: CheckoutSurface; alreadyComplete: boolean }> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.totalCents <= 0) throw new HttpError(400, `Order ${order.number} has nothing to pay.`);
  if (order.paymentStatus === 'CAPTURED') throw new HttpError(409, `Order ${order.number} is already paid.`);

  const returnUrl = await orderPayLink(order.id, order.number);
  const input = {
    referenceId: order.id,
    groupId: order.retailerId ?? 'wholesale',
    platformUserId: order.userId ?? order.retailerId ?? order.id,
    email: order.email,
    amountCents: order.totalCents,
    description: order.source === 'shop' ? `Comic Bistro order ${order.number}` : order.source === 'listing_fee' ? `Comic Bistro listing fee ${order.number}` : `Comic Bistro wholesale order ${order.number}`,
    returnUrl,
    cancelUrl: returnUrl,
    partnerLogoUrl: await logoUrl(),
    // In the iframe our page owns what happens next; on a redirect their
    // page must send the payer back.
    disableAutoRedirect: surface === 'embed',
  };

  // One session per amount and surface: reloading the page gets the same
  // session back instead of a new intent. A total that changed (shipping set
  // at packing) gets a fresh one, and so does a session that already died.
  let created = await createCheckoutSession({ ...input, idempotencyKey: `cb:${order.id}:${order.totalCents}:${surface}` });
  const dead = created.ok && created.session.reused && ['expired', 'canceled', 'failed'].includes(created.session.status ?? '');
  if (!created.ok || dead) {
    created = await createCheckoutSession({ ...input, idempotencyKey: `cb:${order.id}:${order.totalCents}:${surface}:${Date.now()}` });
  }
  if (!created.ok) throw new HttpError(502, `Checkout could not be opened: ${created.error}`);
  const session = created.session;

  // Keep one waiting payment row per order, pointing at the live session.
  const existing = await prisma.payment.findFirst({ where: { orderId: order.id, provider: PROVIDER, providerRef: session.sessionId } });
  if (!existing) {
    await prisma.payment.deleteMany({ where: { orderId: order.id, provider: PROVIDER, status: 'PENDING' } });
    await prisma.payment.create({ data: { orderId: order.id, provider: PROVIDER, providerRef: session.sessionId, amountCents: order.totalCents, status: 'PENDING' } });
  }

  return { checkoutUrl: session.checkoutUrl, sessionId: session.sessionId, surface, alreadyComplete: session.status === 'complete' };
}

/**
 * A Divinity payment for this order succeeded: record it and, if the order
 * was still waiting, mark it paid, settle it and send the receipt. Safe to
 * call any number of times for the same payment.
 */
export async function recordOrderPaid(args: { orderId: string; sessionId?: string | null; paymentIntentId?: string | null; amountCents?: number | null; source: string }): Promise<{ settled: boolean }> {
  const order = await prisma.order.findUnique({ where: { id: args.orderId } });
  if (!order) return { settled: false };
  const refs = [args.sessionId, args.paymentIntentId].filter((r): r is string => !!r);
  const ref = args.paymentIntentId ?? args.sessionId ?? null;
  const amountCents = typeof args.amountCents === 'number' && args.amountCents > 0 ? args.amountCents : order.totalCents;
  const rawPayload = { sessionId: args.sessionId ?? null, paymentIntentId: args.paymentIntentId ?? null, amountCents, source: args.source };

  const cas = await prisma.order.updateMany({
    where: { id: order.id, paymentStatus: { in: ['PENDING', 'FAILED'] } },
    data: { paymentStatus: 'CAPTURED', status: paidStatusFor(order.status) as never },
  });

  // The row to mark: the one holding this session or intent, else (a webhook
  // that names only the intent) the order's waiting checkout.
  const row =
    (refs.length ? await prisma.payment.findFirst({ where: { orderId: order.id, provider: PROVIDER, providerRef: { in: refs } } }) : null) ??
    (cas.count > 0 ? await prisma.payment.findFirst({ where: { orderId: order.id, provider: PROVIDER, status: 'PENDING' }, orderBy: { createdAt: 'desc' } }) : null);
  if (row) {
    await prisma.payment.update({ where: { id: row.id }, data: { status: 'CAPTURED', providerRef: ref ?? row.providerRef, amountCents, rawPayload } });
  } else if (cas.count > 0) {
    await prisma.payment.create({ data: { orderId: order.id, provider: PROVIDER, providerRef: ref, amountCents, status: 'CAPTURED', rawPayload } });
  }
  if (cas.count === 0) return { settled: false };

  const toStatus = paidStatusFor(order.status);
  await prisma.orderStatusEvent.create({
    data: { orderId: order.id, kind: 'payment', fromStatus: order.paymentStatus, toStatus: 'CAPTURED', message: `Card payment of ${money(amountCents)} completed${ref ? ` (${ref})` : ''}` },
  });
  if (toStatus !== order.status) {
    await prisma.orderStatusEvent.create({ data: { orderId: order.id, kind: 'status', fromStatus: order.status, toStatus, message: 'Order marked paid after a successful card payment' } });
  }
  if (amountCents !== order.totalCents) {
    await prisma.orderStatusEvent.create({
      data: { orderId: order.id, kind: 'note', message: `Heads up: the card was charged ${money(amountCents)} but the order total is ${money(order.totalCents)} (the total changed while a checkout was open). Settle the difference with the shop.` },
    });
    console.error('[divinity] charged amount differs from the order total', { orderId: order.id, charged: amountCents, total: order.totalCents });
  }
  await settlePaidOrder(order.id);
  void sendPaidReceipt(order.id);
  return { settled: true };
}

export type ConfirmStatus = 'paid' | 'pending' | 'failed' | 'expired' | 'canceled';

const ENDED: Record<Exclude<ConfirmStatus, 'paid' | 'pending'>, string> = {
  failed: 'The card was declined or the payment could not be completed. No charge was made. Please try another card.',
  expired: 'The checkout timed out before it was finished. Start the payment again.',
  canceled: 'The payment was canceled. Nothing was charged.',
};

/** Ask Divinity what happened to this order's checkout session and make the order agree. */
export async function confirmOrderCheckout(orderId: string, sessionId: string): Promise<{ status: ConfirmStatus; message?: string }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, paymentStatus: true } });
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.paymentStatus === 'CAPTURED') return { status: 'paid' };

  const looked = await getCheckoutSession(sessionId);
  if (!looked.ok) throw new HttpError(502, 'We could not check the payment just now. If your card was charged, the order will update within a few minutes.');
  const session = looked.session;
  // The session must be this order's: a link holder cannot settle one order
  // with another order's checkout.
  if (session.referenceId !== order.id) throw new HttpError(404, 'That payment does not belong to this order.');

  if (session.status === 'complete') {
    await recordOrderPaid({ orderId: order.id, sessionId: session.sessionId, paymentIntentId: session.paymentIntentId, amountCents: session.amountCents, source: 'confirm' });
    return { status: 'paid' };
  }
  if (session.status === 'pending') return { status: 'pending' };
  if (session.status === 'failed') await markSessionFailed(order.id, session.sessionId, 'the card was declined');
  return { status: session.status, message: ENDED[session.status] };
}

/** A checkout that ended without money: the attempt is recorded, the order stays open to pay. */
export async function markSessionFailed(orderId: string, ref: string, reason: string): Promise<void> {
  const changed = await prisma.payment.updateMany({ where: { orderId, provider: PROVIDER, providerRef: ref, status: 'PENDING' }, data: { status: 'FAILED' } });
  if (changed.count > 0) {
    await prisma.orderStatusEvent.create({ data: { orderId, kind: 'payment', message: `Card payment did not go through (${reason}). No money received; the order is still open to pay.` } });
  }
}
