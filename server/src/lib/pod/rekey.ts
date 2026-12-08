/**
 * Keeps catalog ids on the naming convention, SERIESCODE-last5(UPC), when a
 * book is renamed. The series code is made from the title, so a new title
 * means a new code, and every catalog id built on the old code follows.
 */
import { prisma } from '../../db.js';
import { baseSeriesCode, deriveCatalogKey, uniqueCatalogKey, upcTail } from './catalog.js';
import { recordPodEvent, type Actor } from './events.js';

/**
 * Brings every book of this listing's series (same publisher, same name) onto
 * one series code that matches the name, and rebuilds their catalog ids.
 * Returns the ids that changed, as "old → new".
 */
export async function rekeySeries(listingId: string, actor: Actor): Promise<string[]> {
  const l = await prisma.listing.findUnique({ where: { id: listingId }, select: { partnerId: true, title: true, seriesName: true } });
  if (!l) return [];
  const name = (l.seriesName || l.title).trim();
  const members = await prisma.listing.findMany({
    where: { partnerId: l.partnerId, status: { not: 'ARCHIVED' }, OR: [{ seriesName: { equals: name, mode: 'insensitive' } }, { seriesName: null, title: { equals: name, mode: 'insensitive' } }, { id: listingId }] },
    orderBy: { createdAt: 'asc' }, select: { id: true, seriesCode: true, catalogKey: true, upc: true, title: true, barcode: { select: { code: true } } },
  });
  const base = baseSeriesCode(name);
  // a code the series already has that fits its name is kept; otherwise the first free one
  const fits = (c: string | null) => Boolean(c) && new RegExp(`^${base}\\d*$`).test(c!);
  let code = members.find((m) => fits(m.seriesCode))?.seriesCode ?? null;
  const ids = members.map((m) => m.id);
  for (let i = 1; !code && i < 500; i++) {
    const tryCode = i === 1 ? base : `${base}${i}`;
    if (!(await prisma.listing.findFirst({ where: { seriesCode: tryCode, id: { notIn: ids } }, select: { id: true } }))) code = tryCode;
  }
  if (!code) return [];
  const changed: string[] = [];
  for (const m of members) {
    const upc = m.barcode?.code ?? m.upc;
    // with no usable UPC the id keeps the ending it has, under the new code
    const wanted = upcTail(upc) ? deriveCatalogKey({ seriesCode: code, upc, title: m.title }) : `${code}-${m.catalogKey.split('-').slice(1).join('-') || Date.now().toString(36).slice(-5).toUpperCase()}`;
    const data: { seriesCode?: string; catalogKey?: string } = {};
    if (m.seriesCode !== code) data.seriesCode = code;
    if (wanted !== m.catalogKey && !new RegExp(`^${wanted}-\\d+$`).test(m.catalogKey)) data.catalogKey = await uniqueCatalogKey(wanted, m.id);
    if (!Object.keys(data).length) continue;
    await prisma.listing.update({ where: { id: m.id }, data });
    if (data.catalogKey) {
      changed.push(`${m.catalogKey} → ${data.catalogKey}`);
      await recordPodEvent('listing', m.id, 'catalog-id', `Catalog id ${m.catalogKey} → ${data.catalogKey}`, actor);
    }
  }
  return changed;
}
