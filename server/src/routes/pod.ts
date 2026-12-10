/**
 * /api/pod — the customer-facing side of Distribution:
 *   public:   the program page, the live catalog, the two application forms
 *   /partner: a publisher's listings, files, purchase orders and statements
 *   /retailer: a shop's catalog at wholesale, basket preview, orders, CSV
 */
import { borrowInterior, coversOf, editableSiblingIds, shareInterior, syncShared } from '../lib/pod/covers.js';
import { rekeySeries } from '../lib/pod/rekey.js';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { promises as fs } from 'node:fs';
import { crmApplicationChanged, crmInfoRequest, inviteView, invitingManager } from '../lib/crm.js';
import { robotNames } from '../lib/signup-guard.js';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import path from 'node:path';
import { withChunks } from '../lib/chunked-upload.js';
import { randomBytes } from 'node:crypto';
import { SAMPLE_MAX_BYTES, SAMPLES_PENDING, claimSample, ensureSampleDirs, inspectSample, pendingSample, sweepPendingSamples } from '../lib/application-samples.js';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { requireAuth } from '../middleware/auth.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ListingStatusKey } from '../lib/pod/catalog.js';
import { getPodSettings, publicPodSettings } from '../lib/pod/settings.js';
import { CYCLE_STATUS_LABELS, FORMATS, LISTING_STATUS_LABELS, PARTNER_EDITABLE, cancelRetailerOrder, currentPublisherCycle, currentRetailerCycle, cycleItems, cycleOrderingOpen, deriveCatalogKey, seriesCodeFor, otherCoversWhere, MAX_VARIANT_COVERS, moveListingCycle, priceRetailerBasket, reconcileRunPrinting, setListingStatus, uniqueCatalogKey } from '../lib/pod/catalog.js';
import { listingInclude, loadListing, presentListing, presentPublicListing } from '../lib/pod/present.js';
import { UPLOAD_TYPES, csvUpload, deleteListingFile, isFileKind, listingUpload, requireUploadType, restoreListingFileVersion, storeListingFile, storePublisherAsset, listingFile } from '../lib/pod/files.js';
import { assignBarcode, barcodeSvg, normalizeBarcode } from '../lib/pod/barcodes.js';
import { RETURN_REASONS, requestReturn, returnAllowance } from '../lib/pod/returns.js';
import { estimatePrintCost } from '../lib/pod/catalog.js';
import { numbering } from '../lib/pod/events.js';
import { FILE_KIND_LABELS } from '../lib/pod/present.js';
import { actorOf, podEvents, recordPodEvent, slugify, type Actor } from '../lib/pod/events.js';
import { catalogCsv, parseOrderForm } from '../lib/pod/csv.js';
import { pickTier, wholesaleUnit } from '../lib/pod/wholesale.js';
import { ledgerSummary } from '../lib/pod/payouts.js';
import { notifyStaff, notifyStaffListingSubmitted, notifyStaffPublisherApplied, notifyStaffRetailerApplied, sendPublisherApplicationReceivedEmail, sendRetailerOrderCancelledEmail, sendRetailerOrderEmail } from '../lib/pod/emails.js';
import { newOrderNumber } from '../lib/checkout-order.js';
import { inDemo, runAcrossWorlds, runInDemo } from '../lib/demo-context.js';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { orderPayLink, orderPayable } from '../lib/manual-order.js';
import { feeForListing, feesForPartner } from '../lib/pod/listing-fee.js';
import { catalogDocument, dispatchRetailerWebhook, mintIntegrationKey, notifyRetailerSystem, orderDocument, publicBase, retailerForKey, revokeIntegrationKey, shipmentDocuments } from '../lib/pod/integration.js';
import { connectPos, disconnectPos, posAfterOrder, posView, setPosOptions, syncOrderShipmentsToPos, testPos, getPosApps } from '../lib/pod/pos-sync.js';
import { POS_FORMATS, POS_FORMAT_LABELS, catalogPosCsv, invoiceCsv, isPosFormat, posFileName, type PosFormat } from '../lib/pod/pos-files.js';
import { evaluateCoupon } from '../lib/coupons.js';

const router = Router();
const str = (max = 500) => z.string().trim().max(max);
const opt = (max = 500) => str(max).nullable().optional();
const num = z.coerce.number();
const ROBOT_MSG = 'That does not look like a real business or contact name. Check the form, or write to us and we will set you up.';
const applyLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

router.get('/', async (_req, res) => {
  const s = await getPodSettings();
  const [cycle, nextCycle, live, publishers, retailers] = await Promise.all([
    currentRetailerCycle(),
    prisma.catalogCycle.findFirst({ where: { status: { in: ['OPEN', 'DRAFT'] }, publisherOpen: true }, orderBy: { catalogDate: 'asc' } }),
    prisma.listing.count({ where: { status: 'LIVE' } }),
    prisma.partner.count({ where: { listings: { some: { status: { in: ['LIVE', 'APPROVED', 'SCHEDULED'] } } } } }),
    prisma.retailer.count({ where: { status: 'ACTIVE' } }),
  ]);
  const featured = cycle ? (await cycleItems(cycle.id)).filter((i) => i.coverImageUrl).slice(0, 12) : [];
  res.json({
    settings: publicPodSettings(s),
    cycle: cycle ? { id: cycle.id, slug: cycle.slug, name: cycle.name, catalogDate: cycle.catalogDate, focDate: cycle.focDate, inStoreDate: cycle.inStoreDate, orderingOpen: cycleOrderingOpen(cycle) } : null,
    nextCycle: nextCycle ? { id: nextCycle.id, name: nextCycle.name, catalogDate: nextCycle.catalogDate, focDate: nextCycle.focDate, inStoreDate: nextCycle.inStoreDate } : null,
    stats: { live, publishers, retailers },
    featured: featured.map((f) => ({ listingId: f.listingId, catalogKey: f.catalogKey, title: f.title, issueNumber: f.issueNumber, publisher: f.partner.name, msrpCents: f.msrpCents, coverImageUrl: f.coverImageUrl })),
  });
});

router.get('/catalog', async (req, res) => {
  const cycleSlug = String(req.query.cycle ?? '');
  const cycles = await prisma.catalogCycle.findMany({ where: { status: { in: ['PUBLISHED', 'FOC_LOCKED', 'CLOSED'] }, publishedAt: { not: null } }, orderBy: { catalogDate: 'desc' }, take: 12 });
  const cycle = (cycleSlug ? cycles.find((c) => c.slug === cycleSlug) : null) ?? (await currentRetailerCycle()) ?? cycles[0] ?? null;
  if (!cycle) return res.json({ cycle: null, cycles: [], listings: [] });
  const items = await cycleItems(cycle.id);
  const rows = await prisma.listing.findMany({ where: { id: { in: items.map((i) => i.listingId) }, status: 'LIVE' }, include: listingInclude });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const listings = items.filter((i) => byId.has(i.listingId)).map((i) => presentPublicListing(byId.get(i.listingId)!));
  res.json({
    cycle: { id: cycle.id, slug: cycle.slug, name: cycle.name, status: cycle.status, statusLabel: CYCLE_STATUS_LABELS[cycle.status], catalogDate: cycle.catalogDate, focDate: cycle.focDate, inStoreDate: cycle.inStoreDate, orderingOpen: cycleOrderingOpen(cycle) },
    cycles: cycles.map((c) => ({ id: c.id, slug: c.slug, name: c.name, status: c.status, catalogDate: c.catalogDate, focDate: c.focDate, inStoreDate: c.inStoreDate })),
    tiers: (await getPodSettings()).tiers.map((t) => ({ name: t.name, minCents: t.minCents, discountBps: t.discountBps })),
    listings,
  });
});

router.get('/catalog/:key', async (req, res) => {
  const l = await prisma.listing.findFirst({ where: { catalogKey: req.params.key, status: 'LIVE' }, include: listingInclude });
  if (!l) throw new HttpError(404, 'Not in the catalog');
  const siblings = await prisma.listing.findMany({ where: { partnerId: l.partnerId, status: 'LIVE', id: { not: l.id } }, include: listingInclude, take: 8, orderBy: { title: 'asc' } });
  // The other covers of this issue, each ordered on its own.
  const covers = await prisma.listing.findMany({ where: { ...otherCoversWhere(l), status: 'LIVE' }, include: listingInclude, take: MAX_VARIANT_COVERS, orderBy: { createdAt: 'asc' } });
  res.json({ listing: presentPublicListing(l), cycle: l.cycle, covers: covers.map(presentPublicListing), more: siblings.filter((x) => !covers.some((c) => c.id === x.id)).map(presentPublicListing) });
});

router.get('/barcode/:code.svg', (req, res) => {
  const { code } = normalizeBarcode(String(req.params.code));
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(barcodeSvg(code));
});

router.get('/publishers/:slug', async (req, res) => {
  const p = await prisma.partner.findFirst({ where: { slug: String(req.params.slug), status: 'ACTIVE' }, select: { id: true, name: true, slug: true, website: true, bio: true, logo: { select: { url: true } } } });
  if (!p) throw new HttpError(404, 'Publisher not found');
  const rows = await prisma.listing.findMany({ where: { partnerId: p.id, status: 'LIVE' }, include: listingInclude, orderBy: [{ seriesName: 'asc' }, { issueNumber: 'asc' }] });
  res.json({ publisher: { ...p, logoUrl: p.logo?.url ?? null }, listings: rows.map(presentPublicListing) });
});

// The comic for the jury is uploaded on its own, before the form is sent: it can be large.
await ensureSampleDirs().catch(() => undefined);
const sampleUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, SAMPLES_PENDING),
    filename: (_req, _file, cb) => cb(null, `${randomBytes(16).toString('hex')}.pdf`),
  }),
  limits: { fileSize: SAMPLE_MAX_BYTES, files: 1 },
});
const sampleFile = withChunks(sampleUpload.single('file'), { dir: SAMPLES_PENDING, filename: () => `${randomBytes(16).toString('hex')}.pdf`, maxBytes: SAMPLE_MAX_BYTES });
const sampleLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 12, standardHeaders: true, legacyHeaders: false });

router.post('/apply/sample', sampleLimiter, (req, res, next) => {
  sampleFile(req, res, (err: unknown) => {
    if (err instanceof HttpError) return next(err);
    if (err) return next(new HttpError(400, (err as { code?: string }).code === 'LIMIT_FILE_SIZE' ? `That file is over ${Math.round(SAMPLE_MAX_BYTES / 1024 / 1024)} MB. Export a smaller PDF (screen quality is fine for judging) or give us a link instead.` : 'The upload did not finish. Please try again.'));
    next();
  });
}, async (req, res) => {
  const file = req.file;
  // The id is the stored file's own name, however the bytes arrived.
  const id = file ? path.basename(file.filename, '.pdf') : '';
  if (!file || !/^[a-f0-9]{32}$/.test(id)) throw new HttpError(400, 'Choose a PDF to upload.');
  void sweepPendingSamples();
  try {
    const info = await inspectSample(file.path);
    res.status(201).json({ id, name: file.originalname.slice(0, 200), size: file.size, pages: info.pages });
  } catch (e) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, e instanceof Error ? e.message : 'That file could not be read.');
  }
});

/** What an invitation link from the CRM prefills on the application form. */
router.get('/apply/invite/:token', async (req, res) => {
  const invite = await inviteView(String(req.params.token));
  if (!invite) return res.status(404).json({ error: 'That invitation link is no longer in use. You can still apply below.' });
  res.json({ invite });
});

router.post('/apply/publisher', applyLimiter, async (req, res) => {
  const body = z.object({ name: str(160), contactName: str(120), contactEmail: z.string().trim().email(), website: opt(200), titles: opt(2000), message: opt(4000), fulfillment: z.enum(['PRINTED_BY_US', 'PARTNER_SHIPS', 'BOTH']).optional(),
    // The jury needs these: how much is finished, and where to read it.
    finishedIssues: z.coerce.number({ message: 'Tell us how many issues are finished' }).int().min(0).max(999),
    // The work itself: a PDF uploaded on the form, a link, or both. At least one.
    sampleUrl: opt(500),
    sampleFileId: z.string().regex(/^[a-f0-9]{32}$/).nullable().optional(),
    sampleFileName: opt(200),
    sampleFilePages: z.coerce.number().int().min(1).max(5000).nullable().optional(),
    salesHistory: opt(2000),
    // The invitation link a manager sent from the CRM, if this applicant came through one.
    invite: opt(60),
  }).parse(req.body);
  if (robotNames(body.name, body.contactName)) throw new HttpError(400, ROBOT_MSG);
  const sample = body.sampleFileId ? await pendingSample(body.sampleFileId) : null;
  if (body.sampleFileId && !sample) throw new HttpError(400, 'We no longer have the PDF you uploaded. Please upload it again.');
  if (!sample && !(body.sampleUrl && body.sampleUrl.length >= 4)) throw new HttpError(400, 'Upload a PDF of one of your comics, or give us a link where we can read it.');
  const pending = await prisma.partnerApplication.findFirst({ where: { contactEmail: { equals: body.contactEmail, mode: 'insensitive' }, status: 'PENDING' } });
  if (pending) throw new HttpError(409, 'There is already an application waiting for that email. We will be in touch; reply to our email if you want to add anything.');
  const app = await prisma.partnerApplication.create({ data: {
    name: body.name, contactName: body.contactName, contactEmail: body.contactEmail, platform: 'publisher', website: body.website ?? null, scopes: ['pod'], finishedIssues: body.finishedIssues, sampleUrl: body.sampleUrl || null, salesHistory: body.salesHistory ?? null,
    ...(sample ? { sampleFileName: body.sampleFileName || 'comic.pdf', sampleFileSize: sample.size, sampleFilePages: body.sampleFilePages ?? null } : {}),
    message: [body.message, body.titles ? `Titles: ${body.titles}` : null, body.fulfillment ? `Fulfillment: ${body.fulfillment}` : null].filter(Boolean).join('\n\n') || null,
    ipAddress: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
  } });
  if (sample && body.sampleFileId) {
    // If the move fails the application still stands; it just has no PDF attached.
    await claimSample(body.sampleFileId, app.id).catch(async () => { await prisma.partnerApplication.update({ where: { id: app.id }, data: { sampleFileName: null, sampleFileSize: null, sampleFilePages: null } }); });
  }
  void crmApplicationChanged({ kind: 'publisher', email: app.contactEmail, applicationId: app.id, inviteToken: body.invite ?? null });
  void notifyStaffPublisherApplied(app.id);
  void sendPublisherApplicationReceivedEmail(app.id);
  res.status(201).json({ ok: true, id: app.id });
});

/** "Tell me more": a shop or publisher that is not ready to apply. Lands in the managers' CRM as a hot contact. */
router.post('/request-info', applyLimiter, async (req, res) => {
  const body = z.object({ as: z.enum(['retailer', 'publisher']), company: str(160).min(1), contactName: str(120).min(1), email: z.string().trim().email().max(200), phone: opt(40), website: opt(300), city: opt(100), region: opt(100), message: opt(2000), hp: z.string().max(200).optional() }).parse(req.body);
  // A filled-in hidden field is a robot. It gets the same answer and nothing is saved.
  if (!body.hp && !robotNames(body.company, body.contactName)) await crmInfoRequest({ kind: body.as === 'retailer' ? 'shop' : 'publisher', company: body.company, contactName: body.contactName, email: body.email, phone: body.phone, website: body.website, city: body.city, region: body.region, message: body.message });
  res.status(201).json({ ok: true });
});

const POS_SYSTEMS = ['manage_comics', 'comichub', 'comic_shop_assistant', 'lightspeed', 'rmh', 'other', 'shopify_pos'] as const;
router.post('/apply/retailer', applyLimiter, async (req, res) => {
  const body = z.object({
    name: str(160), contactName: str(120), contactEmail: z.string().trim().email(), phone: opt(40), website: opt(200),
    address: z.object({ line1: str(200), line2: opt(200), city: str(100), region: str(100), postalCode: str(20), country: str(2).default('US') }),
    resaleCertNumber: opt(80), resaleCertState: opt(40), message: opt(4000),
    // Wholesale accounts are for physical comic shops only.
    storefront: z.boolean().optional(), storeHours: opt(300), storefrontUrl: opt(500),
    // What runs the register: decides which files or live link the shop is offered, and what we connect next.
    posSystem: z.enum(POS_SYSTEMS).nullable().optional(), posSystemOther: opt(120),
    invite: opt(60),
  }).parse(req.body);
  if (robotNames(body.name, body.contactName, body.address.city, body.address.line1)) throw new HttpError(400, ROBOT_MSG);
  if (!body.storefront) throw new HttpError(400, 'Wholesale accounts are for brick-and-mortar stores. Confirm that you run a physical shop open to the public at this address.');
  const existing = await prisma.retailer.findFirst({ where: { contactEmail: { equals: body.contactEmail, mode: 'insensitive' }, status: { not: 'ARCHIVED' } } });
  if (existing) throw new HttpError(409, 'There is already an application or account for that email. Sign in, or write to us.');
  const invitedBy = await invitingManager(body.invite, 'shop');
  let slug = slugify(body.name);
  for (let i = 2; await prisma.retailer.findUnique({ where: { slug }, select: { id: true } }); i++) slug = `${slugify(body.name)}-${i}`;
  const r = await prisma.retailer.create({ data: { slug, name: body.name, posSystem: body.posSystem ?? null, posSystemOther: body.posSystemOther ?? null, contactName: body.contactName, contactEmail: body.contactEmail.toLowerCase(), phone: body.phone ?? null, website: body.website ?? null, address: body.address, resaleCertNumber: body.resaleCertNumber ?? null, resaleCertState: body.resaleCertState ?? null, resaleCertStatus: body.resaleCertNumber ? 'submitted' : 'not_submitted', applicationMessage: body.message ?? null, storefront: true, storeHours: body.storeHours ?? null, storefrontUrl: body.storefrontUrl ?? null, status: 'PENDING',
    // A shop that applies through a manager's invitation is that manager's shop (agreement 5.3), so rotation leaves it alone.
    ...(invitedBy ? { managerId: invitedBy, managerSource: 'crm' } : {}) } });
  // A signed-in applicant is attached straight away, so the portal can say "in review" until approval.
  if (req.session?.sub) {
    const u = await prisma.user.findUnique({ where: { id: req.session.sub }, select: { retailerId: true, role: true } });
    if (u && !u.retailerId && u.role === 'CUSTOMER') await prisma.user.update({ where: { id: req.session.sub }, data: { retailerId: r.id } });
  }
  await recordPodEvent('retailer', r.id, 'applied', `${body.contactName} <${body.contactEmail}>`, null);
  if (invitedBy) await recordPodEvent('retailer', r.id, 'manager', 'Applied through a manager\'s invitation; the shop is theirs', null);
  void crmApplicationChanged({ kind: 'shop', email: r.contactEmail, retailerId: r.id, inviteToken: body.invite ?? null });
  void notifyStaffRetailerApplied(r.id);
  res.status(201).json({ ok: true, id: r.id });
});

// ---------------------------------------------------------------------------
// Partner (publisher) portal
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Staff view: an admin, or staff holding the Distribution area, can open either
// portal as any publisher or shop by naming it in a header (the SPA stores the
// pick). Everything they do there is recorded under their own name.
// ---------------------------------------------------------------------------

export function isPodStaff(req: Request): boolean {
  const s = req.session;
  return !!s && (s.role === 'ADMIN' || (s.role === 'STAFF' && (s.permissions ?? []).includes('pod')));
}
const DEMO_VIEW = 'demo';
const viewAsId = (req: Request, kind: 'partner' | 'retailer') => (isPodStaff(req) ? (String(req.header(`x-view-as-${kind}`) ?? '').trim() || String(req.query.viewAs ?? '').trim() || null) : null);

router.get('/staff/view-as', requireAuth, async (req, res) => {
  if (!isPodStaff(req)) throw new HttpError(403, 'Staff only');
  const [publishers, retailers] = await Promise.all([
    prisma.partner.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, _count: { select: { listings: true } } } }),
    prisma.retailer.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, address: true, _count: { select: { orders: true } } } }),
  ]);
  res.json({
    publishers: publishers.map((p) => ({ id: p.id, name: p.name, status: p.status, listings: p._count.listings })),
    retailers: retailers.map((r) => { const a = (r.address ?? {}) as { city?: string; region?: string; state?: string }; return { id: r.id, name: r.name, status: r.status, place: [a.city, a.region ?? a.state].filter(Boolean).join(', '), orders: r._count.orders }; }),
  });
});

// The demo sandbox: staff name "demo" instead of a publisher or shop and the
// rest of the request runs inside it (lib/demo-context.ts, lib/pod/demo.ts).
router.post('/staff/demo/reset', requireAuth, async (req, res) => {
  if (!isPodStaff(req)) throw new HttpError(403, 'Staff only');
  const { resetDemo } = await import('../lib/pod/demo.js');
  res.json(await resetDemo());
});

async function requirePartner(req: Request, res: Response, next: NextFunction) {
  if (!req.session) return res.status(401).json({ error: 'Not authenticated' });
  const asId = viewAsId(req, 'partner');
  if (asId === DEMO_VIEW) {
    const { ensureDemo } = await import('../lib/pod/demo.js');
    const d = await ensureDemo();
    (req as Request & { partnerId: string; viewingAs: boolean }).partnerId = d.partnerId;
    (req as Request & { viewingAs: boolean }).viewingAs = true;
    return runInDemo(() => next());
  }
  if (asId) {
    const p = await prisma.partner.findUnique({ where: { id: asId }, select: { id: true, status: true } });
    if (!p || p.status === 'ARCHIVED') return res.status(404).json({ error: 'That publisher is not available to view.', staff: true });
    (req as Request & { partnerId: string; viewingAs: boolean }).partnerId = p.id;
    (req as Request & { viewingAs: boolean }).viewingAs = true;
    return next();
  }
  const u = await prisma.user.findUnique({ where: { id: req.session.sub }, select: { partnerId: true, partner: { select: { status: true } } } });
  if (!u?.partnerId) {
    if (isPodStaff(req)) return res.status(403).json({ error: 'Pick a publisher to view the portal as.', staff: true });
    return res.status(403).json({ error: 'This account is not attached to a publisher. Apply on the Distribution page or ask us to add you.' });
  }
  if (u.partner?.status !== 'ACTIVE') return res.status(403).json({ error: 'This publisher account is on hold. Write to us to sort it out.' });
  (req as Request & { partnerId: string }).partnerId = u.partnerId;
  next();
}
const partnerId = (req: Request) => (req as Request & { partnerId: string }).partnerId;

const partner = Router();
partner.use(requireAuth, requirePartner);

partner.get('/me', async (req, res) => {
  const pid = partnerId(req);
  const [p, counts, cycle, settings, summary, poOpen, statements] = await Promise.all([
    prisma.partner.findUnique({ where: { id: pid }, select: { id: true, name: true, slug: true, contactEmail: true, website: true, commissionBps: true } }),
    prisma.listing.groupBy({ by: ['status'], where: { partnerId: pid }, _count: { _all: true } }),
    currentPublisherCycle(),
    getPodSettings(),
    ledgerSummary(pid),
    prisma.purchaseOrder.count({ where: { partnerId: pid, status: { in: ['SENT', 'ACKNOWLEDGED'] } } }),
    prisma.payoutStatement.findMany({ where: { partnerId: pid, status: { in: ['ISSUED', 'PAID'] } }, orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, number: true, status: true, netCents: true, issuedAt: true, paidAt: true } }),
  ]);
  const units = await prisma.orderItem.aggregate({ where: { listing: { partnerId: pid }, order: { status: { notIn: ['CANCELLED', 'REFUNDED'] } } }, _sum: { quantity: true, totalCents: true } });
  const since = new Date(Date.now() - 8 * 7 * 86_400_000);
  const recent = await prisma.orderItem.findMany({ where: { listing: { partnerId: pid }, order: { status: { notIn: ['CANCELLED', 'REFUNDED'] }, createdAt: { gte: since } } }, select: { quantity: true, totalCents: true, listingId: true, order: { select: { createdAt: true } }, listing: { select: { title: true, issueNumber: true } } } });
  const weeks = Array.from({ length: 8 }, (_, i) => ({ start: new Date(since.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10), units: 0, cents: 0 }));
  const perTitle = new Map<string, { title: string; units: number }>();
  for (const it of recent) { const w = Math.min(7, Math.floor((it.order.createdAt.getTime() - since.getTime()) / (7 * 86_400_000))); weeks[w]!.units += it.quantity; weeks[w]!.cents += it.totalCents; const t = perTitle.get(it.listingId!) ?? { title: `${it.listing?.title ?? ''}${it.listing?.issueNumber ? ` #${it.listing.issueNumber}` : ''}`, units: 0 }; t.units += it.quantity; perTitle.set(it.listingId!, t); }
  const bestSeller = [...perTitle.values()].sort((a, b) => b.units - a.units)[0] ?? null;
  const attentionListings = await prisma.listing.findMany({ where: { partnerId: pid, status: { in: ['DRAFT', 'CHANGES_REQUESTED', 'APPROVED', 'SCHEDULED', 'LIVE'] } }, include: { files: { orderBy: { version: 'desc' } }, cycle: { select: { name: true, catalogDate: true, status: true } } } });
  const attention: { kind: string; listingId: string; title: string; text: string }[] = [];
  for (const l of attentionListings) {
    const name = `${l.title}${l.issueNumber ? ` #${l.issueNumber}` : ''}`;
    const newest = new Map<string, (typeof l.files)[number]>(); for (const f of l.files) if (!newest.has(f.kind)) newest.set(f.kind, f);
    if (l.status === 'CHANGES_REQUESTED') attention.push({ kind: 'changes', listingId: l.id, title: name, text: l.reviewNote ? `Changes requested: ${l.reviewNote.slice(0, 120)}` : 'Changes requested' });
    if (l.status === 'DRAFT') attention.push({ kind: 'draft', listingId: l.id, title: name, text: l.cycle ? `Draft — submit by ${l.cycle.catalogDate.toISOString().slice(0, 10)} for ${l.cycle.name}` : 'Draft with no catalog picked' });
    for (const [k, f] of newest) if (f.reviewStatus === 'rejected' && (k === 'cover' || k === 'interior')) attention.push({ kind: 'file', listingId: l.id, title: name, text: `${k === 'cover' ? 'Cover' : 'Interior'} PDF needs a new file${f.note ? `: ${f.note.slice(0, 100)}` : ''}` });
    if (l.fulfillment === 'PRINTED_BY_US' && (l.status === 'APPROVED' || l.status === 'SCHEDULED' || l.status === 'LIVE') && (!newest.has('cover') || !newest.has('interior'))) attention.push({ kind: 'file', listingId: l.id, title: name, text: 'Print files missing' });
  }
  const posToAck = await prisma.purchaseOrder.findMany({ where: { partnerId: pid, status: 'SENT' }, select: { id: true, number: true, unitsTotal: true } });
  for (const po of posToAck) attention.push({ kind: 'po', listingId: po.id, title: po.number, text: `Purchase order for ${po.unitsTotal} copies waiting for your acknowledgement` });
  const schedule = await prisma.catalogCycle.findMany({ where: { status: { in: ['DRAFT', 'OPEN', 'PUBLISHED', 'FOC_LOCKED'] } }, orderBy: { catalogDate: 'asc' }, take: 6, select: { id: true, name: true, status: true, catalogDate: true, focDate: true, inStoreDate: true, publisherOpen: true, _count: { select: { listings: { where: { partnerId: pid } } } } } });
  res.json({
    viewingAs: Boolean((req as Request & { viewingAs?: boolean }).viewingAs),
    attention, salesWeeks: weeks, bestSeller, schedule: schedule.map((c) => ({ ...c, mine: c._count.listings })),
    partner: { ...p, commissionBpsPrintedByUs: p?.commissionBps ?? settings.commissionBpsPrintedByUs, commissionBpsPartnerShips: p?.commissionBps ?? settings.commissionBpsPartnerShips },
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    openCycle: cycle ? { id: cycle.id, name: cycle.name, catalogDate: cycle.catalogDate, focDate: cycle.focDate, inStoreDate: cycle.inStoreDate } : null,
    settings: publicPodSettings(settings),
    sales: { units: units._sum.quantity ?? 0, wholesaleCents: units._sum.totalCents ?? 0, owedCents: summary.unassignedCents, paidCents: -summary.payoutsCents },
    purchaseOrdersOpen: poOpen, statements,
    // Listing fees: what is due (with its pay link) and what has been settled.
    listingFees: await feesForPartner(pid),
  });
});

partner.get('/cycles', async (req, res) => {
  // ?include=<cycleId> adds the cycle a listing already sits in, even when it
  // is no longer open, so the editor can show it instead of a blank.
  const include = typeof req.query.include === 'string' && req.query.include ? String(req.query.include) : null;
  const cycles = await prisma.catalogCycle.findMany({ where: { OR: [{ status: { in: ['DRAFT', 'OPEN'] }, publisherOpen: true }, ...(include ? [{ id: include }] : [])] }, orderBy: { catalogDate: 'asc' }, select: { id: true, name: true, status: true, catalogDate: true, focDate: true, inStoreDate: true } });
  res.json({ cycles });
});

partner.get('/listings', async (req, res) => {
  const rows = await prisma.listing.findMany({ where: { partnerId: partnerId(req) }, include: listingInclude, orderBy: { updatedAt: 'desc' } });
  const sold = await prisma.orderItem.groupBy({ by: ['listingId'], where: { listing: { partnerId: partnerId(req) }, order: { status: { notIn: ['CANCELLED', 'REFUNDED'] } } }, _sum: { quantity: true } });
  const soldBy = Object.fromEntries(sold.map((s) => [s.listingId!, s._sum.quantity ?? 0]));
  res.json({ listings: rows.map((l) => ({ ...presentListing(l, 'partner'), unitsSold: soldBy[l.id] ?? 0 })), statuses: Object.entries(LISTING_STATUS_LABELS).map(([key, label]) => ({ key, label })) });
});

const dollars = (cents: number) => '$' + (cents / 100).toFixed(2);

const partnerListingBody = z.object({
  cycleId: str(40).nullable().optional(),
  title: str(200), seriesName: opt(200), seriesCode: opt(12), issueNumber: opt(20), coverDescription: opt(200), variantNumber: opt(20), upc: opt(20),
  format: z.enum(FORMATS).optional(), seriesType: opt(40), frequency: opt(40), language: opt(40), ageRating: opt(40),
  pageCount: num.int().min(1).max(2000).nullable().optional(), trimWidthIn: num.min(1).max(30).nullable().optional(), trimHeightIn: num.min(1).max(30).nullable().optional(),
  interiorColor: z.enum(['color', 'bw']).nullable().optional(), weightOz: num.min(0).nullable().optional(), msrpCents: num.int().min(0).max(1_000_000).optional(),
  description: opt(5000), synopsis: opt(5000), writer: opt(200), artist: opt(200), coverArtist: opt(200), genres: z.array(str(40)).max(10).optional(),
  incentiveRatio: opt(20), incentiveQualifierKey: opt(40), reorderable: z.boolean().optional(), fulfillment: z.enum(['PRINTED_BY_US', 'PARTNER_SHIPS']).optional(),
});

async function ownListing(req: Request) {
  const l = await loadListing(String(req.params.id));
  if (!l || l.partnerId !== partnerId(req)) throw new HttpError(404, 'Listing not found');
  return l;
}

partner.post('/listings', async (req, res) => {
  const body = partnerListingBody.parse(req.body);
  if (body.cycleId) {
    const c = await prisma.catalogCycle.findUnique({ where: { id: body.cycleId } });
    if (!c || !c.publisherOpen || !['DRAFT', 'OPEN'].includes(c.status)) throw new HttpError(400, 'That catalog is not open to new listings');
  }
  // The series code and the catalog id are ours to set; whatever the form sent is ignored.
  body.seriesCode = await seriesCodeFor(partnerId(req), body.title, body.seriesName);
  const catalogKey = await uniqueCatalogKey(deriveCatalogKey(body));
  const l = await prisma.listing.create({ data: { ...(body as Prisma.ListingUncheckedCreateInput), partnerId: partnerId(req), catalogKey, title: body.title, createdById: req.session!.sub } });
  await recordPodEvent('listing', l.id, 'created', 'Created by the publisher', actorOf(req));
  res.status(201).json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.get('/listings/:id', async (req, res) => {
  const l = await ownListing(req);
  const sold = await prisma.orderItem.aggregate({ where: { listingId: l.id, order: { status: { notIn: ['CANCELLED', 'REFUNDED'] } } }, _sum: { quantity: true, totalCents: true } });
  const variants = await coversOf(l);
  res.json({ variants, maxVariants: MAX_VARIANT_COVERS, listing: presentListing(l, 'partner'), fee: await feeForListing(l), events: await podEvents('listing', l.id), sales: { units: sold._sum.quantity ?? 0, wholesaleCents: sold._sum.totalCents ?? 0 }, editable: PARTNER_EDITABLE.has(l.status as never) });
});

partner.patch('/listings/:id', async (req, res) => {
  const l = await ownListing(req);
  if (!PARTNER_EDITABLE.has(l.status as never)) throw new HttpError(400, `A ${LISTING_STATUS_LABELS[l.status as ListingStatusKey].toLowerCase()} listing cannot be edited. Ask us if something needs to change.`);
  const body = partnerListingBody.partial().parse(req.body);
  if (body.upc !== undefined && (l as { barcode?: { code: string } | null }).barcode && body.upc !== (l as { barcode?: { code: string } | null }).barcode!.code) throw new HttpError(400, 'This listing carries one of our barcodes; release it before changing the UPC.');
  // The cycle is checked only when it changes: a listing sent back for
  // changes after its catalog published keeps its cycle and can still be saved.
  if (body.cycleId && body.cycleId !== l.cycleId) {
    const c = await prisma.catalogCycle.findUnique({ where: { id: body.cycleId } });
    if (!c || !c.publisherOpen || !['DRAFT', 'OPEN'].includes(c.status)) throw new HttpError(400, 'That catalog is not open to new listings');
  }
  // The publisher never sets the series code: a listing keeps the one it has, or is given one now.
  body.seriesCode = l.seriesCode ?? await seriesCodeFor(l.partnerId, body.title ?? l.title, body.seriesName ?? l.seriesName, l.id);
  const { cycleId: toCycleId, ...rest } = body;
  // the other covers of this issue carry the same story details and go in the same catalog
  const siblings = await editableSiblingIds(l);
  if (toCycleId !== undefined && toCycleId !== l.cycleId) { await moveListingCycle(l.id, toCycleId); for (const sid of siblings) await moveListingCycle(sid, toCycleId).catch(() => undefined); }
  await prisma.listing.update({ where: { id: l.id }, data: rest as Prisma.ListingUncheckedUpdateInput });
  await syncShared(siblings, rest);
  // The catalog id follows the title and the UPC while the listing is still
  // the publisher's to shape: a new title means a new series code, and every
  // cover of the series is brought onto it.
  const renamed = (body.title !== undefined && body.title !== l.title) || (body.seriesName !== undefined && body.seriesName !== l.seriesName);
  if (renamed || (body.upc !== undefined && body.upc !== l.upc)) await rekeySeries(l.id, actorOf(req));
  await recordPodEvent('listing', l.id, 'edited', `Publisher edited ${Object.keys(body).join(', ')}`, actorOf(req));
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.post('/listings/:id/duplicate', async (req, res) => {
  const l = await ownListing(req);
  const body = z.object({ coverDescription: opt(200), upc: opt(20), msrpCents: num.int().min(0).max(1_000_000).optional(), coverArtist: opt(200), incentiveRatio: opt(20) }).parse(req.body ?? {});
  if ((await prisma.listing.count({ where: otherCoversWhere(l) })) >= MAX_VARIANT_COVERS) throw new HttpError(409, `An issue can have up to ${MAX_VARIANT_COVERS} variant covers, and this one already does.`);
  const upc = body.upc?.trim() || null;
  if (upc && (await prisma.listing.findFirst({ where: { upc, status: { not: 'ARCHIVED' } }, select: { id: true } }))) throw new HttpError(409, 'Another cover already uses that UPC. Every cover needs its own.');
  const { id, catalogKey, status, coverImageId, submittedAt, approvedAt, publishedAt, rejectedAt, archivedAt, reviewNote, createdAt, updatedAt, partner, cycle, coverImage, files, barcode, ...rest } = l as typeof l & { barcode?: unknown };
  void id; void status; void coverImageId; void submittedAt; void approvedAt; void publishedAt; void rejectedAt; void archivedAt; void reviewNote; void createdAt; void updatedAt; void partner; void cycle; void coverImage; void files; void barcode;
  const coverDescription = body.coverDescription || `Variant of ${l.coverDescription ?? 'Main Cover'}`;
  const srcCycle = l.cycleId ? await prisma.catalogCycle.findUnique({ where: { id: l.cycleId }, select: { status: true, publisherOpen: true } }) : null;
  const cycleStillOpen = srcCycle ? srcCycle.publisherOpen && ['DRAFT', 'OPEN'].includes(srcCycle.status) : false;
  const copy = await prisma.listing.create({ data: { ...(rest as Prisma.ListingUncheckedCreateInput), cycleId: cycleStillOpen ? l.cycleId : null, upc, coverDescription, variantNumber: null, msrpCents: body.msrpCents ?? l.msrpCents, coverArtist: body.coverArtist ?? l.coverArtist, incentiveRatio: body.incentiveRatio ?? null, incentiveQualifierKey: body.incentiveRatio ? catalogKey : null, catalogKey: await uniqueCatalogKey(deriveCatalogKey({ seriesCode: l.seriesCode, upc, title: l.title })), status: 'DRAFT', inventoryUnits: 0, inventoryDamaged: 0, createdById: req.session!.sub } });
  await shareInterior(l.id, [copy.id]);
  await recordPodEvent('listing', copy.id, 'created', `Added as another cover of ${catalogKey}`, actorOf(req));
  res.status(201).json({ listing: presentListing((await loadListing(copy.id))!, 'partner') });
});

/** Removes a cover the publisher has not sent yet. Its files go with it. */
partner.delete('/listings/:id', async (req, res) => {
  const l = await ownListing(req);
  if (!PARTNER_EDITABLE.has(l.status as never)) throw new HttpError(400, 'Only a draft can be removed. Ask us to take down a listing that has been reviewed.');
  if (await prisma.orderItem.count({ where: { listingId: l.id } })) throw new HttpError(409, 'Shops have ordered this cover, so it cannot be removed.');
  if ((l as { barcode?: unknown }).barcode) throw new HttpError(400, 'This cover carries one of our barcodes; release it first.');
  for (const f of l.files) await deleteListingFile(f.id, actorOf(req)).catch(() => undefined);
  try { await prisma.listing.delete({ where: { id: l.id } }); } catch { throw new HttpError(409, 'This cover has history attached, so it cannot be removed. Ask us to take it down.'); }
  res.json({ ok: true });
});

partner.post('/listings/:id/submit', async (req, res) => {
  let l = await ownListing(req);
  if (await borrowInterior(l)) l = await ownListing(req);
  if (!PARTNER_EDITABLE.has(l.status as never)) throw new HttpError(400, 'This listing is already in review');
  const problems: string[] = [];
  if (!l.title) problems.push('a title');
  if (!l.msrpCents) problems.push('a cover price');
  const { minMsrpCents } = await getPodSettings();
  if (l.msrpCents && l.msrpCents < minMsrpCents) throw new HttpError(400, `The cover price must be at least ${dollars(minMsrpCents)}. That is the minimum for every book in our catalog.`);
  if (!l.pageCount) problems.push('the page count');
  if (!l.trimWidthIn || !l.trimHeightIn) problems.push('the trim size');
  if (!l.cycleId) problems.push('a catalog to go in');
  else {
    const c = await prisma.catalogCycle.findUnique({ where: { id: l.cycleId }, select: { name: true, status: true, publisherOpen: true } });
    if (!c || !['DRAFT', 'OPEN', 'PUBLISHED'].includes(c.status) || (c.status !== 'PUBLISHED' && !c.publisherOpen)) throw new HttpError(400, `${c?.name ?? 'That catalog'} is no longer taking listings. Move this listing to an open catalog, then submit it.`);
  }
  if (!l.files.some((f) => f.kind === 'cover_image')) problems.push('a cover image');
  if (l.fulfillment === 'PRINTED_BY_US') {
    if (!l.files.some((f) => f.kind === 'cover')) problems.push('the cover PDF');
    if (!l.files.some((f) => f.kind === 'interior')) problems.push('the interior PDF');
  }
  if (problems.length) throw new HttpError(400, `Before it can be reviewed the listing needs ${problems.join(', ')}.`);
  // The newest print files must have passed their checks, and the page count must be one we can bind.
  const s = await getPodSettings();
  if (l.fulfillment === 'PRINTED_BY_US') {
    for (const kind of ['cover', 'interior'] as const) {
      const newest = l.files.filter((f) => f.kind === kind).sort((a, b) => b.version - a.version)[0];
      if (newest?.reviewStatus === 'rejected') throw new HttpError(400, `The newest ${kind} PDF did not pass its checks. Upload a corrected ${kind} PDF before submitting.`);
    }
    if (l.pageCount && (l.pageCount % s.pageCountStep !== 0 || l.pageCount < s.minPageCount || l.pageCount > s.maxPageCount)) throw new HttpError(400, `The page count must be a multiple of ${s.pageCountStep} between ${s.minPageCount} and ${s.maxPageCount}.`);
  }
  await setListingStatus(l.id, 'SUBMITTED', actorOf(req));
  void notifyStaffListingSubmitted(l.id);
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.post('/listings/:id/withdraw', async (req, res) => {
  const l = await ownListing(req);
  if (l.status !== 'SUBMITTED') throw new HttpError(400, 'Only a listing waiting for review can be withdrawn');
  await setListingStatus(l.id, 'DRAFT', actorOf(req));
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.post('/listings/:id/files', listingFile, async (req, res) => {
  const discard = () => (req.file ? fs.unlink(req.file.path).catch(() => undefined) : Promise.resolve());
  const l = await ownListing(req).catch(async (e) => { await discard(); throw e; });
  const kind = req.body?.kind;
  if (!isFileKind(kind)) { await discard(); throw new HttpError(400, 'Which file is this?'); }
  if (!req.file) throw new HttpError(400, 'No file received');
  if (!PARTNER_EDITABLE.has(l.status as never) && kind !== 'extra' && kind !== 'marketing' && !(l.status === 'APPROVED' || l.status === 'SCHEDULED' || l.status === 'LIVE')) { await discard(); throw new HttpError(400, 'This listing is in review; files can be replaced once it is approved or sent back'); }
  const { row, preflight } = await storeListingFile({ listingId: l.id, kind, file: req.file, actor: actorOf(req), uploaderId: req.session!.sub });
  if (kind === 'interior') await shareInterior(l.id, await editableSiblingIds(l));
  if ((l.status === 'APPROVED' || l.status === 'SCHEDULED' || l.status === 'LIVE') && (kind === 'cover' || kind === 'interior')) {
    await prisma.productionOrder.updateMany({ where: { listingId: l.id, status: { in: ['FILES_NEEDED', 'APPROVED'] } }, data: { status: 'PREFLIGHT' } });
  }
  res.status(201).json({ file: { id: row.id, version: row.version }, preflight, listing: presentListing((await loadListing(l.id))!, 'partner') });
});

/** The publisher's payout details: masked once saved, typed again to change. */
partner.get('/payout-account', async (req, res) => {
  const { payoutSummary } = await import('../lib/payout-accounts.js');
  res.json({ account: await payoutSummary({ partnerId: partnerId(req) }) });
});
partner.put('/payout-account', async (req, res) => {
  const { savePayoutAccount, PayoutInputError } = await import('../lib/payout-accounts.js');
  try { res.json({ account: await savePayoutAccount({ partnerId: partnerId(req) }, req.body ?? {}, { email: req.session?.email ?? null, ip: req.ip ?? null }) }); }
  catch (e) { if (e instanceof PayoutInputError) return res.status(400).json({ error: e.message }); throw e; }
});

partner.get('/profile', async (req, res) => {
  const p = await prisma.partner.findUnique({ where: { id: partnerId(req) }, select: { id: true, name: true, slug: true, contactName: true, contactEmail: true, website: true, phone: true, address: true, bio: true, printerInfo: true, payoutMethod: true, payoutDetails: true, logo: { select: { id: true, url: true } } } });
  const assets = await prisma.publisherAsset.findMany({ where: { partnerId: partnerId(req) }, orderBy: { createdAt: 'desc' }, include: { media: { select: { id: true, url: true, originalName: true, size: true, mimeType: true } } } });
  res.json({ profile: p, assets });
});

partner.patch('/profile', async (req, res) => {
  const body = z.object({ contactName: opt(120), contactEmail: z.string().trim().email().nullable().optional(), website: opt(200), phone: opt(40), bio: opt(2000), printerInfo: opt(500), payoutMethod: opt(60), payoutDetails: opt(500), address: z.object({ line1: opt(200), line2: opt(200), city: opt(100), region: opt(100), postalCode: opt(20), country: opt(2) }).partial().nullable().optional() }).parse(req.body);
  const { address, ...rest } = body;
  await prisma.partner.update({ where: { id: partnerId(req) }, data: { ...rest, ...(address === undefined ? {} : { address: address ?? undefined }) } });
  await recordPodEvent('partner', partnerId(req), 'publisher-edited', `Publisher updated ${Object.keys(body).join(', ')}`, actorOf(req));
  res.json({ ok: true });
});

partner.post('/assets', listingFile, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No file received');
  const kind = ['logo', 'marketing', 'press', 'other'].includes(String(req.body?.kind)) ? String(req.body.kind) : 'marketing';
  const asset = await storePublisherAsset({ partnerId: partnerId(req), kind, title: req.body?.title ? String(req.body.title) : null, file: req.file, actor: actorOf(req), uploaderId: req.session!.sub });
  await recordPodEvent('partner', partnerId(req), 'asset', `${kind} uploaded: ${req.file.originalname}`, actorOf(req));
  res.status(201).json({ asset });
});

partner.delete('/assets/:assetId', async (req, res) => {
  const a = await prisma.publisherAsset.findUnique({ where: { id: String(req.params.assetId) }, include: { media: true, partner: { select: { logoId: true } } } });
  if (!a || a.partnerId !== partnerId(req)) throw new HttpError(404, 'Asset not found');
  await prisma.publisherAsset.delete({ where: { id: a.id } });
  if (a.partner.logoId === a.mediaFileId) await prisma.partner.update({ where: { id: a.partnerId }, data: { logoId: null } });
  const { deleteStored } = await import('../lib/storage.js');
  await deleteStored(a.media).catch(() => undefined);
  await prisma.mediaFile.delete({ where: { id: a.mediaFileId } }).catch(() => undefined);
  res.json({ ok: true });
});

/** Every file across the publisher's listings, newest version first, with history. */
partner.get('/files', async (req, res) => {
  const rows = await prisma.listingFile.findMany({ where: { listing: { partnerId: partnerId(req) } }, orderBy: [{ createdAt: 'desc' }], include: { media: { select: { id: true, url: true, originalName: true, size: true, mimeType: true } }, listing: { select: { id: true, title: true, issueNumber: true, catalogKey: true, status: true } } } });
  const newest = new Map<string, number>();
  for (const f of rows) { const k = `${f.listingId}:${f.kind}`; if ((newest.get(k) ?? 0) < f.version) newest.set(k, f.version); }
  res.json({ files: rows.map((f) => ({ ...f, kindLabel: FILE_KIND_LABELS[f.kind as keyof typeof FILE_KIND_LABELS] ?? f.kind, isCurrent: newest.get(`${f.listingId}:${f.kind}`) === f.version })) });
});

partner.post('/listings/:id/files/:fileId/restore', async (req, res) => {
  const l = await ownListing(req);
  if (!PARTNER_EDITABLE.has(l.status as never) && !['APPROVED', 'SCHEDULED', 'LIVE'].includes(l.status)) throw new HttpError(400, 'This listing is in review');
  const f = await prisma.listingFile.findUnique({ where: { id: String(req.params.fileId) } });
  if (!f || f.listingId !== l.id) throw new HttpError(404, 'File not found');
  await restoreListingFileVersion(f.id, actorOf(req));
  // A restored print file is a new version: the run goes back through preflight like an upload.
  if ((f.kind === 'cover' || f.kind === 'interior') && ['APPROVED', 'SCHEDULED', 'LIVE'].includes(l.status)) await prisma.productionOrder.updateMany({ where: { listingId: l.id, status: { in: ['FILES_NEEDED', 'APPROVED'] } }, data: { status: 'PREFLIGHT' } });
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.delete('/listings/:id/files/:fileId', async (req, res) => {
  const l = await ownListing(req);
  if (!PARTNER_EDITABLE.has(l.status as never)) throw new HttpError(400, 'Files on a submitted or approved listing can be replaced but not removed');
  const f = await prisma.listingFile.findUnique({ where: { id: String(req.params.fileId) } });
  if (!f || f.listingId !== l.id) throw new HttpError(404, 'File not found');
  await deleteListingFile(f.id, actorOf(req));
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

/** Pull a barcode from the publisher's reserved codes (or the free pool, when allowed) onto a listing without a UPC. */
partner.post('/listings/:id/barcode', async (req, res) => {
  const l = await ownListing(req);
  if (l.upc && !l.barcode) throw new HttpError(400, 'This listing already has a UPC you typed; clear it first if you want one of ours');
  if (!PARTNER_EDITABLE.has(l.status as never)) throw new HttpError(400, 'A barcode goes on before the listing is submitted; ask us to add one to a listing in review or live.');
  const s = await getPodSettings();
  const reserved = await prisma.barcode.findFirst({ where: { status: 'RESERVED', partnerId: l.partnerId } });
  if (!reserved && !s.publishersSelfAssignBarcodes) throw new HttpError(403, 'No barcodes are reserved for you. Ask us to allocate some.');
  await assignBarcode(l.id, actorOf(req));
  res.json({ listing: presentListing((await loadListing(l.id))!, 'partner') });
});

partner.get('/barcodes', async (req, res) => {
  const rows = await prisma.barcode.findMany({ where: { partnerId: partnerId(req) }, orderBy: [{ status: 'asc' }, { code: 'asc' }], include: { listing: { select: { id: true, title: true, issueNumber: true } } } });
  const s = await getPodSettings();
  const free = s.publishersSelfAssignBarcodes ? await prisma.barcode.count({ where: { status: 'AVAILABLE' } }) : 0;
  res.json({ barcodes: rows, poolAvailable: free, selfAssign: s.publishersSelfAssignBarcodes });
});

/** Order copies of your own book: a print run charged against the payout. */
partner.get('/print-orders', async (req, res) => {
  const rows = await prisma.productionOrder.findMany({ where: { listing: { partnerId: partnerId(req) }, partnerAddOnQty: { gt: 0 } }, orderBy: { createdAt: 'desc' }, include: { listing: { select: { id: true, title: true, issueNumber: true, catalogKey: true } }, cycle: { select: { name: true } } } });
  res.json({ printOrders: rows.map((r) => ({ id: r.id, number: r.number, status: r.status, quantity: r.partnerAddOnQty, retailerQty: r.retailerQty, unitCents: r.printUnitCents, totalCents: r.printUnitCents ? r.printUnitCents * r.partnerAddOnQty : null, deadline: r.deadline, notes: r.notes, createdAt: r.createdAt, listing: r.listing, cycle: r.cycle })) });
});

partner.post('/print-orders/quote', async (req, res) => {
  const body = z.object({ listingId: str(40), quantity: num.int().min(1).max(10_000) }).parse(req.body);
  const l = await prisma.listing.findFirst({ where: { id: body.listingId, partnerId: partnerId(req) } });
  if (!l) throw new HttpError(404, 'Listing not found');
  const cost = await estimatePrintCost(l, body.quantity);
  if (!cost) throw new HttpError(400, 'Set the trim size and page count first so we can price it');
  res.json({ quantity: body.quantity, unitCents: cost.unitCents, totalCents: cost.totalCents });
});

partner.post('/print-orders', async (req, res) => {
  const body = z.object({ listingId: str(40), quantity: num.int().min(1).max(10_000), notes: opt(1000) }).parse(req.body);
  const l = await prisma.listing.findFirst({ where: { id: body.listingId, partnerId: partnerId(req) } });
  if (!l) throw new HttpError(404, 'Listing not found');
  if (l.fulfillment !== 'PRINTED_BY_US' && l.fulfillment !== 'CONSIGNMENT') throw new HttpError(400, 'Only titles we print can be ordered this way');
  if (!['APPROVED', 'SCHEDULED', 'LIVE'].includes(l.status)) throw new HttpError(400, 'The listing must be approved before copies can be printed');
  const cost = await estimatePrintCost(l, body.quantity);
  if (!cost) throw new HttpError(400, 'Set the trim size and page count first so we can price it');
  // Add on to an open run for this title when there is one; otherwise raise a run of its own.
  const open = await prisma.productionOrder.findFirst({ where: { listingId: l.id, status: { in: ['PLANNED', 'FILES_NEEDED', 'PREFLIGHT', 'APPROVED'] } }, orderBy: { createdAt: 'desc' } });
  let po;
  if (open) {
    const total = open.totalQty + body.quantity;
    const all = await estimatePrintCost(l, total);
    po = await prisma.productionOrder.update({ where: { id: open.id }, data: { partnerAddOnQty: open.partnerAddOnQty + body.quantity, totalQty: total, printUnitCents: all?.unitCents ?? open.printUnitCents, printTotalCents: all?.totalCents ?? open.printTotalCents, notes: body.notes ? `${open.notes ? `${open.notes}\n` : ''}Publisher: ${body.notes}` : open.notes } });
    await recordPodEvent('production', po.id, 'add-on', `Publisher added ${body.quantity} copies (now ${total})`, actorOf(req));
  } else {
    po = await prisma.productionOrder.create({ data: { number: await numbering.production(), listingId: l.id, cycleId: l.cycleId, retailerQty: 0, partnerAddOnQty: body.quantity, totalQty: body.quantity, printUnitCents: cost.unitCents, printTotalCents: cost.totalCents, status: 'FILES_NEEDED', notes: body.notes ? `Publisher: ${body.notes}` : 'Publisher print order', deadline: null } });
    await recordPodEvent('production', po.id, 'created', `Publisher ordered ${body.quantity} copies`, actorOf(req));
  }
  // Charged under the run's add-on ref at the run's price for all the
  // publisher's copies on it, so what the portal shows and what the ledger
  // holds are the same number and a later staff edit posts no surprise.
  const chargedBefore = -(await prisma.partnerLedgerEntry.aggregate({ where: { ref: `printing:${po.id}:addon` }, _sum: { amountCents: true } }))._sum.amountCents!;
  await reconcileRunPrinting(po.id, actorOf(req));
  const chargedAfter = -(await prisma.partnerLedgerEntry.aggregate({ where: { ref: `printing:${po.id}:addon` }, _sum: { amountCents: true } }))._sum.amountCents!;
  const chargedCents = (chargedAfter || 0) - (chargedBefore || 0);
  void notifyStaff(`Publisher print order: ${body.quantity} × ${l.title}`, `<h2 style="margin:0 0 .5rem">Publisher print order</h2><p><strong>${body.quantity}</strong> copies of <strong>${l.title}</strong> (${l.catalogKey}) ${open ? `added to run ${po.number}` : `as new run ${po.number}`}.</p>`, `/admin/pod/production?open=${po.id}`);
  res.status(201).json({ printOrder: { id: po.id, number: po.number, quantity: body.quantity, unitCents: po.printUnitCents ?? cost.unitCents, totalCents: chargedCents, addedToRun: Boolean(open) } });
});

partner.get('/purchase-orders', async (req, res) => {
  const rows = await prisma.purchaseOrder.findMany({ where: { partnerId: partnerId(req), status: { not: 'DRAFT' } }, orderBy: { number: 'desc' }, include: { cycle: { select: { name: true, inStoreDate: true } } } });
  res.json({ purchaseOrders: rows.map((po) => ({ ...po, lines: (po.lines as { shipTo?: { retailerName?: string; orderNumber?: string }[] }[]).map((l) => ({ ...l, shipTo: (l.shipTo ?? []).map((s) => ({ ...s, retailerName: undefined, orderNumber: undefined })) })) })) });
});
partner.get('/purchase-orders/:id', async (req, res) => {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { cycle: { select: { name: true, inStoreDate: true } } } });
  if (!po || po.partnerId !== partnerId(req) || po.status === 'DRAFT') throw new HttpError(404, 'Purchase order not found');
  // Ship-to addresses, but not which shop is which.
  const lines = (po.lines as { shipTo?: { retailerName?: string; orderNumber?: string }[] }[]).map((l) => ({ ...l, shipTo: (l.shipTo ?? []).map((s) => ({ ...s, retailerName: undefined, orderNumber: undefined })) }));
  res.json({ purchaseOrder: { ...po, lines } });
});
partner.post('/purchase-orders/:id/acknowledge', async (req, res) => {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po || po.partnerId !== partnerId(req)) throw new HttpError(404, 'Purchase order not found');
  if (po.status !== 'SENT') throw new HttpError(400, `This purchase order is ${po.status.toLowerCase()}; only one we have sent can be acknowledged.`);
  await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() } });
  await recordPodEvent('purchase_order', po.id, 'acknowledged', 'By the publisher', actorOf(req));
  void notifyStaff(`Purchase order ${po.number} acknowledged`, `<h2 style="margin:0 0 .5rem">Purchase order acknowledged</h2><p>The publisher acknowledged <strong>${po.number}</strong> (${po.unitsTotal} copies).</p>`, `/admin/pod/purchase-orders`);
  res.json({ ok: true });
});
partner.post('/purchase-orders/:id/shipped', async (req, res) => {
  const body = z.object({ note: opt(1000), trackingCode: opt(120), carrier: opt(60) }).parse(req.body ?? {});
  const po = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po || po.partnerId !== partnerId(req)) throw new HttpError(404, 'Purchase order not found');
  if (po.status !== 'SENT' && po.status !== 'ACKNOWLEDGED') throw new HttpError(400, `This purchase order is ${po.status.toLowerCase()}; only one we have sent can be marked shipped.`);
  const tracking = [body.carrier, body.trackingCode].filter(Boolean).join(' ');
  const note = [tracking ? `Tracking: ${tracking}` : null, body.note].filter(Boolean).join(' — ') || null;
  await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'FULFILLED', fulfilledAt: new Date(), notes: note ? `${po.notes ? `${po.notes}\n` : ''}${note}` : po.notes } });
  await recordPodEvent('purchase_order', po.id, 'shipped', note ?? 'Marked shipped by the publisher', actorOf(req));
  const { recordPublisherShipment } = await import('../lib/pod/fulfillment.js');
  const shipped = await recordPublisherShipment(po.id, { carrier: body.carrier ?? null, trackingCode: body.trackingCode ?? null }, actorOf(req));
  void notifyStaff(`Purchase order ${po.number} shipped`, `<h2 style="margin:0 0 .5rem">Purchase order shipped</h2><p>The publisher marked <strong>${po.number}</strong> (${po.unitsTotal} copies) shipped.${note ? ` ${note}` : ''}</p><p>${shipped.ordersShipped} shop order(s) are now fully shipped${shipped.ordersWaiting ? `; ${shipped.ordersWaiting} still wait on copies shipping from here` : ''}.</p>`, `/admin/pod/purchase-orders`);
  res.json({ ok: true, ...shipped });
});

partner.get('/statements', async (req, res) => {
  const [statements, summary, entries] = await Promise.all([
    prisma.payoutStatement.findMany({ where: { partnerId: partnerId(req), status: { in: ['ISSUED', 'PAID'] } }, orderBy: { createdAt: 'desc' }, include: { cycle: { select: { name: true } } } }),
    ledgerSummary(partnerId(req)),
    prisma.partnerLedgerEntry.findMany({ where: { partnerId: partnerId(req), statementId: null, kind: { not: 'PAYOUT' } }, orderBy: { createdAt: 'desc' }, take: 100, include: { listing: { select: { catalogKey: true, title: true } }, cycle: { select: { name: true } } } }),
  ]);
  res.json({ statements, summary, pending: entries });
});
partner.get('/statements/:id', async (req, res) => {
  const s = await prisma.payoutStatement.findUnique({ where: { id: req.params.id }, include: { cycle: { select: { name: true } } } });
  if (!s || s.partnerId !== partnerId(req) || s.status === 'DRAFT' || s.status === 'VOID') throw new HttpError(404, 'Statement not found');
  res.json({ statement: s });
});

router.use('/publisher', partner);
router.use('/partner', partner);

// ---------------------------------------------------------------------------
// Retailer portal
// ---------------------------------------------------------------------------

async function requireRetailer(req: Request, res: Response, next: NextFunction) {
  if (!req.session) return res.status(401).json({ error: 'Not authenticated' });
  const asId = viewAsId(req, 'retailer');
  if (asId === DEMO_VIEW) {
    const { ensureDemo } = await import('../lib/pod/demo.js');
    const d = await ensureDemo();
    const r = await runInDemo(() => prisma.retailer.findUnique({ where: { id: d.retailerId } }));
    if (!r) return res.status(404).json({ error: 'The demo shop is not available. Reset the demo and try again.', staff: true });
    (req as Request & { retailer: typeof r; viewingAs: boolean }).retailer = r;
    (req as Request & { viewingAs: boolean }).viewingAs = true;
    return runInDemo(() => next());
  }
  if (asId) {
    const r = await prisma.retailer.findUnique({ where: { id: asId } });
    if (!r || r.status === 'ARCHIVED') return res.status(404).json({ error: 'That shop is not available to view.', staff: true });
    (req as Request & { retailer: typeof r; viewingAs: boolean }).retailer = r;
    (req as Request & { viewingAs: boolean }).viewingAs = true;
    return next();
  }
  const u = await prisma.user.findUnique({ where: { id: req.session.sub }, select: { retailerId: true, retailer: true, email: true } });
  if (!u?.retailerId || !u.retailer) {
    if (isPodStaff(req)) return res.status(403).json({ error: 'Pick a shop to view the portal as.', staff: true });
    // An application under this email that is still being reviewed.
    const pendingApp = u ? await prisma.retailer.findFirst({ where: { contactEmail: { equals: u.email, mode: 'insensitive' }, status: 'PENDING' }, select: { id: true } }) : null;
    if (pendingApp) return res.status(403).json({ error: 'Your application is being reviewed. We will email you when ordering opens.', pending: true });
    return res.status(403).json({ error: 'This account is not a retailer account. Apply on the Distribution page.' });
  }
  if (u.retailer.status === 'PENDING') return res.status(403).json({ error: 'Your application is being reviewed. We will email you when ordering opens.', pending: true });
  if (u.retailer.status !== 'ACTIVE') return res.status(403).json({ error: 'This retailer account is on hold. Write to us to sort it out.' });
  (req as Request & { retailer: typeof u.retailer }).retailer = u.retailer;
  next();
}
type RetailerRow = Prisma.RetailerGetPayload<Record<string, never>>;
const retailerOf = (req: Request) => (req as Request & { retailer: RetailerRow }).retailer;

const retailer = Router();
/**
 * A shop's POS reaches the same routes with the shop's integration key
 * (`Authorization: Bearer pcr_…`, `X-Api-Key`, or `?key=` on a GET for
 * tools that only take a URL). The key stands for the shop itself, so there
 * is no session and no view-as; events are recorded under the shop's name.
 */
function integrationKeyOf(req: Request): string | null {
  const auth = String(req.headers.authorization ?? '');
  if (/^bearer\s+pcr_/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.startsWith('pcr_')) return header.trim();
  if (req.method === 'GET' && typeof req.query.key === 'string' && req.query.key.startsWith('pcr_')) return req.query.key;
  return null;
}
async function retailerAuth(req: Request, res: Response, next: NextFunction) {
  const key = integrationKeyOf(req);
  if (key) {
    // The demo shop's key works too, and keeps the request inside the sandbox.
    const r = await runAcrossWorlds(() => retailerForKey(key));
    if (!r) return res.status(401).json({ error: 'That integration key is not valid. Make a new one on the POS & integrations page of the retailer portal.' });
    (req as Request & { retailer: typeof r; integration: boolean }).retailer = r;
    (req as Request & { integration: boolean }).integration = true;
    return (r as { demo?: boolean }).demo ? runInDemo(() => next()) : next();
  }
  return requireAuth(req, res, (err?: unknown) => (err ? next(err) : void requireRetailer(req, res, next)));
}
retailer.use(retailerAuth);
export const retailerApi = retailer;

retailer.get('/me', async (req, res) => {
  const r = retailerOf(req);
  const s = await getPodSettings();
  const cycle = await currentRetailerCycle();
  const spend = await prisma.order.aggregate({ where: { retailerId: r.id, status: { notIn: ['CANCELLED', 'REFUNDED'] } }, _sum: { subtotalCents: true }, _count: { _all: true } });
  const open = cycle ? await prisma.order.findFirst({ where: { retailerId: r.id, cycleId: cycle.id, status: { notIn: ['CANCELLED', 'REFUNDED'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, subtotalCents: true, wholesale: true, items: { select: { listingId: true, quantity: true } } } }) : null;
  const openCycles = (await prisma.catalogCycle.findMany({ where: { status: 'PUBLISHED' }, orderBy: { focDate: 'asc' } })).filter((c) => cycleOrderingOpen(c));
  const fromFollowed = r.followedPartnerIds.length ? await prisma.listing.findMany({ where: { partnerId: { in: r.followedPartnerIds }, status: 'LIVE' }, orderBy: { publishedAt: 'desc' }, take: 8, include: listingInclude }) : [];
  const logo = await prisma.retailer.findUnique({ where: { id: r.id }, select: { logo: { select: { url: true } } } });
  const recentOrders = await prisma.order.findMany({ where: { retailerId: r.id }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, number: true, status: true, paymentStatus: true, subtotalCents: true, createdAt: true, cycle: { select: { name: true } } } });
  res.json({
    viewingAs: Boolean((req as Request & { viewingAs?: boolean }).viewingAs),
    fromFollowed: fromFollowed.map(presentPublicListing), recentOrders,
    openCycles: openCycles.map((c) => ({ id: c.id, slug: c.slug, name: c.name, catalogDate: c.catalogDate, focDate: c.focDate, inStoreDate: c.inStoreDate })),
    retailer: { id: r.id, name: r.name, logoUrl: logo?.logo?.url ?? null, contactName: r.contactName, contactEmail: r.contactEmail, phone: r.phone, website: r.website, address: r.address, tierOverride: r.tierOverride, resaleCertStatus: r.resaleCertStatus, resaleCertNumber: r.resaleCertNumber, resaleCertState: r.resaleCertState, resaleCertExpires: r.resaleCertExpires, taxExempt: r.taxExempt, creditCents: r.creditCents, taxId: r.taxId, followedPartnerIds: r.followedPartnerIds },
    settings: publicPodSettings(s),
    cycle: cycle ? { id: cycle.id, slug: cycle.slug, name: cycle.name, catalogDate: cycle.catalogDate, focDate: cycle.focDate, inStoreDate: cycle.inStoreDate, orderingOpen: cycleOrderingOpen(cycle) } : null,
    totals: { orders: spend._count._all, wholesaleCents: spend._sum.subtotalCents ?? 0 },
    openOrder: open,
  });
});

/** The current catalog with this shop's wholesale price on every row. */
retailer.get('/catalog', async (req, res) => {
  const r = retailerOf(req);
  const s = await getPodSettings();
  const cycleId = String(req.query.cycle ?? '');
  const cycle = cycleId ? await prisma.catalogCycle.findUnique({ where: { id: cycleId } }) : await currentRetailerCycle();
  if (!cycle) return res.json({ cycle: null, listings: [], tiers: s.tiers });
  const items = await cycleItems(cycle.id);
  const base = pickTier(s.tiers, 0, r.tierOverride);
  const openOrder = await prisma.order.findFirst({ where: { retailerId: r.id, cycleId: cycle.id, source: 'retailer', status: { notIn: ['CANCELLED', 'REFUNDED'] }, paymentStatus: 'PENDING' }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, subtotalCents: true, wholesale: true, items: { select: { listingId: true, quantity: true } } } });
  const logos = await prisma.partner.findMany({ where: { id: { in: Array.from(new Set(items.map((i) => i.partner.id))) } }, select: { id: true, logo: { select: { url: true } }, bio: true, website: true } });
  const logoOf = new Map(logos.map((p) => [p.id, p]));
  res.json({
    cycle: { id: cycle.id, slug: cycle.slug, name: cycle.name, catalogDate: cycle.catalogDate, focDate: cycle.focDate, inStoreDate: cycle.inStoreDate, orderingOpen: cycleOrderingOpen(cycle), status: cycle.status },
    tiers: s.tiers, forcedTier: r.tierOverride, followedPartnerIds: r.followedPartnerIds, openOrder,
    listings: items.map((i) => ({ ...i, baseWholesaleCents: wholesaleUnit(i.msrpCents, base.tier.discountBps), followed: r.followedPartnerIds.includes(i.partner.id), publisherLogoUrl: logoOf.get(i.partner.id)?.logo?.url ?? null, publisherWebsite: logoOf.get(i.partner.id)?.website ?? null })),
  });
});

retailer.get('/catalog.csv', async (req, res) => {
  const r = retailerOf(req);
  const s = await getPodSettings();
  const cycle = await currentRetailerCycle();
  if (!cycle) throw new HttpError(404, 'No catalog is open for ordering right now');
  const items = await cycleItems(cycle.id);
  const tier = pickTier(s.tiers, 0, r.tierOverride);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const csv = catalogCsv(items.map((i) => ({
    catalogKey: i.catalogKey, upc: i.upc, title: i.title, seriesName: i.seriesName, issueNumber: i.issueNumber, coverDescription: i.coverDescription, publisher: i.partner.name, format: i.format, pageCount: i.pageCount, interiorColor: i.interiorColor,
    trim: i.trimWidthIn && i.trimHeightIn ? `${i.trimWidthIn} x ${i.trimHeightIn}` : '', msrpCents: i.msrpCents, writer: i.writer, artist: i.artist, coverArtist: i.coverArtist, ageRating: i.ageRating, incentiveRatio: i.incentiveRatio, description: i.synopsis ?? i.description,
    catalogDate: d(cycle.catalogDate), focDate: d(cycle.focDate), inStoreDate: d(cycle.inStoreDate),
  })), { discountBps: tier.tier.discountBps, tierName: tier.tier.name });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${cycle.slug}-order-form.csv"`);
  res.send(csv);
});

const basketBody = z.object({ cycleId: str(40).optional(), quantities: z.record(z.string(), z.coerce.number().int().min(0).max(100_000)), couponCode: opt(40) });

retailer.post('/basket/preview', async (req, res) => {
  const r = retailerOf(req);
  const body = basketBody.parse(req.body);
  const cycle = body.cycleId ? await prisma.catalogCycle.findUnique({ where: { id: body.cycleId } }) : await currentRetailerCycle();
  if (!cycle) throw new HttpError(400, 'No catalog is open for ordering');
  const { pricing } = await priceRetailerBasket(cycle.id, body.quantities, r);
  const coupon = body.couponCode ? await evaluateCoupon(body.couponCode, pricing.subtotalCents) : null;
  res.json({ pricing, cycleId: cycle.id, orderingOpen: cycleOrderingOpen(cycle), coupon: coupon ? { ok: coupon.ok, discountCents: coupon.discountCents, reason: coupon.ok ? null : coupon.reason } : null });
});

/** Turn an uploaded order form into quantities (catalog id or UPC → listing). */
retailer.post('/basket/upload', csvUpload.single('file'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No file received');
  const { promises: fs } = await import('node:fs');
  const text = await fs.readFile(req.file.path, 'utf8');
  await fs.unlink(req.file.path).catch(() => undefined);
  const parsed = parseOrderForm(text);
  const cycle = await currentRetailerCycle();
  if (!cycle) throw new HttpError(400, 'No catalog is open for ordering');
  const items = await cycleItems(cycle.id);
  const byKey = new Map<string, string>();
  for (const i of items) { byKey.set(i.catalogKey.toLowerCase(), i.listingId); if (i.upc) byKey.set(i.upc.replace(/\D/g, ''), i.listingId); }
  const quantities: Record<string, number> = {};
  const problems = [...parsed.problems];
  for (const l of parsed.lines) {
    const id = byKey.get(l.ref.toLowerCase()) ?? byKey.get(l.ref.replace(/\D/g, ''));
    if (!id) { problems.push(`Row ${l.line}: "${l.ref}" is not in the ${cycle.name} catalog.`); continue; }
    quantities[id] = (quantities[id] ?? 0) + l.quantity;
  }
  res.json({ quantities, matched: Object.keys(quantities).length, problems });
});

/** Place (or replace) the shop's order in the open cycle. One order per shop per cycle; re-placing replaces the lines. */
retailer.post('/orders', async (req, res) => {
  const r = retailerOf(req);
  const body = basketBody.extend({ notes: opt(2000), poNumber: opt(60) }).parse(req.body);
  const s = await getPodSettings();
  const cycle = body.cycleId ? await prisma.catalogCycle.findUnique({ where: { id: body.cycleId } }) : await currentRetailerCycle();
  if (!cycle || !cycleOrderingOpen(cycle)) throw new HttpError(400, 'Ordering is closed for this catalog');
  const { pricing, items } = await priceRetailerBasket(cycle.id, body.quantities, r, s);
  if (!pricing.lines.length) throw new HttpError(400, 'The order is empty');
  if (pricing.problems.length) throw new HttpError(400, pricing.problems.join(' '));
  const byId = new Map(items.map((i) => [i.listingId, i]));
  const listings = await prisma.listing.findMany({ where: { id: { in: pricing.lines.map((l) => l.listingId) } }, select: { id: true, status: true } });
  const liveIds = new Set(listings.filter((l) => l.status === 'LIVE').map((l) => l.id));
  for (const l of pricing.lines) if (!liveIds.has(l.listingId)) throw new HttpError(400, `${l.title} is not available right now`);
  const viewingAs = Boolean((req as Request & { viewingAs?: boolean }).viewingAs);
      // Under staff view-as the order belongs to the shop, not to the staff member: the shop's contact gets the emails and a shop member can open it.
      const integration = Boolean((req as Request & { integration?: boolean }).integration);
      const member = viewingAs || integration ? await prisma.user.findFirst({ where: { retailerId: r.id, active: true }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true, firstName: true, lastName: true } }) : null;
      const user = viewingAs || integration ? (member ?? { id: null, email: r.contactEmail, firstName: r.contactName?.split(' ')[0] ?? null, lastName: r.contactName?.split(' ').slice(1).join(' ') ?? null }) : await prisma.user.findUnique({ where: { id: req.session!.sub }, select: { id: true, email: true, firstName: true, lastName: true } });
      const addr = (r.address ?? {}) as Record<string, string>;
      const shippingAddress = { firstName: user?.firstName ?? r.contactName?.split(' ')[0] ?? '', lastName: user?.lastName ?? r.contactName?.split(' ').slice(1).join(' ') ?? '', company: r.name, line1: addr.line1 ?? '', line2: addr.line2 ?? '', city: addr.city ?? '', region: addr.region ?? '', postalCode: addr.postalCode ?? '', country: addr.country ?? 'US', phone: r.phone ?? '' };
      const shippingCents = s.retailerShipping.mode === 'flat' ? s.retailerShipping.flatCents : 0;
      const coupon = body.couponCode ? await evaluateCoupon(body.couponCode, pricing.subtotalCents) : null;
      if (coupon && !coupon.ok) throw new HttpError(400, coupon.reason ?? 'That code is not valid');
      const couponCents = coupon?.ok ? coupon.discountCents : 0;
      const existing = await prisma.order.findFirst({ where: { retailerId: r.id, cycleId: cycle.id, source: 'retailer', status: { notIn: ['CANCELLED', 'REFUNDED'] }, paymentStatus: 'PENDING' } });
      // Credit the previous order used comes back before this one is priced, so an updated order keeps the shop's credit.
      const prevCredit = existing ? ((existing.wholesale ?? {}) as { creditApplied?: number }).creditApplied ?? 0 : 0;
      const creditAvailable = r.creditCents + prevCredit;
      const creditApplied = Math.min(creditAvailable, Math.max(0, pricing.subtotalCents - couponCents));
      const wholesale = { tierName: pricing.tier.tier.name, tierIndex: pricing.tier.index + 1, discountBps: pricing.tier.tier.discountBps, msrpSubtotalCents: pricing.msrpSubtotalCents, savingsCents: pricing.savingsCents, creditApplied, couponCents, poNumber: body.poNumber ?? null, placedBy: viewingAs ? actorOf(req).name : null };
      const lineItems: Prisma.OrderItemUncheckedCreateWithoutOrderInput[] = pricing.lines.map((l) => { const snap = byId.get(l.listingId)!; return { listingId: l.listingId, name: `${snap.title}${snap.issueNumber ? ` #${snap.issueNumber}` : ''}${snap.coverDescription && !/^main/i.test(snap.coverDescription) ? ` (${snap.coverDescription})` : ''}`, options: { catalogKey: snap.catalogKey, publisher: snap.partner.name }, quantity: l.quantity, unitPriceCents: l.unitCents, totalCents: l.totalCents, wholesale: { msrpCents: l.msrpCents, discountBps: l.discountBps, tierName: pricing.tier.tier.name, incentive: l.incentive ?? null } as unknown as Prisma.InputJsonValue }; });
      const data: Omit<Prisma.OrderUncheckedCreateInput, 'number'> = {
        email: user?.email ?? r.contactEmail, userId: user?.id ?? null, status: 'PENDING' as const, paymentStatus: 'PENDING' as const,
        subtotalCents: pricing.subtotalCents, shippingCents, taxCents: 0, discountCents: creditApplied + couponCents, couponCode: coupon?.ok ? coupon.coupon?.code ?? null : null, totalCents: pricing.subtotalCents - creditApplied - couponCents + shippingCents,
        shippingAddress, billingAddress: shippingAddress, shippingMethod: s.retailerShipping.mode === 'flat' ? 'Flat wholesale shipping' : 'Billed at cost when shipped',
        notes: body.notes ?? null, source: 'retailer', retailerId: r.id, cycleId: cycle.id,
        wholesale: wholesale as unknown as Prisma.InputJsonValue,
        items: { create: lineItems },
      };
      const who = viewingAs ? ` by ${actorOf(req).name} (staff, viewing as the shop)` : integration ? ' by the shop\'s POS integration' : '';
      const order = await prisma.$transaction(async (tx) => {
        let o;
        if (existing) {
          await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
          o = await tx.order.update({ where: { id: existing.id }, data: { ...data, events: { create: { kind: 'note', message: `Order replaced before FOC${who}: ${pricing.lines.length} lines, ${pricing.tier.tier.name}`, actorName: actorOf(req).name } } } });
        } else {
          o = await tx.order.create({ data: { ...data, number: newOrderNumber(), events: { create: { kind: 'status', toStatus: 'PENDING', message: `Wholesale order placed in ${cycle.name} at ${pricing.tier.tier.name}${who}`, actorName: actorOf(req).name } } } });
        }
        const creditDelta = creditApplied - prevCredit;
        if (creditDelta) await tx.retailer.update({ where: { id: r.id }, data: { creditCents: { decrement: creditDelta } } });
        return o;
      });
      const mail = await sendRetailerOrderEmail(order.id);
      notifyRetailerSystem(r.id, existing ? 'order.updated' : 'order.placed', order.id);
      posAfterOrder(order.id);
  res.status(existing ? 200 : 201).json({ order: { id: order.id, number: order.number, subtotalCents: order.subtotalCents, totalCents: order.totalCents, creditApplied }, replaced: Boolean(existing), mail });
});

retailer.patch('/profile', async (req, res) => {
  const r = retailerOf(req);
  const body = z.object({ name: str(160).optional(), contactName: opt(120), phone: opt(40), website: opt(200), taxId: opt(40), address: z.object({ line1: opt(200), line2: opt(200), city: opt(100), region: opt(100), postalCode: opt(20), country: opt(2) }).partial().nullable().optional(), resaleCertNumber: opt(80), resaleCertState: opt(40), resaleCertExpires: z.coerce.date().nullable().optional() }).parse(req.body);
  const { address, ...rest } = body;
  const certChanged = body.resaleCertNumber !== undefined && body.resaleCertNumber !== r.resaleCertNumber;
  await prisma.retailer.update({ where: { id: r.id }, data: { ...rest, ...(address === undefined ? {} : { address: address ?? undefined }), ...(certChanged ? { resaleCertStatus: body.resaleCertNumber ? 'submitted' : 'not_submitted', taxExempt: false } : {}) } });
  await recordPodEvent('retailer', r.id, 'profile', `Shop updated ${Object.keys(body).join(', ')}`, actorOf(req));
  res.json({ ok: true });
});

retailer.post('/follow', async (req, res) => {
  const r = retailerOf(req);
  const body = z.object({ partnerId: str(40), follow: z.boolean() }).parse(req.body);
  if (body.follow && !(await prisma.partner.findFirst({ where: { id: body.partnerId, status: 'ACTIVE' }, select: { id: true } }))) throw new HttpError(404, 'Publisher not found');
  const next = body.follow ? Array.from(new Set([...r.followedPartnerIds, body.partnerId])) : r.followedPartnerIds.filter((x) => x !== body.partnerId);
  await prisma.retailer.update({ where: { id: r.id }, data: { followedPartnerIds: next } });
  res.json({ followedPartnerIds: next });
});

/** The shop's logo: shown on its tile in the public shop directory. */
retailer.post('/logo', listingFile, async (req, res) => {
  const r = retailerOf(req);
  if (!req.file) throw new HttpError(400, 'No file received');
  await requireUploadType(req.file, UPLOAD_TYPES.image, 'A logo');
  const { publishUpload } = await import('../lib/storage.js');
  const stored = await publishUpload({ subdir: 'pod', filename: req.file.filename, localPath: req.file.path, contentType: req.file.mimetype, originalName: req.file.originalname, gated: false });
  const media = await prisma.mediaFile.create({ data: { filename: req.file.filename, originalName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size, url: stored.url, folder: '/pod/assets', tags: ['pod-asset', 'kind:logo', `retailer:${r.id}`], uploaderId: req.session!.sub } });
  await prisma.retailer.update({ where: { id: r.id }, data: { logoId: media.id } });
  await recordPodEvent('retailer', r.id, 'logo', `Logo uploaded: ${req.file.originalname}`, actorOf(req));
  res.status(201).json({ ok: true, url: stored.url });
});

retailer.delete('/logo', async (req, res) => {
  const r = retailerOf(req);
  await prisma.retailer.update({ where: { id: r.id }, data: { logoId: null } });
  await recordPodEvent('retailer', r.id, 'logo', 'Logo removed', actorOf(req));
  res.json({ ok: true });
});

retailer.post('/resale-certificate', listingFile, async (req, res) => {
  const r = retailerOf(req);
  if (!req.file) throw new HttpError(400, 'No file received');
  await requireUploadType(req.file, UPLOAD_TYPES.pdfOrImage, 'The resale certificate');
  const { publishUpload } = await import('../lib/storage.js');
  const stored = await publishUpload({ subdir: 'pod', filename: req.file.filename, localPath: req.file.path, contentType: req.file.mimetype, originalName: req.file.originalname, gated: true });
  const media = await prisma.mediaFile.create({ data: { filename: req.file.filename, originalName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size, url: stored.url, folder: '/pod/certificates', tags: ['pod-cert', `retailer:${r.id}`], uploaderId: req.session!.sub } });
  await prisma.retailer.update({ where: { id: r.id }, data: { resaleCertMediaId: media.id, resaleCertStatus: 'submitted', ...(req.body?.number ? { resaleCertNumber: String(req.body.number) } : {}), ...(req.body?.state ? { resaleCertState: String(req.body.state) } : {}) } });
  await recordPodEvent('retailer', r.id, 'certificate', `Resale certificate uploaded: ${req.file.originalname}`, actorOf(req));
  res.status(201).json({ ok: true, url: stored.url });
});

/** Catalog downloads: the designed PDF and the order sheet for every published cycle. */
retailer.get('/downloads', async (req, res) => {
  const r = retailerOf(req);
  const cycles = await prisma.catalogCycle.findMany({ where: { publishedAt: { not: null } }, orderBy: { catalogDate: 'desc' }, take: 24, include: { _count: { select: { items: true } } } });
  const mine = await prisma.order.findMany({ where: { retailerId: r.id, status: { notIn: ['CANCELLED'] } }, select: { cycleId: true, number: true } });
  res.json({ cycles: cycles.map((c) => ({ id: c.id, slug: c.slug, name: c.name, status: c.status, catalogDate: c.catalogDate, focDate: c.focDate, inStoreDate: c.inStoreDate, orderingOpen: cycleOrderingOpen(c), catalogPdfUrl: c.catalogPdfUrl, catalogCoverUrl: c.catalogCoverUrl, titleCount: c._count.items, csvUrl: `/api/pod/retailer/catalog/${c.id}.csv`, myOrder: mine.find((m) => m.cycleId === c.id)?.number ?? null })) });
});

retailer.get('/catalog/:cycleId.csv', async (req, res) => {
  const r = retailerOf(req);
  const s = await getPodSettings();
  const cycle = await prisma.catalogCycle.findUnique({ where: { id: String(req.params.cycleId) } });
  if (!cycle || !cycle.publishedAt) throw new HttpError(404, 'Catalog not found');
  const items = await cycleItems(cycle.id);
  const tier = pickTier(s.tiers, 0, r.tierOverride);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const csv = catalogCsv(items.map((i) => ({ catalogKey: i.catalogKey, upc: i.upc, title: i.title, seriesName: i.seriesName, issueNumber: i.issueNumber, coverDescription: i.coverDescription, publisher: i.partner.name, format: i.format, pageCount: i.pageCount, interiorColor: i.interiorColor, trim: i.trimWidthIn && i.trimHeightIn ? `${i.trimWidthIn} x ${i.trimHeightIn}` : '', msrpCents: i.msrpCents, writer: i.writer, artist: i.artist, coverArtist: i.coverArtist, ageRating: i.ageRating, incentiveRatio: i.incentiveRatio, description: i.synopsis ?? i.description, catalogDate: d(cycle.catalogDate), focDate: d(cycle.focDate), inStoreDate: d(cycle.inStoreDate) })), { discountBps: tier.tier.discountBps, tierName: tier.tier.name });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${cycle.slug}-order-form.csv"`);
  res.send(csv);
});

/** Returns & damages: what can still be claimed, and the claims so far. */
retailer.get('/returns', async (req, res) => {
  const r = retailerOf(req);
  const orders = await prisma.order.findMany({ where: { retailerId: r.id, status: { in: ['SHIPPED', 'DELIVERED'] } }, orderBy: { createdAt: 'desc' }, take: 24, select: { id: true, number: true, status: true, createdAt: true, wholesale: true, cycle: { select: { name: true, status: true } }, items: { select: { id: true, name: true, quantity: true, unitPriceCents: true, listingId: true } } } });
  const claims = await prisma.retailerReturn.findMany({ where: { retailerId: r.id }, orderBy: { createdAt: 'desc' }, include: { order: { select: { number: true } }, listing: { select: { title: true, catalogKey: true } } } });
  const claimed = new Map<string, number>();
  for (const c of claims) if (c.status !== 'REJECTED') claimed.set(`${c.orderId}:${c.listingId}`, (claimed.get(`${c.orderId}:${c.listingId}`) ?? 0) + c.quantity);
  const eligible: unknown[] = [];
  for (const o of orders) {
    const a = await returnAllowance(r.id, o.id);
    eligible.push({ ...o, allowance: a, items: o.items.map((it) => ({ ...it, claimed: claimed.get(`${o.id}:${it.listingId}`) ?? 0, remaining: it.quantity - (claimed.get(`${o.id}:${it.listingId}`) ?? 0) })) });
  }
  res.json({ orders: eligible, claims, reasons: RETURN_REASONS, creditCents: r.creditCents });
});

retailer.post('/returns', async (req, res) => {
  const body = z.object({ orderId: str(40), orderItemId: str(40), quantity: num.int().min(1).max(10_000), kind: z.enum(['return', 'damage']), reason: str(1000) }).parse(req.body);
  const r = await requestReturn({ retailerId: retailerOf(req).id, ...body }, actorOf(req));
  void notifyStaff(`${body.kind === 'damage' ? 'Damage claim' : 'Return request'} ${r.number} from ${retailerOf(req).name}`, `<h2 style="margin:0 0 .5rem">${body.kind === 'damage' ? 'Damage claim' : 'Return request'}</h2><p><strong>${retailerOf(req).name}</strong> claims ${body.quantity} copies: ${body.reason}</p>`, '/admin/pod/returns');
  res.status(201).json({ return: r });
});

retailer.get('/shipments', async (req, res) => {
  const rows = await prisma.shipment.findMany({ where: { order: { retailerId: retailerOf(req).id } }, orderBy: { createdAt: 'desc' }, take: 100, include: { order: { select: { id: true, number: true, cycle: { select: { name: true } } } }, items: { select: { quantity: true, orderItem: { select: { name: true } } } } } });
  res.json({ shipments: rows.map((s2) => ({ id: s2.id, carrier: s2.carrier, service: s2.service, trackingCode: s2.trackingCode, status: s2.status, createdAt: s2.createdAt, weightOz: s2.weightOz, order: s2.order, units: s2.items.reduce((a, i) => a + i.quantity, 0), lines: s2.items.map((i) => `${i.quantity} × ${i.orderItem.name}`) })) });
});

retailer.get('/orders', async (req, res) => {
  const rows = await prisma.order.findMany({ where: { retailerId: retailerOf(req).id }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, paymentStatus: true, subtotalCents: true, shippingCents: true, totalCents: true, createdAt: true, wholesale: true, cycle: { select: { id: true, name: true, focDate: true, inStoreDate: true, status: true } }, _count: { select: { items: true } }, shipments: { select: { trackingCode: true, carrier: true, createdAt: true } }, retailerReturns: { select: { id: true, number: true, status: true, quantity: true } } } });
  res.json({ orders: rows });
});

retailer.get('/orders/:number', async (req, res) => {
  const o = await prisma.order.findFirst({ where: { number: req.params.number, retailerId: retailerOf(req).id }, include: { items: true, cycle: true, shipments: true, events: { orderBy: { createdAt: 'desc' }, where: { kind: { in: ['status', 'tracking', 'fulfillment', 'payment', 'note'] } } } } });
  if (!o) throw new HttpError(404, 'Order not found');
  const editable = o.cycle ? cycleOrderingOpen(o.cycle) && o.paymentStatus === 'PENDING' && o.status === 'PENDING' : false;
  // Once invoiced the shop pays through the same link staff can email.
  const payLink = (!o.cycle || !cycleOrderingOpen(o.cycle)) && !inDemo() && (await orderPayable(o)) ? await orderPayLink(o.id, o.number) : null;
  res.json({ order: o, editable, payLink });
});

retailer.post('/orders/:number/cancel', async (req, res) => {
  const o = await prisma.order.findFirst({ where: { number: req.params.number, retailerId: retailerOf(req).id }, include: { cycle: true } });
  if (!o) throw new HttpError(404, 'Order not found');
  if (o.paymentStatus === 'CAPTURED') throw new HttpError(400, 'This order is paid. Write to us and we will sort out a refund or a credit.');
  if (o.status !== 'PENDING') throw new HttpError(400, 'This order has already shipped. For a return or a damage claim, use Returns & damages.');
  if (!o.cycle || !cycleOrderingOpen(o.cycle)) throw new HttpError(400, 'This order is past the final order cutoff and cannot be canceled online. Write to us.');
  await cancelRetailerOrder(o.id, actorOf(req), { by: 'retailer' });
  void sendRetailerOrderCancelledEmail(o.id, 'You canceled this order before the final order cutoff.');
  notifyRetailerSystem(o.retailerId, 'order.canceled', o.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// POS & integrations: the shop's key, its feeds, the files its POS imports,
// and the webhook that tells its system what happened.
// ---------------------------------------------------------------------------


async function integrationView(retailerId: string) {
  const r = await prisma.retailer.findUniqueOrThrow({ where: { id: retailerId }, select: { id: true, posSystem: true, integrationKeyPrefix: true, integrationKeyCreatedAt: true, webhookUrl: true, webhookSecret: true } });
  const base = await publicBase();
  const deliveries = await prisma.retailerWebhookDelivery.findMany({ where: { retailerId }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, event: true, orderId: true, statusCode: true, succeeded: true, error: true, createdAt: true } });
  const cycles = await prisma.catalogCycle.findMany({ where: { publishedAt: { not: null } }, orderBy: { catalogDate: 'desc' }, take: 6, select: { id: true, name: true, slug: true, status: true } });
  return {
    posSystem: r.posSystem, posSystems: POS_SYSTEMS,
    key: r.integrationKeyPrefix ? { prefix: r.integrationKeyPrefix, createdAt: r.integrationKeyCreatedAt } : null,
    webhook: { url: r.webhookUrl, hasSecret: Boolean(r.webhookSecret) },
    formats: POS_FORMATS.map((f) => ({ key: f, label: POS_FORMAT_LABELS[f] })),
    apiBase: `${base}/api/v1/retail`,
    feeds: {
      shipments: `${base}/api/v1/retail/exports/shipments.csv?format=diamond&since=30d&key=YOUR_KEY`,
      invoice: `${base}/api/v1/retail/orders/ORDER_NUMBER/invoice.csv?format=diamond&key=YOUR_KEY`,
      catalog: `${base}/api/v1/retail/exports/catalog/CATALOG_ID.csv?format=diamond&key=YOUR_KEY`,
    },
    cycles, deliveries,
  };
}

retailer.get('/integration', async (req, res) => { res.json(await integrationView(retailerOf(req).id)); });

retailer.patch('/integration', async (req, res) => {
  if ((req as Request & { integration?: boolean }).integration) throw new HttpError(403, 'Integration settings are changed from the portal, not with the key.');
  const body = z.object({ posSystem: z.enum(POS_SYSTEMS).nullable().optional(), webhookUrl: z.string().trim().url().max(500).nullable().optional(), webhookSecret: z.string().trim().min(16).max(200).nullable().optional() }).parse(req.body ?? {});
  if (body.webhookUrl && !/^https:\/\//i.test(body.webhookUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(body.webhookUrl)) throw new HttpError(400, 'The webhook URL must use https.');
  const r = retailerOf(req);
  await prisma.retailer.update({ where: { id: r.id }, data: { ...(body.posSystem !== undefined ? { posSystem: body.posSystem } : {}), ...(body.webhookUrl !== undefined ? { webhookUrl: body.webhookUrl } : {}), ...(body.webhookSecret !== undefined ? { webhookSecret: body.webhookSecret } : {}) } });
  if (body.webhookUrl !== undefined) await recordPodEvent('retailer', r.id, 'integration', body.webhookUrl ? `Webhook URL set (${new URL(body.webhookUrl).host})` : 'Webhook URL removed', actorOf(req));
  res.json(await integrationView(r.id));
});

/** A new key. The old one stops working the moment this answers; the key is shown once. */
retailer.post('/integration/key', async (req, res) => {
  if ((req as Request & { integration?: boolean }).integration) throw new HttpError(403, 'A key cannot mint another key; do it from the portal.');
  const minted = await mintIntegrationKey(retailerOf(req).id, actorOf(req));
  res.status(201).json({ key: minted.key, prefix: minted.prefix, view: await integrationView(retailerOf(req).id) });
});
retailer.delete('/integration/key', async (req, res) => {
  if ((req as Request & { integration?: boolean }).integration) throw new HttpError(403, 'Revoke the key from the portal.');
  await revokeIntegrationKey(retailerOf(req).id, actorOf(req));
  res.json(await integrationView(retailerOf(req).id));
});

/** Send a ping to the webhook URL so the shop can see its endpoint answer. */
retailer.post('/integration/webhook-test', async (req, res) => {
  const r = retailerOf(req);
  const result = await dispatchRetailerWebhook(r.id, 'ping', null, { shop: r.name, message: 'Hello from Comic Bistro. Your webhook is wired up.' });
  if (!result) throw new HttpError(400, 'Set a webhook URL first.');
  res.json({ ...result, view: await integrationView(r.id) });
});

/** The key itself, as a probe: who am I. */
retailer.get('/integration/whoami', async (req, res) => {
  const r = retailerOf(req);
  res.json({ shop: { id: r.id, name: r.name, slug: r.slug }, viaKey: Boolean((req as Request & { integration?: boolean }).integration) });
});

// ---------------------------------------------------------------------------
// Live POS connections (Shopify, Lightspeed): pushed to, not just downloaded.
// Settings and credentials are portal-only; a key may read the status and
// ask for a re-push.
// ---------------------------------------------------------------------------

const portalOnly = (req: Request) => { if ((req as Request & { integration?: boolean }).integration) throw new HttpError(403, 'Point-of-sale connections are managed from the portal, not with the key.'); };

retailer.get('/integration/pos', async (req, res) => { res.json(await posView(retailerOf(req).id)); });

/** Connect with credentials the shop pasted (X-Series personal token, Shopify Dev Dashboard app, legacy Shopify token). */
retailer.put('/integration/pos', async (req, res) => {
  portalOnly(req);
  const body = z.object({
    kind: z.enum(['shopify', 'lightspeed_x']), shop: str(200),
    mode: z.enum(['client_credentials', 'token']).optional(),
    token: opt(500), clientId: opt(200), clientSecret: opt(500), locationId: opt(120),
  }).parse(req.body);
  const r = retailerOf(req);
  if (body.kind === 'shopify') {
    const { normalizeShopifyDomain } = await import('../lib/pod/pos-connect/shopify.js');
    const shop = normalizeShopifyDomain(body.shop);
    if (!shop) throw new HttpError(400, 'Enter the store\'s myshopify.com address, like my-shop.myshopify.com');
    if (body.mode === 'token' || (body.token && !body.clientId)) {
      if (!body.token?.trim()) throw new HttpError(400, 'Paste the Admin API access token');
      res.json(await connectPos(r.id, { kind: 'shopify', mode: 'token', shop, secrets: { accessToken: body.token.trim() }, locationId: body.locationId ?? null }, actorOf(req)));
    } else {
      if (!body.clientId?.trim() || !body.clientSecret?.trim()) throw new HttpError(400, 'Paste the app\'s client id and client secret');
      res.json(await connectPos(r.id, { kind: 'shopify', mode: 'client_credentials', shop, secrets: { clientId: body.clientId.trim(), clientSecret: body.clientSecret.trim() }, locationId: body.locationId ?? null }, actorOf(req)));
    }
    return;
  }
  const { normalizeXPrefix } = await import('../lib/pod/pos-connect/lightspeed-x.js');
  const prefix = normalizeXPrefix(body.shop);
  if (!prefix) throw new HttpError(400, 'Enter the store\'s Lightspeed address, like my-shop.retail.lightspeed.app');
  if (!body.token?.trim()) throw new HttpError(400, 'Paste the personal token');
  res.json(await connectPos(r.id, { kind: 'lightspeed_x', mode: 'token', shop: prefix, secrets: { token: body.token.trim() }, locationId: body.locationId ?? null }, actorOf(req)));
});

retailer.patch('/integration/pos', async (req, res) => {
  portalOnly(req);
  const body = z.object({ locationId: opt(120), syncShipments: z.boolean().optional(), syncOrders: z.boolean().optional() }).parse(req.body ?? {});
  res.json(await setPosOptions(retailerOf(req).id, body));
});
retailer.delete('/integration/pos', async (req, res) => { portalOnly(req); res.json(await disconnectPos(retailerOf(req).id, actorOf(req))); });
retailer.post('/integration/pos/test', async (req, res) => { const t = await testPos(retailerOf(req).id); res.json({ ...t, view: await posView(retailerOf(req).id) }); });
/** Push an order again (its shipments not yet received, or the titles alone when nothing shipped). */
retailer.post('/integration/pos/sync/:number', async (req, res) => {
  const results = await syncOrderShipmentsToPos(retailerOf(req).id, String(req.params.number));
  res.json({ results, view: await posView(retailerOf(req).id) });
});

/** Where the Connect buttons send the shop: our app's authorize page, with a signed state that names the shop. */
retailer.post('/integration/pos/oauth/:kind/start', async (req, res) => {
  portalOnly(req);
  const kind = String(req.params.kind);
  const r = retailerOf(req);
  const apps = await getPosApps();
  const base = await publicBase();
  const state = jwt.sign({ kind: 'pos-oauth', sub: r.id, system: kind }, config.jwtSecret, { expiresIn: '20m' });
  if (kind === 'shopify') {
    if (!apps.shopify.clientId || !apps.shopify.clientSecret) throw new HttpError(400, 'Shopify connect is not set up yet; paste a Dev Dashboard app or an access token instead.');
    const { normalizeShopifyDomain, shopifyAuthorizeUrl } = await import('../lib/pod/pos-connect/shopify.js');
    const shop = normalizeShopifyDomain(String(req.body?.shop ?? ''));
    if (!shop) throw new HttpError(400, 'Enter the store\'s myshopify.com address');
    return res.json({ url: shopifyAuthorizeUrl(shop, apps.shopify.clientId, `${base}/api/pod/pos/oauth/shopify/callback`, state) });
  }
  if (kind === 'lightspeed_r') {
    if (!apps.lightspeedR.clientId || !apps.lightspeedR.clientSecret) throw new HttpError(400, 'Lightspeed R-Series connect is not set up yet.');
    const { lightspeedRAuthorizeUrl } = await import('../lib/pod/pos-connect/lightspeed-r.js');
    return res.json({ url: lightspeedRAuthorizeUrl(apps.lightspeedR.clientId, state) });
  }
  throw new HttpError(400, 'That system does not connect with a button');
});

const formatOf = (req: Request): PosFormat => { const f = String(req.query.format ?? 'generic'); if (!isPosFormat(f)) throw new HttpError(400, `format must be one of ${POS_FORMATS.join(', ')}`); return f; };
const sendCsv = (res: Response, name: string, csv: string) => { res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); res.setHeader('Cache-Control', 'private, no-store'); res.send(csv); };
const sinceOf = (req: Request): Date | null => {
  const v = String(req.query.since ?? '');
  if (!v) return null;
  const m = /^(\d+)d$/.exec(v);
  if (m) return new Date(Date.now() - Number(m[1]) * 86_400_000);
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) throw new HttpError(400, 'since must be a date (2026-01-31) or a number of days (30d)');
  return t;
};

/** One order as an invoice file in the POS layout. */
retailer.get('/orders/:number/invoice.csv', async (req, res) => {
  const format = formatOf(req);
  const doc = await orderDocument(retailerOf(req).id, String(req.params.number), { shippedOnly: req.query.shipped === '1' });
  sendCsv(res, posFileName('invoice', doc.number, format), invoiceCsv(doc, format));
});
/** The same, as JSON for anyone building against the API. */
retailer.get('/orders/:number/invoice', async (req, res) => { res.json({ invoice: await orderDocument(retailerOf(req).id, String(req.params.number)) }); });

/** Everything shipped to the shop since a date, one invoice per order, in one file. */
retailer.get('/exports/shipments.csv', async (req, res) => {
  const format = formatOf(req);
  const docs = await shipmentDocuments(retailerOf(req).id, sinceOf(req));
  if (!docs.length) return sendCsv(res, posFileName('shipments', 'none', format), invoiceCsv({ number: '', date: '', catalogName: '', poNumber: null, shipping: [], lines: [] }, format));
  const files = docs.map((doc) => invoiceCsv(doc, format));
  // One header, every order's rows.
  const [first, ...rest] = files;
  const body = [first!.replace(/\r\n$/, ''), ...rest.map((f) => f.replace(/^\uFEFF/, '').split('\r\n').slice(1).filter(Boolean).join('\r\n'))].filter(Boolean).join('\r\n');
  sendCsv(res, posFileName('shipments', docs[0]!.date || 'recent', format), `${body}\r\n`);
});
retailer.get('/exports/shipments', async (req, res) => { res.json({ shipments: await shipmentDocuments(retailerOf(req).id, sinceOf(req)) }); });

/** A published catalog as a pre-order file at the shop's wholesale price. */
retailer.get('/exports/catalog/:cycleId.csv', async (req, res) => {
  const format = formatOf(req);
  const { cycle, lines } = await catalogDocument(retailerOf(req), String(req.params.cycleId));
  sendCsv(res, posFileName('catalog', cycle.slug, format), catalogPosCsv({ catalogName: cycle.name, releaseDate: cycle.inStoreDate, lines }, format));
});
retailer.get('/exports/catalog/:cycleId', async (req, res) => { res.json(await catalogDocument(retailerOf(req), String(req.params.cycleId))); });

/** The store sends the shop back here after approving our app. */
router.get('/pos/oauth/:kind/callback', async (req, res) => {
  const base = await publicBase();
  const back = (msg: string, ok: boolean) => res.redirect(`${base}/retailer/integrations?pos=${ok ? 'connected' : 'failed'}&msg=${encodeURIComponent(msg)}`);
  let claims: { kind?: string; sub?: string; system?: string };
  try { claims = jwt.verify(String(req.query.state ?? ''), config.jwtSecret) as typeof claims; } catch { return back('The connect link expired; try again from the portal.', false); }
  if (claims.kind !== 'pos-oauth' || !claims.sub || claims.system !== String(req.params.kind)) return back('That connect link is not valid.', false);
  const retailerId = claims.sub;
  const apps = await getPosApps();
  const actor: Actor = { id: null, name: 'POS connect' };
  try {
    if (claims.system === 'shopify') {
      const { normalizeShopifyDomain, shopifyExchangeCode } = await import('../lib/pod/pos-connect/shopify.js');
      const shop = normalizeShopifyDomain(String(req.query.shop ?? ''));
      const code = String(req.query.code ?? '');
      if (!shop || !code) return back('Shopify did not send the store or the code back.', false);
      // Shopify signs its redirect with the app secret; a forged redirect is refused.
      const { hmac, ...rest } = req.query as Record<string, string>;
      const message = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join('&');
      const { createHmac, timingSafeEqual } = await import('node:crypto');
      const expected = createHmac('sha256', apps.shopify.clientSecret).update(message).digest('hex');
      if (!hmac || hmac.length !== expected.length || !timingSafeEqual(Buffer.from(hmac), Buffer.from(expected))) return back('The Shopify redirect could not be verified.', false);
      const token = await shopifyExchangeCode(shop, apps.shopify.clientId, apps.shopify.clientSecret, code);
      await connectPos(retailerId, { kind: 'shopify', mode: 'oauth', shop, secrets: { accessToken: token }, locationId: null }, actor);
      return back('Shopify connected.', true);
    }
    if (claims.system === 'lightspeed_r') {
      const { lightspeedRExchangeCode } = await import('../lib/pod/pos-connect/lightspeed-r.js');
      const code = String(req.query.code ?? '');
      if (!code) return back('Lightspeed did not send a code back.', false);
      const t = await lightspeedRExchangeCode(apps.lightspeedR.clientId, apps.lightspeedR.clientSecret, code);
      await connectPos(retailerId, { kind: 'lightspeed_r', mode: 'oauth', shop: t.accountId, secrets: { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: new Date(Date.now() + (t.expiresIn - 30) * 1000).toISOString() }, locationId: null }, actor);
      return back('Lightspeed connected.', true);
    }
    return back('Unknown system.', false);
  } catch (e: any) { return back(e?.message ?? 'Could not connect.', false); }
});

router.use('/retailer', retailer);

export default router;
