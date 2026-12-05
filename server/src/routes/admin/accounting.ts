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
import { commissionLines, getCardFeeRate, getDefaultManagerId, getRotation, managerSummary, nextInRotation, overview, paymentsReceived, publisherBalances, reassignShopsOf, receivables, setCardFeeRate, setDefaultManagerId, setRotation, type Range } from '../../lib/accounting.js';
import { randomBytes } from 'node:crypto';
import { closeMonth, lastMonth, listStatements, payStatement, reopenStatementOfPayout, statementsDue } from '../../lib/manager-statements.js';
import { getBookSchedule, setBookSchedule } from '../../lib/book-terms.js';
import { hashPassword } from '../../lib/password.js';
import { sendActivationEmail } from '../../lib/email-verification.js';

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

router.get('/overview', async (req, res) => { res.json({ overview: await overview(rangeOf(req)), statements: await statementsDue() }); });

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

export async function managerDetail(id: string, range: Range) {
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
  await reopenStatementOfPayout(String(req.params.id));
  await prisma.managerPayout.delete({ where: { id: String(req.params.id) } });
  res.json({ ok: true });
});

/**
 * Add a manager in one step: a staff account (invited by email to choose a
 * password), put at the end of the rotation. Admins only, since it creates an
 * account. An existing staff or admin account is simply added to the rotation.
 */
router.post('/managers', async (req, res) => {
  if (req.session?.role !== 'ADMIN') throw new HttpError(403, 'Only an admin can add a manager, because it creates a staff account.');
  const body = z.object({ email: z.string().trim().toLowerCase().email(), firstName: z.string().trim().max(100).optional(), lastName: z.string().trim().max(100).optional() }).parse(req.body);
  let user = await prisma.user.findUnique({ where: { email: body.email } });
  let invited = false; let inviteError: string | null = null;
  if (user && user.role === 'CUSTOMER') throw new HttpError(409, 'That email belongs to a customer, publisher or shop account. A manager needs a staff account: use a different email, or change the account\'s role under Users & access.');
  if (user && !user.active) throw new HttpError(409, 'That account is disabled. Enable it under Users & access first.');
  if (!user) {
    user = await prisma.user.create({ data: { email: body.email, firstName: body.firstName || null, lastName: body.lastName || null, role: 'STAFF', permissions: ['pod'], passwordHash: await hashPassword(randomBytes(24).toString('base64url')), passwordSetAt: null, createdBy: req.session?.email ?? null } });
    await prisma.userEvent.create({ data: { userId: user.id, actorEmail: req.session?.email ?? null, action: 'created', details: { as: 'manager' } } }).catch(() => undefined);
    const mail = await sendActivationEmail(user);
    invited = mail.sent; inviteError = mail.sent ? null : mail.error ?? 'not sent';
  }
  const rotation = await getRotation();
  if (!rotation.includes(user.id)) await setRotation([...rotation, user.id]);
  res.status(201).json({ manager: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName }, created: invited || inviteError !== null, invited, inviteError, rotation: await getRotation() });
});

/** A manager is leaving: take them out of the rotation and deal their shops to the others in turn. */
router.post('/managers/:id/reassign', async (req, res) => {
  const out = await reassignShopsOf(String(req.params.id));
  if (out.moved === 0 && (await getRotation()).length === 0) throw new HttpError(400, 'There is no other manager in the rotation to give the shops to. Add one first.');
  res.json(out);
});

router.get('/card-fee', async (_req, res) => { res.json({ rate: await getCardFeeRate() }); });
router.put('/card-fee', async (req, res) => {
  const body = z.object({ percent: z.coerce.number().min(0).max(20), fixed: z.coerce.number().min(0).max(10) }).parse(req.body);
  await setCardFeeRate({ bps: Math.round(body.percent * 100), fixedCents: Math.round(body.fixed * 100) });
  res.json({ rate: await getCardFeeRate() });
});

// ---- Monthly statements (agreement 5.4) ----------------------------------

const fail = (e: unknown): never => { throw new HttpError(400, e instanceof Error ? e.message : 'That did not work'); };

router.get('/statements', async (req, res) => {
  const managerId = String(req.query.managerId ?? '') || undefined;
  res.json({ statements: await listStatements(managerId), due: await statementsDue(), lastMonth: lastMonth() });
});

/** Close a month by hand (the hourly job closes last month on its own). */
router.post('/statements/close', async (req, res) => {
  const body = z.object({ period: z.string().regex(/^\d{4}-\d{2}$/).optional(), notify: z.boolean().optional() }).parse(req.body ?? {});
  const result = await closeMonth(body.period ?? lastMonth(), { notify: body.notify !== false }).catch(fail);
  res.json({ result });
});

router.post('/statements/:id/pay', async (req, res) => {
  const body = z.object({ paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), method: z.string().trim().max(60).optional(), reference: z.string().trim().max(120).optional(), note: z.string().trim().max(500).optional() }).parse(req.body ?? {});
  const result = await payStatement(String(req.params.id), { paidAt: body.paidAt ? new Date(`${body.paidAt}T18:00:00Z`) : undefined, method: body.method, reference: body.reference, note: body.note, by: req.session?.email ?? null }).catch(fail);
  res.json(result);
});

// ---- Trades and hardcovers through Critical Blast (agreement 6.2) --------

router.get('/book-schedule', async (req, res) => {
  const lines = (await commissionLines({ paid: true, range: rangeOf(req) })).filter((l) => l.criticalBlastCents > 0 || l.tradeBooksCents > 0);
  const pending = (await commissionLines({ paid: false })).reduce((n, l) => n + l.criticalBlastCents, 0);
  res.json({ schedule: await getBookSchedule(), lines, earnedCents: lines.reduce((n, l) => n + l.criticalBlastCents, 0), booksCents: lines.reduce((n, l) => n + l.tradeBooksCents, 0), pendingCents: pending });
});
router.get('/book-schedule.csv', async (req, res) => {
  const lines = (await commissionLines({ paid: true, range: rangeOf(req) })).filter((l) => l.criticalBlastCents > 0);
  csv(res, 'critical-blast-trades-hardcovers.csv', ['Paid on', 'Order', 'Comic shop', 'Trades and hardcovers', 'Critical Blast share'], lines.map((l) => [day(l.paidAt), l.orderNumber, l.retailer, usd(l.tradeBooksCents), usd(l.criticalBlastCents)]));
});
/** The schedule's terms change what publishers are charged, so only an admin sets them. */
router.put('/book-schedule', async (req, res) => {
  if (req.session?.role !== 'ADMIN') throw new HttpError(403, 'Only an admin can change the trade and hardcover terms.');
  const body = z.object({ active: z.boolean(), criticalBlastPercent: z.coerce.number().min(0).max(99), distributionCharge: z.boolean(), note: z.string().trim().max(500).default('') }).parse(req.body);
  res.json({ schedule: await setBookSchedule({ active: body.active, criticalBlastBps: Math.round(body.criticalBlastPercent * 100), distributionCharge: body.distributionCharge, note: body.note }, req.session?.email ?? null) });
});

export default router;
