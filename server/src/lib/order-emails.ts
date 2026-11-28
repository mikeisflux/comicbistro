import { prisma } from '../db.js';
import { sendEmail } from './mailgun.js';
import { getSetting } from './settings.js';

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

async function resolveStoreName(): Promise<string> {
  return (await getSetting('store.name')) ?? 'Comic Bistro';
}

/** The shipping line of a totals table: "Free" only when a method was chosen and it cost nothing; a wholesale order billed later says so. */
function shippingCell(order: { shippingCents: number; shippingMethod: string | null; source?: string | null }): string {
  if (order.shippingCents > 0) return formatMoney(order.shippingCents);
  if (order.source === 'retailer') return 'Billed at cost when shipped';
  return order.shippingMethod ? 'Free' : formatMoney(0);
}

/** True when the email went out; false when the order has no tracking number yet (nothing to say). */
export async function sendShippingNotificationEmail(orderId: string): Promise<boolean> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { shipments: { orderBy: { createdAt: 'desc' }, take: 1, select: { carrier: true, service: true } } } });
  if (!order || !order.trackingNumber) return false;

  const storeName = await resolveStoreName();
  // The carrier that actually took the box, when a shipment recorded one;
  // the checkout's method name otherwise ("Billed at cost when shipped" is
  // not a carrier).
  const carrier = order.shipments[0]?.carrier ? [order.shipments[0].carrier, order.shipments[0].service].filter(Boolean).join(' ') : order.source === 'retailer' ? '' : order.shippingMethod ?? '';
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:auto">
      <h2>Your order is on its way!</h2>
      <p>Order <strong>${escape(order.number)}</strong> shipped${carrier ? ` via ${escape(carrier)}` : ''}.</p>
      <p><strong>Tracking:</strong> <code>${escape(order.trackingNumber)}</code></p>
      <p style="margin-top:2rem;color:#666;font-size:0.9rem">${escape(storeName)}</p>
    </div>
  `;

  try {
    const { providerRef } = await sendEmail({
      trackClicks: false,
      to: { email: order.email },
      subject: `Order ${order.number} has shipped`,
      html,
      tags: [`order:${order.number}`, 'shipping-notification'],
    });
    await prisma.orderStatusEvent.create({
      data: {
        orderId: order.id,
        kind: 'email',
        message: `Shipping email sent to ${order.email}${providerRef ? ` (${providerRef})` : ''}`,
      },
    });
    return true;
  } catch (e: any) {
    await prisma.orderStatusEvent.create({
      data: {
        orderId: order.id,
        kind: 'email',
        message: `Failed to send shipping email: ${e.message}`,
      },
    });
    throw e;
  }
}

export async function sendOrderCancelledEmail(orderId: string, reason?: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return;

  const storeName = await resolveStoreName();
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:auto">
      <h2>Order ${escape(order.number)} cancelled</h2>
      <p>${reason ? escape(reason) : 'Your order has been cancelled.'}</p>
      <p>If you didn't request this cancellation, please contact us right away.</p>
      <p style="margin-top:2rem;color:#666;font-size:0.9rem">${escape(storeName)}</p>
    </div>
  `;

  try {
    const { providerRef } = await sendEmail({
      trackClicks: false,
      to: { email: order.email },
      subject: `Order ${order.number} cancelled`,
      html,
      tags: [`order:${order.number}`, 'order-cancelled'],
    });
    await prisma.orderStatusEvent.create({
      data: {
        orderId: order.id,
        kind: 'email',
        message: `Cancellation email sent${providerRef ? ` (${providerRef})` : ''}`,
      },
    });
  } catch {
    // swallow — cancellation email isn't critical
  }
}

export async function sendPayRequestEmail(orderId: string, payUrl: string): Promise<{ sent: boolean; error?: string }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, user: { select: { firstName: true } } },
  });
  if (!order) return { sent: false, error: 'Order not found' };
  const storeName = await resolveStoreName();
  const first = String((order.shippingAddress as any)?.firstName || order.user?.firstName || '').trim();
  const itemsHtml = order.items.map((i) =>
    `<tr>
      <td style="padding:8px;border-bottom:1px solid #eee">${escape(i.name)} × ${i.quantity}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${formatMoney(i.totalCents)}</td>
    </tr>`
  ).join('');
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:auto">
      <h2>Your order is ready to pay</h2>
      <p>${first ? `Hi ${escape(first)}, we` : 'We'} set up order <strong>${escape(order.number)}</strong> for you. Here is what is in it:</p>
      <table style="width:100%;border-collapse:collapse;margin-top:1rem">${itemsHtml}</table>
      <table style="width:100%;margin-top:1rem">
        <tr><td>Subtotal</td><td style="text-align:right">${formatMoney(order.subtotalCents)}</td></tr>
        ${order.discountCents > 0 ? `<tr><td>Discount${order.couponCode ? ` (${escape(order.couponCode)})` : ''}</td><td style="text-align:right">−${formatMoney(order.discountCents)}</td></tr>` : ''}
        <tr><td>Shipping${order.shippingMethod ? ` · ${escape(order.shippingMethod)}` : ''}</td><td style="text-align:right">${shippingCell(order)}</td></tr>
        <tr><td>Tax</td><td style="text-align:right">${formatMoney(order.taxCents)}</td></tr>
        <tr style="font-weight:700"><td>Total</td><td style="text-align:right">${formatMoney(order.totalCents)}</td></tr>
      </table>
      <p style="margin-top:1.5rem"><a href="${payUrl}" style="display:inline-block;padding:12px 22px;background:#c61a22;color:#fff;text-decoration:none;border-radius:6px;font-weight:700">Pay ${formatMoney(order.totalCents)} now</a></p>
      <p style="color:#666;font-size:0.9rem">Pay securely with PayPal or any major card — no account needed. The link works for 30 days. ${order.source === 'retailer' ? (order.status === 'SHIPPED' || order.status === 'DELIVERED' ? 'Your books have shipped; this is the invoice for them.' : 'Your books ship on the catalog schedule; shipping is billed at cost.') : 'Nothing ships or prints until the order is paid.'}</p>
      <p style="color:#666;font-size:0.9rem">Questions, or something not right? Just reply to this email.</p>
      <p style="margin-top:2rem;color:#666;font-size:0.9rem">${escape(storeName)}</p>
    </div>
  `;
  try {
    const { providerRef } = await sendEmail({
      trackClicks: false,
      to: { email: order.email },
      subject: `Order ${order.number} is ready to pay — ${formatMoney(order.totalCents)}`,
      html,
      tags: [`order:${order.number}`, 'order-pay-request'],
    });
    await prisma.orderStatusEvent.create({
      data: { orderId: order.id, kind: 'email', message: `Pay link emailed to ${order.email}${providerRef ? ` (${providerRef})` : ''}` },
    });
    return { sent: true };
  } catch (e: any) {
    const error: string = e?.message ?? 'The email could not be sent';
    await prisma.orderStatusEvent.create({
      data: { orderId: order.id, kind: 'email', message: `Failed to email the pay link to ${order.email}: ${error}` },
    });
    return { sent: false, error };
  }
}
