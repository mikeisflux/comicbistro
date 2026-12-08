/**
 * /api/admin/pod/catalog-export — turns a catalog cycle into a print-ready
 * order catalog (lib/pod/catalog-pdf). Building one takes a while when there
 * are many covers to collect, so it runs as a job: start it, ask how it is
 * getting on, download the result.
 */
import { Router } from 'express';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { actorOf, recordPodEvent } from '../../lib/pod/events.js';
import { buildCatalogPdf, DEFAULT_OPTIONS, INCLUDED } from '../../lib/pod/catalog-pdf/index.js';

const router = Router();

interface Job {
  id: string; cycleId: string; cycleName: string; state: 'working' | 'done' | 'failed';
  step: string; done: number; total: number; error?: string;
  file?: string; name?: string; pages?: number; titles?: number; publishers?: number; missingCovers?: number; bytes?: number;
  print: boolean; startedAt: number; finishedAt?: number;
}
const jobs = new Map<string, Job>();
const DIR = path.join(os.tmpdir(), 'comicbistro-catalog-export');
const KEEP_MS = 6 * 60 * 60 * 1000;

async function sweep(): Promise<void> {
  for (const [id, j] of jobs) {
    if (Date.now() - (j.finishedAt ?? j.startedAt) < KEEP_MS) continue;
    if (j.file) await fsp.unlink(j.file).catch(() => undefined);
    jobs.delete(id);
  }
}
const view = (j: Job) => ({ id: j.id, cycleId: j.cycleId, cycleName: j.cycleName, state: j.state, step: j.step, done: j.done, total: j.total, error: j.error, name: j.name, pages: j.pages, titles: j.titles, publishers: j.publishers, missingCovers: j.missingCovers, bytes: j.bytes, print: j.print, startedAt: j.startedAt, finishedAt: j.finishedAt });

/** The cycles to choose from, with how many books each would put in the catalog. */
router.get('/', async (_req, res) => {
  const cycles = await prisma.catalogCycle.findMany({ orderBy: { catalogDate: 'desc' }, take: 24 });
  const counts = await prisma.listing.groupBy({ by: ['cycleId', 'status'], where: { cycleId: { in: cycles.map((c) => c.id) }, status: { in: INCLUDED.accepted as never[] } }, _count: { _all: true } });
  const pubs = await prisma.listing.groupBy({ by: ['cycleId', 'partnerId'], where: { cycleId: { in: cycles.map((c) => c.id) }, status: { in: INCLUDED.accepted as never[] } } });
  const n = (id: string, statuses: string[]) => counts.filter((r) => r.cycleId === id && statuses.includes(String(r.status))).reduce((s, r) => s + r._count._all, 0);
  await sweep();
  res.json({
    cycles: cycles.map((c) => ({ id: c.id, name: c.name, status: c.status, catalogDate: c.catalogDate, focDate: c.focDate, inStoreDate: c.inStoreDate, coverUrl: c.catalogCoverUrl, live: n(c.id, INCLUDED.live), accepted: n(c.id, INCLUDED.accepted), publishers: pubs.filter((p) => p.cycleId === c.id).length })),
    jobs: [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 8).map(view),
    defaults: DEFAULT_OPTIONS,
  });
});

const startSchema = z.object({
  cycleId: z.string().min(1),
  size: z.enum(['letter', 'comic']).default(DEFAULT_OPTIONS.size),
  print: z.boolean().default(DEFAULT_OPTIONS.print),
  include: z.enum(['live', 'accepted']).default(DEFAULT_OPTIONS.include),
  spotlights: z.boolean().default(DEFAULT_OPTIONS.spotlights),
  orderForm: z.boolean().default(DEFAULT_OPTIONS.orderForm),
  roundToFour: z.boolean().default(DEFAULT_OPTIONS.roundToFour),
  plainCoverArt: z.boolean().default(DEFAULT_OPTIONS.plainCoverArt),
  issueLabel: z.string().trim().max(40).default(''),
});

router.post('/', async (req, res) => {
  const opts = startSchema.parse(req.body ?? {});
  const cycle = await prisma.catalogCycle.findUnique({ where: { id: opts.cycleId } });
  if (!cycle) throw new HttpError(404, 'Catalog cycle not found');
  if ([...jobs.values()].some((j) => j.state === 'working')) throw new HttpError(409, 'A catalog is already being built. Wait for it to finish, then start the next one.');
  await sweep();
  const job: Job = { id: crypto.randomBytes(9).toString('hex'), cycleId: cycle.id, cycleName: opts.issueLabel || cycle.name, state: 'working', step: 'Starting', done: 0, total: 0, print: opts.print, startedAt: Date.now() };
  jobs.set(job.id, job);
  const actor = actorOf(req);
  void (async () => {
    try {
      const r = await buildCatalogPdf(cycle.id, opts, (done, total, step) => { job.done = done; job.total = total; job.step = step; });
      await fsp.mkdir(DIR, { recursive: true });
      job.file = path.join(DIR, `${job.id}.pdf`);
      await fsp.writeFile(job.file, r.pdf);
      Object.assign(job, { name: r.name, pages: r.pages, titles: r.titles, publishers: r.publishers, missingCovers: r.missingCovers, bytes: r.pdf.length, state: 'done', step: 'Ready', finishedAt: Date.now() });
      await recordPodEvent('cycle', cycle.id, 'catalog-export', `Catalog exported: ${r.pages} pages, ${r.titles} books (${opts.print ? 'print' : 'screen'} version)`, actor).catch(() => undefined);
    } catch (e) {
      Object.assign(job, { state: 'failed', step: 'Failed', error: e instanceof Error ? e.message : 'The catalog could not be built', finishedAt: Date.now() });
      console.error('[catalog-export]', e);
    }
  })();
  res.status(202).json({ job: view(job) });
});

router.get('/jobs/:id', (req, res) => {
  const j = jobs.get(String(req.params.id));
  if (!j) throw new HttpError(404, 'That export is no longer kept. Build it again.');
  res.json({ job: view(j) });
});

router.get('/jobs/:id/file', async (req, res) => {
  const j = jobs.get(String(req.params.id));
  if (!j || j.state !== 'done' || !j.file) throw new HttpError(404, 'That export is no longer kept. Build it again.');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.view ? 'inline' : 'attachment'}; filename="${j.name ?? 'catalog.pdf'}"`);
  res.send(await fsp.readFile(j.file));
});

/** Makes a finished export the catalog shops download from the cycle. */
router.post('/jobs/:id/attach', async (req, res) => {
  const j = jobs.get(String(req.params.id));
  if (!j || j.state !== 'done' || !j.file) throw new HttpError(404, 'That export is no longer kept. Build it again.');
  const { publishUpload, UPLOADS_DIR } = await import('../../lib/storage.js');
  const filename = `${crypto.randomBytes(12).toString('hex')}.pdf`;
  const dest = path.join(UPLOADS_DIR, 'pod', filename);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(j.file, dest);
  const stored = await publishUpload({ subdir: 'pod', filename, localPath: dest, contentType: 'application/pdf', originalName: j.name, gated: true });
  await prisma.mediaFile.create({ data: { filename, originalName: j.name ?? filename, mimeType: 'application/pdf', size: j.bytes ?? 0, url: stored.url, folder: '/pod/catalogs', tags: ['pod-catalog', `cycle:${j.cycleId}`, 'kind:pdf'], uploaderId: req.session?.sub } });
  await prisma.catalogCycle.update({ where: { id: j.cycleId }, data: { catalogPdfUrl: stored.url } });
  await recordPodEvent('cycle', j.cycleId, 'catalog-file', `Exported catalog set as the catalog PDF: ${j.name}`, actorOf(req));
  res.json({ ok: true });
});

export default router;
