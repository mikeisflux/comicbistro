/**
 * /api/admin/sentinel: the bug list for staff (settings permission).
 *   GET    /            open (or ?state=resolved|all) reports, newest activity first, with counts
 *   GET    /:id         one report in full
 *   POST   /:id/resolve mark fixed (it reopens by itself if it happens again)
 *   POST   /:id/reopen
 *   DELETE /:id
 *   POST   /clear       delete every resolved report
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';

const router = Router();

router.get('/', async (req, res) => {
  const state = String(req.query.state ?? 'open');
  const where = state === 'all' ? {} : state === 'resolved' ? { resolvedAt: { not: null } } : { resolvedAt: null };
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [reports, open, resolved, today] = await Promise.all([
    prisma.errorReport.findMany({ where, orderBy: { lastSeenAt: 'desc' }, take: 200 }),
    prisma.errorReport.count({ where: { resolvedAt: null } }),
    prisma.errorReport.count({ where: { resolvedAt: { not: null } } }),
    prisma.errorReport.count({ where: { resolvedAt: null, lastSeenAt: { gte: dayAgo } } }),
  ]);
  res.json({ reports, counts: { open, resolved, today } });
});

router.get('/:id', async (req, res) => {
  const report = await prisma.errorReport.findUnique({ where: { id: String(req.params.id) } });
  if (!report) throw new HttpError(404, 'Report not found');
  res.json({ report });
});

router.post('/clear', async (_req, res) => {
  const r = await prisma.errorReport.deleteMany({ where: { resolvedAt: { not: null } } });
  res.json({ deleted: r.count });
});

router.post('/:id/resolve', async (req, res) => {
  const body = z.object({ note: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
  const report = await prisma.errorReport.update({ where: { id: String(req.params.id) }, data: { resolvedAt: new Date(), resolvedBy: req.session?.email ?? 'staff', ...(body.note ? { note: body.note } : {}) } });
  res.json({ report });
});

router.post('/:id/reopen', async (req, res) => {
  const report = await prisma.errorReport.update({ where: { id: String(req.params.id) }, data: { resolvedAt: null, resolvedBy: null } });
  res.json({ report });
});

router.delete('/:id', async (req, res) => {
  await prisma.errorReport.delete({ where: { id: String(req.params.id) } });
  res.json({ ok: true });
});

export default router;
