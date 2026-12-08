/**
 * Catalog export: everything offered in a catalog cycle, laid out as a
 * print-ready order catalog (lib/pod/catalog-pdf/*).
 *
 * Print version: trim size plus 0.125 in bleed on every side, crop marks,
 * TrimBox and BleedBox set, CMYK inks for everything the export draws, the
 * site's typefaces embedded. Cover pictures are placed as uploaded (RGB);
 * the printer's workflow converts them, which is the normal arrangement.
 * Screen version: the same pages at trim size with no marks, for emailing.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../../../db.js';
import { getPodSettings } from '../settings.js';
import { newDoc, SIZES, type PageSpec } from './kit.js';
import { loadPicture } from './images.js';
import { listingPages, type Ctx, type Title } from './listings.js';
import { backCover, contentsPage, fillContents, frontCover, howToOrder, notesPage, orderForm } from './pages.js';

export interface CatalogPdfOptions {
  size: 'letter' | 'comic';
  /** Bleed, crop marks and page boxes for a print shop. Off gives a screen copy at trim size. */
  print: boolean;
  /** Which books: only those already live, or everything accepted for the cycle. */
  include: 'live' | 'accepted';
  /** A spotlight for each publisher's lead book. Off packs more books to a page. */
  spotlights: boolean;
  orderForm: boolean;
  /** Pad to a multiple of four pages, as saddle stitching needs. */
  roundToFour: boolean;
  /** Print the uploaded cover art untouched, with no masthead or dates over it. */
  plainCoverArt: boolean;
  /** What the cover calls this edition, such as "January 2027". Empty uses the cycle's name. */
  issueLabel?: string;
}
export const DEFAULT_OPTIONS: CatalogPdfOptions = { size: 'letter', print: true, include: 'accepted', spotlights: true, orderForm: true, roundToFour: true, plainCoverArt: false };

export const INCLUDED: Record<CatalogPdfOptions['include'], string[]> = { live: ['LIVE'], accepted: ['LIVE', 'SCHEDULED', 'APPROVED'] };

async function mascotPng(): Promise<Buffer | null> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const rel of ['../../../../../web/dist/brand/mascot-head.png', '../../../../../web/public/brand/mascot-head.png']) {
    try { return await fs.readFile(path.resolve(here, rel)); } catch { /* try the next place */ }
  }
  return null;
}

/** Main covers before variants, in series and issue order. */
function inOrder(a: Title, b: Title): number {
  return a.title.localeCompare(b.title) || (Number(a.issue) || 0) - (Number(b.issue) || 0) || String(a.issue ?? '').localeCompare(String(b.issue ?? '')) || Number(a.variant) - Number(b.variant) || (a.cover ?? '').localeCompare(b.cover ?? '');
}

export async function buildCatalogPdf(cycleId: string, options: CatalogPdfOptions, onProgress?: (done: number, total: number, step: string) => void): Promise<{ pdf: Buffer; pages: number; titles: number; publishers: number; missingCovers: number; name: string }> {
  const cycle = await prisma.catalogCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) throw new Error('Catalog cycle not found');
  const rows = await prisma.listing.findMany({
    where: { cycleId, status: { in: INCLUDED[options.include] as never[] } },
    include: { partner: { select: { id: true, name: true } }, coverImage: { select: { url: true } }, barcode: { select: { code: true } } },
  });
  const titles: Title[] = [];
  let missing = 0;
  for (let i = 0; i < rows.length; i++) {
    const l = rows[i]!;
    onProgress?.(i, rows.length, 'Collecting covers');
    const pic = await loadPicture(l.coverImage?.url);
    if (!pic) missing++;
    titles.push({
      id: l.id, code: l.catalogKey, title: l.title, issue: l.issueNumber, cover: l.coverDescription && !/^main( cover)?$/i.test(l.coverDescription.trim()) ? l.coverDescription : null,
      variant: Boolean(l.coverDescription && !/^main( cover)?$/i.test(l.coverDescription.trim())),
      publisher: l.partner.name, publisherId: l.partner.id, format: l.format, pages: l.pageCount, color: l.interiorColor, rating: l.ageRating,
      synopsis: l.synopsis ?? '', description: l.description ?? '', writer: l.writer, artist: l.artist, coverArtist: l.coverArtist,
      msrpCents: l.msrpCents, upc: l.barcode?.code ?? l.upc, incentive: l.incentiveRatio, pic,
    });
  }
  const byPub = new Map<string, Title[]>();
  for (const t of titles) byPub.set(t.publisher, [...(byPub.get(t.publisher) ?? []), t]);
  const groups = [...byPub.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([publisher, ts]) => ({ publisher, titles: ts.sort(inOrder) }));
  const ordered = groups.flatMap((g) => g.titles);

  const size = SIZES[options.size] ?? SIZES.letter!;
  const spec: PageSpec = { w: size.w, h: size.h, print: options.print };
  const doc = newDoc(spec, `Comic Bistro order catalog: ${cycle.name}`);
  const chunks: Buffer[] = [];
  doc.on('data', (b: Buffer) => chunks.push(b));
  const finished = new Promise<void>((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });

  const c: Ctx = { doc, spec, cycle: { ...cycle, name: options.issueLabel?.trim() || cycle.name }, m: size.w > 500 ? 38 : 30, top: 46, bottom: 44, pageNo: 0, compact: !options.spotlights };
  onProgress?.(rows.length, rows.length, 'Laying out pages');
  const settings = await getPodSettings();
  const art = await loadPicture(cycle.catalogCoverUrl);
  // the cover leads with first issues and main covers, the books a shop looks for first
  const coverPicks = [...ordered].sort((a, b) => Number(Boolean(b.pic)) - Number(Boolean(a.pic)) || Number(a.variant) - Number(b.variant) || Number(/^0*1$/.test(b.issue ?? '')) - Number(/^0*1$/.test(a.issue ?? '')));
  frontCover(c, art, options.plainCoverArt, coverPicks, groups.length);
  howToOrder(c, settings.tiers.map((t) => ({ name: t.name, minCents: t.minCents, discountBps: t.discountBps })));
  const contentsNo = contentsPage(c); const contentsIndex = contentsNo - 1;
  const starts = groups.length ? listingPages(c, groups) : new Map<string, number>();
  const extras: { label: string; page: number }[] = [];
  if (options.orderForm && ordered.length) extras.push({ label: 'ORDER FORM', page: orderForm(c, ordered) });
  // inside pages so far, plus the back cover, rounded up to a multiple of four
  if (options.roundToFour) while ((c.pageNo + 1) % 4 !== 0) notesPage(c);
  backCover(c, await mascotPng());
  fillContents(c, contentsIndex, contentsNo, groups.map((g) => ({ publisher: g.publisher, count: g.titles.length, page: starts.get(g.publisher) ?? 0, lead: g.titles[0] })), extras);
  doc.end();
  await finished;
  return { pdf: Buffer.concat(chunks), pages: c.pageNo, titles: ordered.length, publishers: groups.length, missingCovers: missing, name: `comic-bistro-catalog-${cycle.slug}${options.print ? '-print' : ''}.pdf` };
}
