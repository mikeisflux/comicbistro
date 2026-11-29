/**
 * The listing fee: a one-time charge per series, raised when staff approve the
 * first listing of that series. The series' listings stay approved but out of
 * every catalog until the fee is paid (or staff waive it). It is an ordinary
 * Order with `source: "listing_fee"`, paid on the normal order page.
 *
 * Applying is free, and so is a shop's wholesale account: this is the only
 * fee a publisher pays to be listed, and it is not refundable once the series
 * has gone into a catalog.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { sendEmail } from '../sendgrid.js';
import { baseUrl, btn, esc, storeName, wrap } from '../email-html.js';
import { newOrderNumber } from '../checkout-order.js';
import { orderPayLink } from '../manual-order.js';
import { getPodSettings } from './settings.js';
import { recordPodEvent, type Actor } from './events.js';
import { partnerExemptVia } from '../exemptions.js';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

type SeriesOf = { title: string; seriesName: string | null; seriesCode: string | null };

/** What makes two listings the same series: the series code, else the series name, else the title. */
export function seriesKeyOf(l: SeriesOf): string {
  const raw = (l.seriesCode || l.seriesName || l.title || '').toLowerCase();
  return raw.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled';
}
export function seriesLabelOf(l: SeriesOf): string {
  return (l.seriesName || l.title || l.seriesCode || 'Untitled series').trim();
}

export interface FeeView { id: string; status: string; amountCents: number; seriesLabel: string; payUrl: string | null; orderNumber: string | null; paidAt: Date | null; note: string | null }

async function view(fee: { id: string; status: string; amountCents: number; seriesLabel: string; paidAt: Date | null; note: string | null; order: { id: string; number: string } | null }): Promise<FeeView> {
  return {
    id: fee.id, status: fee.status, amountCents: fee.amountCents, seriesLabel: fee.seriesLabel, paidAt: fee.paidAt, note: fee.note,
    orderNumber: fee.order?.number ?? null,
    payUrl: fee.status === 'DUE' && fee.order ? await orderPayLink(fee.order.id, fee.order.number) : null,
  };
}

const feeInclude = { order: { select: { id: true, number: true } } } as const;

/** The fee that covers this listing's series, if one has been raised. */
export async function feeForListing(l: SeriesOf & { partnerId: string }): Promise<FeeView | null> {
  const fee = await prisma.listingFee.findUnique({ where: { partnerId_seriesKey: { partnerId: l.partnerId, seriesKey: seriesKeyOf(l) } }, include: feeInclude });
  return fee ? view(fee) : null;
}

/** Every fee a publisher has, newest first. */
export async function feesForPartner(partnerId: string): Promise<FeeView[]> {
  const rows = await prisma.listingFee.findMany({ where: { partnerId }, include: feeInclude, orderBy: { createdAt: 'desc' } });
  return Promise.all(rows.map(view));
}

/** Of these listings, the ones still waiting on an unpaid series fee. */
export async function feeHeldListingIds(listings: (SeriesOf & { id: string; partnerId: string })[]): Promise<Set<string>> {
  if (!listings.length) return new Set();
  const due = await prisma.listingFee.findMany({ where: { status: 'DUE', partnerId: { in: [...new Set(listings.map((l) => l.partnerId))] } }, select: { partnerId: true, seriesKey: true } });
  const held = new Set(due.map((f) => `${f.partnerId}:${f.seriesKey}`));
  return new Set(listings.filter((l) => held.has(`${l.partnerId}:${seriesKeyOf(l)}`)).map((l) => l.id));
}

/**
 * Called when staff approve a listing. Makes sure its series has a fee on
 * record and says whether the listing must wait for it. A series that already
 * had an approved listing before the fee existed is carried over free.
 */
export async function ensureListingFee(listingId: string, actor: Actor): Promise<{ held: boolean; created: boolean; fee: FeeView | null }> {
  const l = await prisma.listing.findUnique({ where: { id: listingId }, include: { partner: { include: { members: { select: { email: true }, take: 1 } } } } });
  if (!l) throw new HttpError(404, 'Listing not found');
  const seriesKey = seriesKeyOf(l);
  const existing = await prisma.listingFee.findUnique({ where: { partnerId_seriesKey: { partnerId: l.partnerId, seriesKey } }, include: feeInclude });
  if (existing) return { held: existing.status === 'DUE', created: false, fee: await view(existing) };

  const { listingFeeCents } = await getPodSettings();
  if (listingFeeCents <= 0) return { held: false, created: false, fee: null };

  const label = seriesLabelOf(l);
  // An account exemption (Admin → the user → Admin exemptions) lets the series in with no fee.
  const exemptVia = await partnerExemptVia(l.partnerId, 'listingFee');
  if (exemptVia) {
    const fee = await prisma.listingFee.create({ data: { partnerId: l.partnerId, seriesKey, seriesLabel: label, amountCents: 0, status: 'WAIVED', note: `Exempt: ${exemptVia} is excused from listing fees` }, include: feeInclude });
    await recordPodEvent('listing', l.id, 'fee', `No listing fee for “${label}”: ${exemptVia} is exempt`, actor);
    return { held: false, created: false, fee: await view(fee) };
  }
  const siblings = await prisma.listing.findMany({ where: { partnerId: l.partnerId, id: { not: l.id }, approvedAt: { not: null } }, select: { title: true, seriesName: true, seriesCode: true } });
  if (siblings.some((s) => seriesKeyOf(s) === seriesKey)) {
    const fee = await prisma.listingFee.create({ data: { partnerId: l.partnerId, seriesKey, seriesLabel: label, amountCents: 0, status: 'WAIVED', note: 'Listed before the listing fee began' }, include: feeInclude });
    return { held: false, created: false, fee: await view(fee) };
  }

  const email = l.partner.contactEmail || l.partner.members[0]?.email;
  if (!email) throw new HttpError(400, 'This publisher has no contact email to bill the listing fee to. Add one on the publisher, then approve again.');
  const who = { firstName: l.partner.contactName || l.partner.name, lastName: '', company: l.partner.name };
  const fee = await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        number: newOrderNumber(), email, status: 'PENDING', paymentStatus: 'PENDING', source: 'listing_fee',
        subtotalCents: listingFeeCents, totalCents: listingFeeCents,
        shippingAddress: who as Prisma.InputJsonValue, billingAddress: who as Prisma.InputJsonValue,
        notes: 'One-time listing fee for this series. It covers every issue and cover of the series, and is not refundable once the series is in a catalog.',
        items: { create: [{ name: `Listing fee: ${label}`, quantity: 1, unitPriceCents: listingFeeCents, totalCents: listingFeeCents, options: { publisher: l.partner.name } }] },
        events: { create: { kind: 'status', toStatus: 'PENDING', actorId: actor.id, actorName: actor.name, message: `Listing fee raised when ${l.title} was approved` } },
      },
    });
    return tx.listingFee.create({ data: { partnerId: l.partnerId, seriesKey, seriesLabel: label, amountCents: listingFeeCents, status: 'DUE', orderId: order.id }, include: feeInclude });
  });
  await recordPodEvent('listing', l.id, 'fee', `Listing fee of ${money(listingFeeCents)} raised for the series “${label}”`, actor);
  return { held: true, created: true, fee: await view(fee) };
}

/** Put one approved listing live in its already-published catalog. */
async function takeLive(listingId: string, actor: Actor): Promise<boolean> {
  const l = await prisma.listing.findUnique({ where: { id: listingId }, include: { partner: { select: { id: true, name: true, slug: true } }, coverImage: true, cycle: { select: { id: true, status: true, version: true } } } });
  if (!l || l.status !== 'APPROVED' || !l.cycle || l.cycle.status !== 'PUBLISHED') return false;
  const { listingSnapshot, setListingStatus } = await import('./catalog.js');
  await setListingStatus(l.id, 'LIVE', actor);
  const version = Math.max(1, l.cycle.version);
  const snapshot = listingSnapshot(l) as unknown as Prisma.InputJsonValue;
  await prisma.catalogCycleItem.upsert({ where: { cycleId_listingId_version: { cycleId: l.cycle.id, listingId: l.id, version } }, create: { cycleId: l.cycle.id, listingId: l.id, version, snapshot }, update: { snapshot } });
  return true;
}

/** The fee is settled (paid or waived): its approved listings may go into catalogs now. */
async function release(fee: { partnerId: string; seriesKey: string }, actor: Actor): Promise<number> {
  const waiting = await prisma.listing.findMany({ where: { partnerId: fee.partnerId, status: 'APPROVED' }, select: { id: true, title: true, seriesName: true, seriesCode: true } });
  let live = 0;
  for (const l of waiting.filter((x) => seriesKeyOf(x) === fee.seriesKey)) if (await takeLive(l.id, actor)) live++;
  return live;
}

/** A listing-fee order was paid, by card or marked paid by staff. Safe to call twice. */
export async function onListingFeePaid(orderId: string): Promise<void> {
  const fee = await prisma.listingFee.findUnique({ where: { orderId } });
  if (!fee || fee.status !== 'DUE') return;
  await prisma.listingFee.update({ where: { id: fee.id }, data: { status: 'PAID', paidAt: new Date() } });
  // Nothing ships for a fee: the order is complete the moment it is paid.
  await prisma.order.update({ where: { id: orderId }, data: { status: 'DELIVERED' } });
  await release(fee, { id: null, name: 'Listing fee paid' });
}

/** Staff let a series in without the fee. */
export async function waiveListingFee(feeId: string, actor: Actor, note?: string | null): Promise<void> {
  const fee = await prisma.listingFee.findUnique({ where: { id: feeId }, include: { order: true } });
  if (!fee) throw new HttpError(404, 'Listing fee not found');
  if (fee.status !== 'DUE') throw new HttpError(409, fee.status === 'PAID' ? 'This fee is already paid.' : 'This fee is already waived.');
  if (fee.order?.paymentStatus === 'CAPTURED') throw new HttpError(409, 'This fee is already paid.');
  await prisma.listingFee.update({ where: { id: fee.id }, data: { status: 'WAIVED', note: note?.trim() || `Waived by ${actor.name}` } });
  if (fee.orderId) await prisma.order.update({ where: { id: fee.orderId }, data: { status: 'CANCELLED', events: { create: { kind: 'status', fromStatus: 'PENDING', toStatus: 'CANCELLED', actorId: actor.id, actorName: actor.name, message: `Listing fee waived${note ? `: ${note}` : ''}` } } } });
  await release(fee, actor);
}

/** Tell the publisher their series is accepted and how to pay the fee. */
export async function sendListingFeeEmail(feeId: string): Promise<{ sent: boolean; error?: string }> {
  const fee = await prisma.listingFee.findUnique({ where: { id: feeId }, include: { order: true, partner: true } });
  if (!fee?.order || fee.status !== 'DUE') return { sent: false, error: 'No fee to bill' };
  const name = await storeName();
  const payUrl = await orderPayLink(fee.order.id, fee.order.number);
  const html = wrap(`
    <h2 style="margin:0 0 .5rem">${esc(fee.seriesLabel)} is accepted</h2>
    <p>Congratulations. Our review team has accepted <strong>${esc(fee.seriesLabel)}</strong> for ${esc(name)}.</p>
    <p>One step is left before it goes into a catalog: the one-time listing fee of <strong>${money(fee.amountCents)}</strong>. It covers the whole series, every issue and every cover, and is paid once.</p>
    <p style="margin:1.5rem 0">${btn(payUrl, `Pay the ${money(fee.amountCents)} listing fee`)}</p>
    <p style="color:#666;font-size:.9rem">Pay securely with any major card. Your approved issues go into the catalog as soon as the fee is paid. The fee is not refundable once the series is listed. You can also pay from your publisher portal.</p>
  `, name);
  try {
    await sendEmail({ to: { email: fee.order.email }, subject: `${fee.seriesLabel} is accepted: listing fee due — ${name}`, html, tags: ['pod-listing-fee'], trackClicks: false });
    return { sent: true };
  } catch (e: any) { return { sent: false, error: e?.message ?? String(e) }; }
}

/** The receipt for a paid fee. */
export async function sendListingFeeReceipt(orderId: string): Promise<void> {
  const fee = await prisma.listingFee.findUnique({ where: { orderId }, include: { order: true } });
  if (!fee?.order) return;
  const name = await storeName();
  const base = await baseUrl();
  const html = wrap(`
    <h2 style="margin:0 0 .5rem">Listing fee received</h2>
    <p>Thank you. We received <strong>${money(fee.amountCents)}</strong> for the series <strong>${esc(fee.seriesLabel)}</strong> (order ${esc(fee.order.number)}).</p>
    <p>The series is now cleared for our catalogs: approved issues go in right away, and future issues of this series carry no further listing fee.</p>
    <p style="margin-top:1.5rem">${btn(`${base}/publisher`, 'Open your publisher portal')}</p>
  `, name);
  await sendEmail({ to: { email: fee.order.email }, subject: `Receipt: listing fee for ${fee.seriesLabel} — ${name}`, html, tags: ['pod-listing-fee'], trackClicks: false });
}
