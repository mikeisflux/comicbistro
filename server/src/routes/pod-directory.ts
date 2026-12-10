/**
 * The public directory: every active publisher and every active comic shop,
 * by name. Only what belongs on a public tile leaves here: the name, the
 * logo, the website, and for a shop its city and state.
 */
import { Router } from 'express';
import { prisma } from '../db.js';

const router = Router();
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });
const cache = (res: { setHeader: (k: string, v: string) => void }) => res.setHeader('Cache-Control', 'public, max-age=300');

router.get('/publishers', async (_req, res) => {
  const rows = await prisma.partner.findMany({ where: { status: 'ACTIVE' }, select: { name: true, slug: true, website: true, logo: { select: { url: true } } } });
  cache(res);
  res.json({ publishers: rows.sort(byName).map((p) => ({ name: p.name, slug: p.slug, website: p.website, logoUrl: p.logo?.url ?? null })) });
});

router.get('/shops', async (_req, res) => {
  const rows = await prisma.retailer.findMany({ where: { status: 'ACTIVE' }, select: { name: true, slug: true, website: true, address: true, logo: { select: { url: true } } } });
  cache(res);
  res.json({
    shops: rows.sort(byName).map((r) => {
      const a = (r.address ?? {}) as { city?: string; region?: string };
      return { name: r.name, slug: r.slug, website: r.website, logoUrl: r.logo?.url ?? null, place: [a.city, a.region].filter(Boolean).join(', ') || null };
    }),
  });
});

export default router;
