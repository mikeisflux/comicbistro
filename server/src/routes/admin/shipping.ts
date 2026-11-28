/**
 * /api/admin/shipping: live rates and label buying through EasyPost, for
 * merch shop orders and for the boxes of books going to comic shops.
 *
 *   GET  /config                     is it set up, where we ship from, our boxes
 *   PUT  /config                     save the ship-from address and boxes (settings permission)
 *   GET  /orders/:id                 the address, a suggested weight and the labels so far
 *   POST /orders/:id/rates           a box and weight → carrier rates
 *   POST /orders/:id/buy             buy one rate → label, tracking, order marked shipped
 *   POST /shipments/:id/void         void an unused label
 *
 * A shop order needs the `shop` permission, a wholesale order `pod`.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { hasPermission } from '../../lib/permissions.js';
import { boxFor, buyLabel, easypostMode, getBoxes, getFromAddress, rateLabel, rateShipment, refundLabel, saveShippingSetup, toEasypostAddress, DEFAULT_PARCEL } from '../../lib/shipping/easypost.js';
import { sendShippingNotificationEmail } from '../../lib/order-emails.js';

const router = Router();

const actor = (req: Request) => ({ actorId: req.session?.sub ?? null, actorName: req.session?.email ?? 'staff' });
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

router.get('/config', async (req, res) => {
  if (!['shop', 'pod', 'settings'].some((k) => hasPermission(req.session, k as never))) throw new HttpError(403, 'No access to shipping.');
  res.json({ mode: await easypostMode(), from: await getFromAddress(), boxes: await getBoxes(), defaultParcel: DEFAULT_PARCEL });
});

router.put('/config', async (req, res) => {
  if (!hasPermission(req.session, 'settings')) throw new HttpError(403, 'Your account does not have access to Settings.');
  res.json({ mode: await easypostMode(), ...(await saveShippingSetup(req.body ?? {})) });
});

/** The order a label is for, checked against the caller's permission for that kind of order. */
async function orderFor(req: Request) {
  const o = await prisma.order.findUnique({
    where: { id: String(req.params.id) },
    include: {
      retailer: { select: { id: true, name: true, contactEmail: true, phone: true } },
      items: { select: { id: true, name: true, quantity: true, shopVariant: { select: { product: { select: { weightOz: true } } } }, listing: { select: { weightOz: true, pageCount: true, fulfillment: true } }, shipmentItems: { select: { id: true } } } },
      shipments: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!o || (o.source !== 'shop' && o.source !== 'retailer')) throw new HttpError(404, 'Order not found');
  const need = o.source === 'shop' ? 'shop' : 'pod';
  if (!hasPermission(req.session, need)) throw new HttpError(403, `Your account does not have access to ${need === 'shop' ? 'the Shop' : 'Distribution'}.`);
  return o;
}

type LabelOrder = Awaited<ReturnType<typeof orderFor>>;

/** The lines this label can carry: everything on a shop order; on a wholesale order, ours (not the publisher's) that have not gone yet. */
function linesToShip(o: LabelOrder) {
  if (o.source === 'shop') return o.items.filter((i) => i.shipmentItems.length === 0);
  return o.items.filter((i) => i.listing?.fulfillment !== 'PARTNER_SHIPS' && i.shipmentItems.length === 0);
}

/** Weight of the contents, in ounces, from product and listing weights (page count or a small default when none is set). */
function contentsOz(o: LabelOrder): number {
  const lines = linesToShip(o).length ? linesToShip(o) : o.items;
  return Math.round(lines.reduce((n, i) => {
    const each = i.shopVariant?.product.weightOz ?? i.listing?.weightOz ?? (i.listing?.pageCount ? 1.5 + i.listing.pageCount * 0.08 : o.source === 'shop' ? 8 : 3);
    return n + each * i.quantity;
  }, 0) * 10) / 10;
}

function shipTo(o: LabelOrder) {
  return toEasypostAddress((o.shippingAddress ?? {}) as Record<string, unknown>, { company: o.retailer?.name ?? null, email: o.retailer?.contactEmail ?? o.email, phone: o.retailer?.phone ?? null });
}

router.get('/orders/:id', async (req, res) => {
  const o = await orderFor(req);
  const oz = contentsOz(o);
  const suggested = await boxFor(oz);
  const quote = (o.shippingQuote ?? null) as { carrier?: string; service?: string; labelCents?: number } | null;
  res.json({
    order: { id: o.id, number: o.number, source: o.source, status: o.status, paymentStatus: o.paymentStatus, shippingCents: o.shippingCents },
    to: shipTo(o),
    contentsOz: oz,
    suggestedBoxId: suggested.box?.id ?? null,
    // What the shopper picked at checkout, so staff can buy the same service.
    customerChose: quote?.carrier ? { label: rateLabel({ carrier: quote.carrier, service: quote.service ?? '' }), cents: quote.labelCents ?? null } : null,
    nothingLeft: linesToShip(o).length === 0,
    labels: o.shipments.filter((s) => s.easypostShipmentId).map((s) => ({ id: s.id, carrier: s.carrier, service: s.service, trackingCode: s.trackingCode, labelUrl: s.labelUrl, trackerUrl: s.trackerUrl, costCents: s.costCents, status: s.status, createdAt: s.createdAt })),
  });
});

const parcelSchema = z.object({
  lengthIn: z.number().positive().max(108),
  widthIn: z.number().positive().max(108),
  heightIn: z.number().positive().max(108),
  // The packed box, contents and all.
  weightOz: z.number().positive().max(2400),
});

router.post('/orders/:id/rates', async (req, res) => {
  const o = await orderFor(req);
  const parcel = parcelSchema.parse(req.body);
  const quoted = await rateShipment(shipTo(o), parcel, o.number);
  res.json({ shipmentId: quoted.shipmentId, rates: quoted.rates.map((r) => ({ ...r, label: rateLabel(r) })), messages: quoted.messages });
});

router.post('/orders/:id/buy', async (req, res) => {
  const body = z.object({ shipmentId: z.string().min(1).max(80), rateId: z.string().min(1).max(80), parcel: parcelSchema, notify: z.boolean().optional() }).parse(req.body);
  const o = await orderFor(req);
  if (o.status === 'CANCELLED' || o.status === 'REFUNDED') throw new HttpError(409, `This order is ${o.status.toLowerCase()}.`);
  if (o.source === 'shop' && o.paymentStatus !== 'CAPTURED') throw new HttpError(409, 'This shop order is not paid yet.');

  const label = await buyLabel(body.shipmentId, body.rateId);
  const lines = linesToShip(o);
  const name = rateLabel(label);
  const shipment = await prisma.shipment.create({
    data: {
      orderId: o.id, carrier: label.carrier, service: label.service, trackingCode: label.trackingCode,
      weightOz: body.parcel.weightOz, lengthIn: body.parcel.lengthIn, widthIn: body.parcel.widthIn, heightIn: body.parcel.heightIn,
      status: 'PURCHASED', easypostShipmentId: body.shipmentId, labelUrl: label.labelUrl, trackerUrl: label.trackerUrl, costCents: label.cents,
      // The first label carries the lines; a second box for the same order is just another label.
      items: { create: lines.map((i) => ({ orderItemId: i.id, quantity: i.quantity })) },
    },
  });

  let mail: { sent: boolean; error?: string } | null = null;
  let billed = false;
  if (o.source === 'shop') {
    await prisma.order.update({
      where: { id: o.id },
      data: {
        status: o.status === 'PAID' ? 'SHIPPED' : o.status, trackingNumber: label.trackingCode, shippingMethod: name,
        events: { create: { kind: o.status === 'PAID' ? 'status' : 'tracking', fromStatus: o.status, toStatus: o.status === 'PAID' ? 'SHIPPED' : o.status, ...actor(req), message: `Label bought: ${name}, ${money(label.cents)} (${label.trackingCode})` } },
      },
    });
    if (body.notify !== false) mail = await sendShippingNotificationEmail(o.id).then((sent) => ({ sent })).catch((e: any) => ({ sent: false, error: e?.message }));
  } else {
    // Wholesale shipping is billed at cost: the label price goes onto the invoice while it is still unpaid.
    billed = o.paymentStatus !== 'CAPTURED';
    const shippingCents = billed ? o.shippingCents + label.cents : o.shippingCents;
    await prisma.order.update({
      where: { id: o.id },
      data: {
        trackingNumber: label.trackingCode,
        ...(billed ? { shippingCents, totalCents: o.subtotalCents - o.discountCents + o.taxCents + shippingCents, shippingMethod: name } : {}),
        events: { create: { kind: 'tracking', ...actor(req), message: `Label bought: ${name}, ${money(label.cents)} (${label.trackingCode})${billed ? `; shipping on the invoice is now ${money(shippingCents)}` : '; the order is already paid, so the invoice was not changed'}` } },
      },
    });
    const { notifyRetailerSystem } = await import('../../lib/pod/integration.js');
    notifyRetailerSystem(o.retailerId, 'shipment.created', o.id);
    const { posAfterShipment } = await import('../../lib/pod/pos-sync.js');
    posAfterShipment(shipment.id);
    const { markShippedWhenComplete } = await import('../../lib/pod/fulfillment.js');
    const complete = await markShippedWhenComplete(o.id, label.trackingCode, { notify: body.notify !== false });
    if (complete) mail = complete.mail;
    else if (body.notify !== false && lines.length > 0) mail = await sendShippingNotificationEmail(o.id).then((sent) => ({ sent })).catch((e: any) => ({ sent: false, error: e?.message }));
  }

  res.status(201).json({ shipment: { id: shipment.id, trackingCode: label.trackingCode, labelUrl: label.labelUrl, trackerUrl: label.trackerUrl, carrier: label.carrier, service: label.service, costCents: label.cents, label: name }, mail, billedToInvoice: billed });
});

router.post('/shipments/:id/void', async (req, res) => {
  const s = await prisma.shipment.findUnique({ where: { id: String(req.params.id) }, include: { order: true } });
  if (!s || !s.easypostShipmentId) throw new HttpError(404, 'Label not found');
  const need = s.order.source === 'shop' ? 'shop' : 'pod';
  if (!hasPermission(req.session, need)) throw new HttpError(403, 'No access to this order.');
  if (s.status === 'VOIDED') return res.json({ ok: true, refundStatus: 'already voided' });
  if (s.status === 'DELIVERED' || s.status === 'IN_TRANSIT') throw new HttpError(409, 'This label has already been used by the carrier and cannot be voided.');
  const refundStatus = await refundLabel(s.easypostShipmentId);
  const otherLabels = await prisma.shipment.count({ where: { orderId: s.orderId, id: { not: s.id }, status: { not: 'VOIDED' } } });
  // Take the cost back off an unpaid wholesale invoice; the lines it carried can be labeled again.
  const unbill = s.order.source === 'retailer' && s.order.paymentStatus !== 'CAPTURED' && (s.costCents ?? 0) > 0;
  const shippingCents = unbill ? Math.max(0, s.order.shippingCents - (s.costCents ?? 0)) : s.order.shippingCents;
  await prisma.$transaction([
    prisma.shipmentItem.deleteMany({ where: { shipmentId: s.id } }),
    prisma.shipment.update({ where: { id: s.id }, data: { status: 'VOIDED' } }),
    prisma.order.update({
      where: { id: s.orderId },
      data: {
        ...(unbill ? { shippingCents, totalCents: s.order.subtotalCents - s.order.discountCents + s.order.taxCents + shippingCents } : {}),
        // An order this label had marked shipped goes back to waiting to ship.
        ...(s.order.status === 'SHIPPED' && otherLabels === 0 ? { status: s.order.paymentStatus === 'CAPTURED' ? 'PAID' : 'PENDING', trackingNumber: null } : {}),
        events: { create: { kind: 'tracking', ...actor(req), message: `Label ${s.trackingCode ?? ''} voided (refund ${refundStatus})${unbill ? `; shipping on the invoice is back to ${money(shippingCents)}` : ''}` } },
      },
    }),
  ]);
  res.json({ ok: true, refundStatus });
});

export default router;
