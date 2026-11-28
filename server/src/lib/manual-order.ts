/**
 * Paying for a wholesale order: the pay link a shop opens, whether the order
 * is still waiting for its money, and "mark paid" when staff took the money
 * another way. (Named after its Printing Comics origin; here every order is
 * a shop's wholesale order.)
 */
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { getSetting } from './settings.js';
import { settlePaidOrder, sendPaidReceipt } from './paid-order.js';
import { orderViewToken } from './order-view.js';

export interface Actor { userId: string | null; email: string | null; name: string | null }

export const PAYMENT_METHODS: { key: string; label: string }[] = [
  { key: 'cash', label: 'Cash' },
  { key: 'check', label: 'Check' },
  { key: 'paypal-invoice', label: 'PayPal invoice / PayPal.me' },
  { key: 'venmo', label: 'Venmo' },
  { key: 'zelle', label: 'Zelle' },
  { key: 'card-terminal', label: 'Card (terminal / over the phone)' },
  { key: 'bank', label: 'Bank transfer / wire' },
  { key: 'other', label: 'Other' },
];
export const PAYMENT_KEYS = new Set(PAYMENT_METHODS.map((m) => m.key));

export async function orderPayLink(orderId: string, number: string): Promise<string> {
  const base = ((await getSetting<string>('store.publicUrl')) || process.env.PUBLIC_URL || 'https://comicbistro.com').replace(/\/$/, '');
  return `${base}/order/${encodeURIComponent(number)}?t=${encodeURIComponent(orderViewToken(orderId))}&pay=1`;
}

/**
 * Can the customer pay for this order on its page? Only a staff-created order
 * that is still waiting for its money — and not one with a payment already
 * in flight (a pending row holding the processor's answer), which must not
 * be paid twice.
 */
export async function orderPayable(order: { id: string; source: string | null; status: string; paymentStatus: string; totalCents: number }): Promise<boolean> {
  // Staff-placed orders are paid before anything prints. Wholesale (retailer)
  // orders are billed later: shipping is set when the boxes are packed, so an
  // order may well have shipped before the shop pays its invoice.
  const open = order.source === 'retailer' ? ['PENDING', 'SHIPPED', 'DELIVERED'].includes(order.status) : order.status === 'PENDING';
  // A merch shop order is paid straight after checkout, on the same page; a
  // publisher's listing fee from the link in its email or the portal.
  if (!((order.source === 'admin' || order.source === 'retailer' || order.source === 'shop' || order.source === 'listing_fee') && open && order.paymentStatus === 'PENDING' && order.totalCents > 0)) return false;
  const pending = await prisma.payment.findMany({ where: { orderId: order.id, status: 'PENDING' }, select: { rawPayload: true } });
  return !pending.some((p) => p.rawPayload != null);
}

/** Staff took the money another way: record it and settle the order as paid. */
export async function markOrderPaid(orderId: string, how: { provider: string; reference?: string | null }, actor: Actor) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.paymentStatus === 'CAPTURED') throw new HttpError(409, 'This order is already paid.');
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') throw new HttpError(409, `This order is ${order.status.toLowerCase()}; it cannot be marked paid.`);
  if (!PAYMENT_KEYS.has(how.provider)) throw new HttpError(400, 'Choose how the order was paid.');
  const reference = how.reference?.trim() || null;
  const by = actor.name ?? actor.email ?? 'staff';
  const label = PAYMENT_METHODS.find((m) => m.key === how.provider)?.label ?? how.provider;
  await prisma.$transaction(async (tx) => {
    // A checkout the customer never finished is just clutter now; a payment
    // still clearing (it has the processor's answer stored) stays.
    const pending = await tx.payment.findMany({ where: { orderId, status: 'PENDING' }, select: { id: true, rawPayload: true } });
    const stale = pending.filter((p) => p.rawPayload == null).map((p) => p.id);
    if (stale.length) await tx.payment.deleteMany({ where: { id: { in: stale } } });
    await tx.payment.create({ data: { orderId, provider: how.provider, providerRef: reference, amountCents: order.totalCents, status: 'CAPTURED' } });
    await tx.order.update({ where: { id: orderId }, data: { paymentStatus: 'CAPTURED', status: order.status === 'PENDING' ? 'PAID' : order.status } });
    await tx.orderStatusEvent.create({
      data: {
        orderId, kind: 'payment', fromStatus: order.paymentStatus, toStatus: 'CAPTURED', actorId: actor.userId, actorName: by,
        message: `Marked paid by ${by} — ${label}${reference ? ` (${reference})` : ''}`,
      },
    });
  });
  await settlePaidOrder(orderId);
  void sendPaidReceipt(orderId);
  return prisma.order.findUnique({ where: { id: orderId } });
}
