/**
 * /api/admin/accounting (permission: accounting). Read-only reports plus the
 * two things staff set here: which manager a comic shop belongs to, and the
 * commission actually paid out to a manager.
 *
 *   GET  /overview?from&to            the totals at the top of the page
 *   GET  /payments?from&to&source     money received (add .csv for a spreadsheet)
 *   GET  /receivables                 wholesale invoices not paid yet
 *   GET  /publishers                  each publisher: sales, deductions, paid, owed (.csv too)
 *   GET  /managers?from&to            each manager: shops, earned, paid, balance
 *   GET  /managers/:id?from&to        one manager: their shops, the orders behind the figure, payouts (.csv too)
 *   GET  /shops                       every shop and its manager; GET /people: who can be a manager
 *   PUT  /shops/:id/manager           assign a shop { managerId | null }
 *   PUT  /rotation                    the managers who take turns getting self-signed-up shops { managerIds }
 *   PUT  /default-manager             who earns on shops with no manager { managerId | null }
 *   POST /managers/:id/payouts        record commission paid; DELETE /payouts/:id undoes one
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { commissionLines, getDefaultManagerId, getRotation, managerSummary, nextInRotation, overview, paymentsReceived, publisherBalances, receivables, setDefaultManagerId, setRotation, type Range } from '../../lib/accounting.js';

const router = Router();

function rangeOf(req: Request): Range {
  const d = (v: unknown, end: boolean) => {
    const s = String(v ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const x = new Date(`${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);
    return Number.isNaN(x.getTime()) ? null : x;
  };
  return { from: d(req.query.from, false), to: d(req.query.to, true) };
}

const usd = (c: number) => (c / 100).toFixed(2);
const day = (d: Date) => d.toISOString().slice(0, 10);
function csv(res: Response, name: string, header: string[], rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send([header, ...rows].map((r) => r.map(cell).join(',')).join('\n'));
}

router.get('/overview', async (req, res) => { res.json({ overview: await overview(rangeOf(req)) }); });

router.get('/payments', async (req, res) => { res.json({ payments: await paymentsReceived(rangeOf(req), String(req.query.source ?? '') || null) }); });
router.get('/payments.csv', async (req, res) => {
  const rows = await paymentsReceived(rangeOf(req), String(req.query.source ?? '') || null);
  csv(res, 'comic-bistro-payments.csv', ['Date', 'Order', 'Type', 'Paid by', 'Method', 'Reference', 'Amount', 'Books', 'Shipping', 'Tax'], rows.map((p) => [day(p.receivedAt), p.orderNumber, p.sourceLabel, p.payer, p.method, p.reference, usd(p.amountCents), usd(p.booksCents), usd(p.shippingCents), usd(p.taxCents)]));
});

router.get('/receivables', async (_req, res) => { res.json({ receivables: await receivables() }); });

router.get('/publishers', async (_req, res) => { res.json({ publishers: await publisherBalances() }); });
router.get('/publishers.csv', async (_req, res) => {
  const rows = await publisherBalances();
  csv(res, 'comic-bistro-publishers.csv', ['Publisher', 'Wholesale sales', 'Commission', 'Printing', 'Credits and adjustments', 'Paid out', 'Due now (issued statements)', 'Accrued, not on a statement', 'Total owed'], rows.map((p) => [p.name, usd(p.salesCents), usd(p.commissionCents), usd(p.printingCents), usd(p.otherCents), usd(p.paidCents), usd(p.dueNowCents), usd(p.accruedCents), usd(p.owedCents)]));
});

router.get('/managers', async (req, res) => { res.json({ managers: await managerSummary(rangeOf(req)), defaultManagerId: await getDefaultManagerId() }); });

async function managerDetail(id: string, range: Range) {
  const fallback = await getDefaultManagerId();
  const [user, paid, pending, payouts, shops] = await Promise.all([
    prisma.user.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, email: true, role: true } }),
    commissionLines({ paid: true, range }),
    commissionLines({ paid: false }),
    prisma.managerPayout.findMany({ where: { managerId: id }, orderBy: { paidAt: 'desc' } }),
    prisma.retailer.findMany({ where: { status: { not: 'ARCHIVED' }, OR: [{ managerId: id }, ...(fallback === id ? [{ managerId: null }] : [])] }, select: { id: true, name: true, status: true, managerId: true }, orderBy: { name: 'asc' } }),
  ]);
  if (!user) throw new HttpError(404, 'Manager not found');
  const lines = paid.filter((l) => l.managerId === id);
  const open = pending.filter((l) => l.managerId === id);
  const byShop = shops.map((s) => {
    const mine = lines.filter((l) => l.retailerId === s.id);
    return { ...s, viaDefault: s.managerId === null, orders: mine.length, booksCents: mine.reduce((n, l) => n + l.booksCents, 0), commissionCents: mine.reduce((n, l) => n + l.commissionCents, 0), pendingCents: open.filter((l) => l.retailerId === s.id).reduce((n, l) => n + l.commissionCents, 0) };
  });
  return { user, lines, pending: open, payouts, shops: byShop };
}

router.get('/managers/:id', async (req, res) => { res.json(await managerDetail(String(req.params.id), rangeOf(req))); });
router.get('/managers/:id/commission.csv', async (req, res) => {
  const d = await managerDetail(String(req.params.id), rangeOf(req));
  csv(res, `commission-${d.user.email.split('@')[0]}.csv`, ['Paid on', 'Order', 'Comic shop', 'Books (commissionable)', 'Books (exempt publishers)', 'Commission'], d.lines.map((l) => [day(l.paidAt), l.orderNumber, l.retailer, usd(l.booksCents), usd(l.exemptBooksCents), usd(l.commissionCents)]));
});

router.get('/shops', async (_req, res) => {
  const [shops, fallback] = await Promise.all([
    prisma.retailer.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, contactEmail: true, managerId: true, managerSource: true, createdAt: true } }),
    getDefaultManagerId(),
  ]);
  res.json({ shops, defaultManagerId: fallback, rotation: await getRotation(), next: await nextInRotation() });
});

/** Who can be a manager: staff and admin accounts. */
router.get('/people', async (_req, res) => {
  const people = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'STAFF'] }, active: true }, orderBy: [{ firstName: 'asc' }, { email: 'asc' }], select: { id: true, firstName: true, lastName: true, email: true, role: true } });
  res.json({ people });
});

const managerId = z.object({ managerId: z.string().min(1).max(40).nullable() });
async function assertManager(id: string | null) {
  if (!id) return;
  const u = await prisma.user.findUnique({ where: { id }, select: { role: true, active: true } });
  if (!u || !u.active || u.role === 'CUSTOMER') throw new HttpError(400, 'A manager must be an active staff or admin account. Create one under Users & access first.');
}

router.put('/shops/:id/manager', async (req, res) => {
  const body = managerId.parse(req.body);
  await assertManager(body.managerId);
  const shop = await prisma.retailer.update({ where: { id: String(req.params.id) }, data: { managerId: body.managerId, managerSource: body.managerId ? 'manual' : null }, select: { id: true, name: true, managerId: true } });
  res.json({ shop });
});

/** The managers who take turns receiving shops that sign up on their own, in order. */
router.put('/rotation', async (req, res) => {
  const body = z.object({ managerIds: z.array(z.string().min(1).max(40)).max(50) }).parse(req.body);
  for (const id of body.managerIds) await assertManager(id);
  await setRotation(body.managerIds);
  res.json({ rotation: await getRotation(), next: await nextInRotation() });
});

router.put('/default-manager', async (req, res) => {
  const body = managerId.parse(req.body);
  await assertManager(body.managerId);
  await setDefaultManagerId(body.managerId);
  res.json({ defaultManagerId: body.managerId });
});

router.post('/managers/:id/payouts', async (req, res) => {
  const body = z.object({ amount: z.coerce.number().positive().max(10_000_000), paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), method: z.string().trim().max(60).optional(), reference: z.string().trim().max(120).optional(), note: z.string().trim().max(500).optional() }).parse(req.body);
  const id = String(req.params.id);
  await assertManager(id);
  const payout = await prisma.managerPayout.create({ data: { managerId: id, amountCents: Math.round(body.amount * 100), paidAt: body.paidAt ? new Date(`${body.paidAt}T12:00:00Z`) : new Date(), method: body.method || null, reference: body.reference || null, note: body.note || null, createdBy: req.session?.email ?? null } });
  res.status(201).json({ payout });
});

router.delete('/payouts/:id', async (req, res) => {
  await prisma.managerPayout.delete({ where: { id: String(req.params.id) } });
  res.json({ ok: true });
});

export default router;
