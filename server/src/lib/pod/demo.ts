/**
 * The demo publisher and the demo shop (see lib/demo-context.ts).
 *
 * The sample data is not typed in by hand: it is made by running the real
 * workflow inside the sandbox. A past catalog is published, ordered from,
 * locked, paid, shipped, settled and closed; a current catalog is open for
 * ordering with an order in it; a coming catalog holds listings in every
 * stage of review. So every page of both portals has something true to show,
 * and the numbers on them agree with each other.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { prisma } from '../../db.js';
import { runAcrossWorlds, runInDemo } from '../demo-context.js';
import { deleteStored, UPLOADS_DIR } from '../storage.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { closeCycle, lockCycle, priceRetailerBasket, publishCycle, uniqueCatalogKey } from './catalog.js';
import { newOrderNumber } from '../checkout-order.js';
import { getPodSettings } from './settings.js';
import { storeListingFile } from './files.js';
import type { Actor } from './events.js';
import { checkDigit } from './barcodes.js';

const PUBLISHER_SLUG = 'demo-publisher';
const SHOP_SLUG = 'demo-comic-shop';
const ACTOR: Actor = { id: null, name: 'Demo' };
const DAY = 86_400_000;
const days = (n: number) => new Date(Date.now() + n * DAY);

export interface DemoIds { partnerId: string; retailerId: string }

let ready: Promise<DemoIds> | null = null;

/** The demo publisher and shop, made on first use. */
export function ensureDemo(): Promise<DemoIds> {
  ready ??= (async () => {
    const found = await find();
    if (found) return found;
    await wipe();
    try { return await runInDemo(build); } catch (e) { await wipe().catch(() => undefined); throw e; }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

/** Throw the sandbox away and build it again, as new. */
export async function resetDemo(): Promise<DemoIds> {
  const before = ready;
  ready = (async () => {
    await before?.catch(() => undefined);
    await wipe();
    return runInDemo(build);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

async function find(): Promise<DemoIds | null> {
  return runAcrossWorlds(async () => {
    const [p, r] = await Promise.all([
      prisma.partner.findFirst({ where: { demo: true, slug: PUBLISHER_SLUG }, select: { id: true } }),
      prisma.retailer.findFirst({ where: { demo: true, slug: SHOP_SLUG }, select: { id: true } }),
    ]);
    return p && r ? { partnerId: p.id, retailerId: r.id } : null;
  });
}

/** Remove every sandbox row and its files. Only ever touches rows flagged demo. */
async function wipe(): Promise<void> {
  await runAcrossWorlds(async () => {
    const order = { order: { demo: true } };
    const media = await prisma.mediaFile.findMany({ where: { demo: true }, select: { url: true, filename: true, folder: true } });
    await prisma.retailerReturn.deleteMany({ where: { demo: true } });
    await prisma.shipment.deleteMany({ where: { demo: true } });
    await prisma.payment.deleteMany({ where: order });
    await prisma.orderStatusEvent.deleteMany({ where: order });
    await prisma.listingFee.deleteMany({ where: { demo: true } });
    await prisma.productionOrder.deleteMany({ where: { demo: true } });
    await prisma.orderItem.deleteMany({ where: order });
    await prisma.order.deleteMany({ where: { demo: true } });
    await prisma.partnerLedgerEntry.deleteMany({ where: { demo: true } });
    await prisma.payoutStatement.deleteMany({ where: { demo: true } });
    await prisma.purchaseOrder.deleteMany({ where: { demo: true } });
    await prisma.barcode.deleteMany({ where: { demo: true } });
    await prisma.listing.deleteMany({ where: { demo: true } });
    await prisma.catalogCycle.deleteMany({ where: { demo: true } });
    await prisma.retailer.deleteMany({ where: { demo: true } });
    await prisma.publisherAsset.deleteMany({ where: { partner: { demo: true } } });
    await prisma.payoutAccount.deleteMany({ where: { partner: { demo: true } } });
    await prisma.mediaFile.deleteMany({ where: { demo: true } });
    await prisma.partner.deleteMany({ where: { demo: true } });
    await prisma.podEvent.deleteMany({ where: { demo: true } });
    for (const m of media) await deleteStored(m).catch(() => undefined);
  });
}

// ---------------------------------------------------------------------------
// Sample files: a cover picture and a small PDF, made here so the demo needs
// nothing shipped with the code.
// ---------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf: Buffer): number { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
type Rgb = [number, number, number];
/** A plain poster-style cover: a sky that fades, a sun, hills and a title band. */
function coverPng(sky: Rgb, sun: Rgb, hill: Rgb, seed: number): Buffer {
  const W = 400, H = 600;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const dark: Rgb = [sky[0] * 0.35, sky[1] * 0.35, sky[2] * 0.35];
  const cx = 110 + (seed % 5) * 45, cy = 190 + (seed % 3) * 30, rad = 70 + (seed % 4) * 12;
  for (let y = 0; y < H; y++) {
    const row = y * (W * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < W; x++) {
      let c = mix(dark, sky, y / H);
      if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) c = sun;
      const ridge = 400 + 45 * Math.sin((x + seed * 37) / 55) + 22 * Math.sin((x + seed * 11) / 19);
      if (y > ridge) c = mix(hill, [hill[0] * 0.5, hill[1] * 0.5, hill[2] * 0.5], (y - ridge) / (H - ridge));
      if (y > 36 && y < 96) c = [250, 244, 230];
      if (x < 8 || x >= W - 8 || y < 8 || y >= H - 8) c = [28, 22, 18];
      const i = row + 1 + x * 3;
      raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2];
    }
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', head), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
/** A one-page PDF that says what it stands in for. */
function samplePdf(line: string): Buffer {
  const text = line.replace(/[()\\]/g, '');
  const stream = `BT /F1 18 Tf 60 500 Td (${text}) Tj 0 -28 Td /F1 11 Tf (Sample file from the Comic Bistro demo. Not a real print file.) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 495 765] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const DIR = path.join(UPLOADS_DIR, 'pod');
async function onDisk(ext: string, bytes: Buffer, originalname: string, mimetype: string): Promise<Express.Multer.File> {
  await fs.mkdir(DIR, { recursive: true });
  const filename = `${Date.now()}-${randomBytes(8).toString('hex')}.${ext}`;
  const file = path.join(DIR, filename);
  await fs.writeFile(file, bytes);
  return { path: file, filename, originalname, mimetype, size: bytes.length, destination: DIR, fieldname: 'file', encoding: '7bit' } as Express.Multer.File;
}

// ---------------------------------------------------------------------------
// The build
// ---------------------------------------------------------------------------

interface Title {
  title: string; series: string; code: string; issue: string | null; cover?: string; format?: string; pages: number; msrp: number;
  ships?: boolean; writer: string; artist: string; genres: string[]; synopsis: string; art: [Rgb, Rgb, Rgb];
}

const A = { writer: 'Dana Whitlock', artist: 'Marco Ruiz' };
const B = { writer: 'June Abara', artist: 'Tess Lindqvist' };

async function addListing(partnerId: string, cycleId: string, t: Title, n: number, opts: { status: 'DRAFT' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'APPROVED'; files?: boolean; note?: string }) {
  const body = `0000${String(7100000 + n * 137).padStart(7, '0')}`;
  const upc = `${body}${checkDigit(body)}`;
  const l = await prisma.listing.create({ data: {
    partnerId, cycleId, catalogKey: await uniqueCatalogKey(`${t.code}-${upc.slice(-5)}`),
    title: t.title, seriesName: t.series, seriesCode: t.code, issueNumber: t.issue, coverDescription: t.cover ?? 'Main Cover', upc,
    format: t.format ?? 'comic', seriesType: t.issue ? 'limited' : 'one_shot', pageCount: t.pages, trimWidthIn: 6.625, trimHeightIn: 10.25, interiorColor: 'color', weightOz: t.pages > 60 ? 9 : 3,
    msrpCents: t.msrp, synopsis: t.synopsis, description: t.synopsis, writer: t.writer, artist: t.artist, coverArtist: t.artist, genres: t.genres, ageRating: 'Teen',
    fulfillment: t.ships ? 'PARTNER_SHIPS' : 'PRINTED_BY_US', status: opts.status, reviewNote: opts.note ?? null,
    submittedAt: opts.status === 'DRAFT' ? null : new Date(), approvedAt: opts.status === 'APPROVED' ? new Date() : null,
  } });
  if (opts.files !== false) {
    await storeListingFile({ listingId: l.id, kind: 'cover_image', file: await onDisk('png', coverPng(t.art[0], t.art[1], t.art[2], n), `${t.code.toLowerCase()}-cover.png`, 'image/png'), actor: ACTOR });
    if (!t.ships) {
      for (const kind of ['cover', 'interior'] as const) {
        const f = await onDisk('pdf', samplePdf(`${t.title}${t.issue ? ` #${t.issue}` : ''}: ${kind} PDF`), `${t.code.toLowerCase()}-${kind}.pdf`, 'application/pdf');
        const media = await prisma.mediaFile.create({ data: { filename: f.filename, originalName: f.originalname, mimeType: f.mimetype, size: f.size, url: `/uploads/pod/${f.filename}`, folder: '/pod', tags: ['pod', `listing:${l.id}`, `kind:${kind}`], partnerId } });
        await prisma.listingFile.create({ data: { listingId: l.id, kind, mediaFileId: media.id, version: 1, reviewStatus: opts.status === 'APPROVED' ? 'approved' : 'uploaded' } });
      }
    }
  }
  return l;
}

/** Place a shop order the way the portal does: priced from the published catalog at the shop's tier. */
async function placeOrder(retailer: Prisma.RetailerGetPayload<Record<string, never>>, cycleId: string, quantities: Record<string, number>, cycleName: string) {
  const s = await getPodSettings();
  const { pricing, items } = await priceRetailerBasket(cycleId, quantities, retailer, s);
  if (!pricing.lines.length || pricing.problems.length) throw new Error(`Demo order could not be priced: ${pricing.problems.join(' ') || 'no lines'}`);
  const byId = new Map(items.map((i) => [i.listingId, i]));
  const addr = (retailer.address ?? {}) as Record<string, string>;
  const shippingAddress = { firstName: 'Sam', lastName: 'Okafor', company: retailer.name, line1: addr.line1 ?? '', line2: '', city: addr.city ?? '', region: addr.region ?? '', postalCode: addr.postalCode ?? '', country: 'US', phone: retailer.phone ?? '' };
  const shippingCents = s.retailerShipping.mode === 'flat' ? s.retailerShipping.flatCents : 0;
  return prisma.order.create({ data: {
    number: newOrderNumber(), email: retailer.contactEmail, status: 'PENDING', paymentStatus: 'PENDING',
    subtotalCents: pricing.subtotalCents, shippingCents, totalCents: pricing.subtotalCents + shippingCents,
    shippingAddress, billingAddress: shippingAddress, shippingMethod: s.retailerShipping.mode === 'flat' ? 'Flat wholesale shipping' : 'Billed at cost when shipped',
    source: 'retailer', retailerId: retailer.id, cycleId,
    wholesale: { tierName: pricing.tier.tier.name, tierIndex: pricing.tier.index + 1, discountBps: pricing.tier.tier.discountBps, msrpSubtotalCents: pricing.msrpSubtotalCents, savingsCents: pricing.savingsCents, creditApplied: 0, couponCents: 0, poNumber: null, placedBy: null } as unknown as Prisma.InputJsonValue,
    items: { create: pricing.lines.map((l) => { const snap = byId.get(l.listingId)!; return { listingId: l.listingId, name: `${snap.title}${snap.issueNumber ? ` #${snap.issueNumber}` : ''}${snap.coverDescription && !/^main/i.test(snap.coverDescription) ? ` (${snap.coverDescription})` : ''}`, options: { catalogKey: snap.catalogKey, publisher: snap.partner.name }, quantity: l.quantity, unitPriceCents: l.unitCents, totalCents: l.totalCents, wholesale: { msrpCents: l.msrpCents, discountBps: l.discountBps, tierName: pricing.tier.tier.name, incentive: l.incentive ?? null } as unknown as Prisma.InputJsonValue }; }) },
    events: { create: { kind: 'status', toStatus: 'PENDING', message: `Wholesale order placed in ${cycleName} at ${pricing.tier.tier.name}`, actorName: retailer.name } },
  }, include: { items: { include: { listing: { select: { fulfillment: true } } } } } });
}

async function build(): Promise<DemoIds> {
  const publisher = await prisma.partner.create({ data: {
    slug: PUBLISHER_SLUG, name: 'Demo Press', platform: 'publisher', status: 'ACTIVE', contactName: 'Dana Whitlock', contactEmail: 'dana@demopress.example', website: 'https://demopress.example',
    phone: '555-0142', address: { line1: '200 Inkwell Ave', city: 'Portland', region: 'OR', postalCode: '97205', country: 'US' },
    bio: 'Demo Press is a made-up publisher for showing how Comic Bistro works. Its books, orders and statements are samples.', color: '#c8862b',
  } });
  const second = await prisma.partner.create({ data: {
    slug: 'demo-second-story', name: 'Second Story Comics', platform: 'publisher', status: 'ACTIVE', contactName: 'June Abara', contactEmail: 'june@secondstory.example',
    bio: 'A second made-up publisher, so the demo catalog has more than one voice in it.', color: '#3d6f8e',
  } });
  const shop = await prisma.retailer.create({ data: {
    slug: SHOP_SLUG, name: 'Demo Comic Shop', contactName: 'Sam Okafor', contactEmail: 'sam@democomicshop.example', phone: '555-0177', website: 'https://democomicshop.example',
    address: { line1: '14 Longbox Lane', city: 'Columbus', region: 'OH', postalCode: '43215', country: 'US' },
    status: 'ACTIVE', storefront: true, storeHours: 'Tue to Sun, 11 to 7', resaleCertNumber: 'OH-DEMO-0000', resaleCertState: 'OH', resaleCertStatus: 'approved', taxExempt: true,
    followedPartnerIds: [publisher.id], managerSource: 'manual',
    applicationMessage: 'A made-up shop for showing how ordering works.',
  } });

  // ---- A catalog that has run its whole course: ordered, printed, shipped, paid, settled.
  const fall = await prisma.catalogCycle.create({ data: { slug: 'demo-fall-catalog', name: 'Demo Fall Catalog', catalogDate: days(-110), focDate: days(-80), inStoreDate: days(-40), status: 'OPEN', publisherOpen: true } });
  const ember1 = await addListing(publisher.id, fall.id, { ...A, title: 'Ember Road', series: 'Ember Road', code: 'EMBER', issue: '1', pages: 32, msrp: 1099, genres: ['Science fiction', 'Adventure'], synopsis: 'A courier crosses a burned-out highway with a package nobody will name. First issue of a five-part story.', art: [[226, 120, 60], [255, 214, 120], [70, 40, 46]] }, 1, { status: 'APPROVED' });
  const tide = await addListing(publisher.id, fall.id, { ...A, title: 'The Tidewatch', series: 'The Tidewatch', code: 'TIDE', issue: null, pages: 48, msrp: 1299, ships: true, genres: ['Fantasy'], synopsis: 'A lighthouse keeper learns the sea has been keeping count. A one-shot the publisher ships from stock.', art: [[52, 120, 150], [240, 240, 220], [24, 54, 74]] }, 2, { status: 'APPROVED' });
  const moth1 = await addListing(second.id, fall.id, { ...B, title: 'Moth & Lantern', series: 'Moth & Lantern', code: 'MOTH', issue: '1', pages: 28, msrp: 999, genres: ['Mystery'], synopsis: 'Two night-shift detectives and the one case that only happens after dark.', art: [[88, 70, 130], [250, 220, 140], [36, 28, 60]] }, 3, { status: 'APPROVED' });
  await publishCycle(fall.id, ACTOR);
  const first = await placeOrder(shop, fall.id, { [ember1.id]: 12, [tide.id]: 6, [moth1.id]: 8 }, fall.name);
  await prisma.order.update({ where: { id: first.id }, data: { createdAt: days(-85) } });
  await lockCycle(fall.id, ACTOR);
  await prisma.productionOrder.updateMany({ where: { cycleId: fall.id }, data: { status: 'DONE' } });

  // Our box goes out, then the publisher's from the purchase order.
  const ours = first.items.filter((i) => i.listing?.fulfillment !== 'PARTNER_SHIPS');
  await prisma.shipment.create({ data: { orderId: first.id, carrier: 'UPS', service: 'Ground', trackingCode: '1ZDEMO000000000017', weightOz: 96, status: 'SHIPPED', createdAt: days(-46), items: { create: ours.map((i) => ({ orderItemId: i.id, quantity: i.quantity })) } } });
  await prisma.order.update({ where: { id: first.id }, data: { trackingNumber: '1ZDEMO000000000017', events: { create: { kind: 'tracking', message: `${ours.length} of ${first.items.length} lines shipped via UPS · 1ZDEMO000000000017`, actorName: ACTOR.name } } } });
  const { recordPublisherShipment } = await import('./fulfillment.js');
  for (const po of await prisma.purchaseOrder.findMany({ where: { cycleId: fall.id } })) {
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'FULFILLED', sentAt: days(-78), acknowledgedAt: days(-77), fulfilledAt: days(-45) } });
    await recordPublisherShipment(po.id, { carrier: 'USPS', trackingCode: '9400DEMO0000000000042' }, ACTOR);
  }
  const { markOrderPaid } = await import('../manual-order.js');
  await markOrderPaid(first.id, { provider: 'bank', reference: 'DEMO-0001' }, { userId: null, email: null, name: ACTOR.name });

  // A damage claim on that order, credited to the shop.
  const { requestReturn, decideReturn } = await import('./returns.js');
  const emberLine = first.items.find((i) => i.listingId === ember1.id)!;
  const claim = await requestReturn({ retailerId: shop.id, orderId: first.id, orderItemId: emberLine.id, quantity: 1, kind: 'damage', reason: 'One copy arrived with a crushed corner.' }, { id: null, name: shop.name });
  await decideReturn(claim.id, { status: 'APPROVED', note: 'Thanks for the photo. Credit on the way.' }, ACTOR);
  await decideReturn(claim.id, { status: 'CREDITED' }, ACTOR);

  // Both publishers are settled for that catalog.
  const { generateStatement, issueStatement, markStatementPaid } = await import('./payouts.js');
  for (const p of [publisher, second]) {
    const st = await generateStatement({ partnerId: p.id, cycleId: fall.id }, ACTOR);
    await issueStatement(st.id, ACTOR);
    await markStatementPaid(st.id, { method: 'bank', reference: 'DEMO-PAYOUT', paidAt: days(-20) }, ACTOR);
  }
  await closeCycle(fall.id, ACTOR);

  // ---- The catalog shops are ordering from now.
  const winter = await prisma.catalogCycle.create({ data: { slug: 'demo-winter-catalog', name: 'Demo Winter Catalog', catalogDate: days(-12), focDate: days(21), inStoreDate: days(60), status: 'OPEN', publisherOpen: true } });
  const ember2 = await addListing(publisher.id, winter.id, { ...A, title: 'Ember Road', series: 'Ember Road', code: 'EMBER', issue: '2', pages: 32, msrp: 1099, genres: ['Science fiction', 'Adventure'], synopsis: 'The package starts talking. The road gets longer.', art: [[214, 86, 70], [255, 200, 110], [58, 30, 40]] }, 4, { status: 'APPROVED' });
  await addListing(publisher.id, winter.id, { ...A, title: 'Ember Road', series: 'Ember Road', code: 'EMBER', issue: '2', cover: 'Cover B: Virgin', pages: 32, msrp: 1299, genres: ['Science fiction', 'Adventure'], synopsis: 'The package starts talking. The road gets longer. Virgin variant cover.', art: [[40, 40, 52], [230, 96, 70], [18, 18, 26]] }, 5, { status: 'APPROVED' });
  const glass = await addListing(publisher.id, winter.id, { ...A, title: 'Glasshouse', series: 'Glasshouse', code: 'GLASS', issue: null, format: 'graphic_novel', pages: 96, msrp: 1999, ships: true, genres: ['Drama'], synopsis: 'Three generations, one greenhouse, and the winter it nearly came down. A complete graphic novel.', art: [[96, 150, 110], [236, 240, 214], [34, 68, 50]] }, 6, { status: 'APPROVED' });
  const moth2 = await addListing(second.id, winter.id, { ...B, title: 'Moth & Lantern', series: 'Moth & Lantern', code: 'MOTH', issue: '2', pages: 28, msrp: 999, genres: ['Mystery'], synopsis: 'A witness who only tells the truth at 3 a.m.', art: [[70, 60, 120], [255, 230, 150], [30, 24, 56]] }, 7, { status: 'APPROVED' });
  await addListing(second.id, winter.id, { ...B, title: 'Paper Kingdoms', series: 'Paper Kingdoms', code: 'PAPER', issue: '1', pages: 36, msrp: 1199, genres: ['Fantasy', 'All ages'], synopsis: 'A mapmaker finds a country that only exists when it is drawn.', art: [[210, 170, 90], [250, 246, 230], [120, 76, 40]] }, 8, { status: 'APPROVED' });
  await publishCycle(winter.id, ACTOR);
  await placeOrder(shop, winter.id, { [ember2.id]: 10, [glass.id]: 4, [moth2.id]: 6 }, winter.name);

  // ---- The catalog publishers are listing into, with a title in each stage of review.
  const spring = await prisma.catalogCycle.create({ data: { slug: 'demo-spring-catalog', name: 'Demo Spring Catalog', catalogDate: days(75), focDate: days(110), inStoreDate: days(150), status: 'OPEN', publisherOpen: true } });
  await addListing(publisher.id, spring.id, { ...A, title: 'Ember Road', series: 'Ember Road', code: 'EMBER', issue: '3', pages: 32, msrp: 1099, genres: ['Science fiction', 'Adventure'], synopsis: 'Halfway there, and somebody is following.', art: [[200, 70, 80], [255, 190, 100], [50, 24, 36]] }, 9, { status: 'SUBMITTED' });
  await addListing(publisher.id, spring.id, { ...A, title: 'Night Orchard', series: 'Night Orchard', code: 'ORCHARD', issue: '1', pages: 32, msrp: 1099, genres: ['Horror'], synopsis: 'The trees fruit once a year, at night, and something comes to pick.', art: [[60, 90, 70], [240, 210, 120], [20, 36, 28]] }, 10, { status: 'CHANGES_REQUESTED', note: 'The interior PDF is missing bleed on pages 4 and 5. Upload a corrected interior and submit again.' });
  await addListing(publisher.id, spring.id, { ...A, title: 'Saltwater Almanac', series: 'Saltwater Almanac', code: 'SALT', issue: null, pages: 40, msrp: 1299, genres: ['Slice of life'], synopsis: 'A year in a harbor town, told one tide table at a time.', art: [[120, 160, 190], [250, 250, 240], [50, 80, 110]] }, 11, { status: 'DRAFT', files: false });

  // A few made-up barcodes, so the publisher's barcode page has a pool to draw from.
  const { loadBlock } = await import('./barcodes.js');
  await loadBlock({ codes: Array.from({ length: 12 }, (_, i) => `00000099${String(100 + i)}`), block: 'Demo block', notes: 'Made-up numbers for the demo' }, ACTOR).catch(() => undefined);

  return { partnerId: publisher.id, retailerId: shop.id };
}
