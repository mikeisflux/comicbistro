/**
 * One issue, several covers. Each cover is its own listing (own picture,
 * UPC, catalog id and price, ordered on its own), but to the publisher it is
 * one book: the story details and the interior pages are entered once and
 * every cover of the issue carries them.
 */
import { prisma } from '../../db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { LISTING_STATUS_LABELS, PARTNER_EDITABLE, otherCoversWhere, type ListingStatusKey } from './catalog.js';

/** What every cover of an issue has in common. Cover name, UPC, price, cover artist and incentive are each cover's own. */
export const SHARED_FIELDS = ['title', 'seriesName', 'seriesCode', 'issueNumber', 'format', 'seriesType', 'frequency', 'language', 'ageRating', 'pageCount', 'trimWidthIn', 'trimHeightIn', 'interiorColor', 'weightOz', 'description', 'synopsis', 'writer', 'artist', 'genres', 'fulfillment'] as const;

type Sibling = Parameters<typeof otherCoversWhere>[0];

/** The other covers of this issue that the publisher can still change. Call before the listing itself is changed. */
export async function editableSiblingIds(l: Sibling): Promise<string[]> {
  const rows = await prisma.listing.findMany({ where: { ...otherCoversWhere(l), status: { in: [...PARTNER_EDITABLE] as never[] } }, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Carries a change to the shared details over to the other covers. Returns how many were updated. */
export async function syncShared(siblingIds: string[], changed: Record<string, unknown>): Promise<number> {
  if (!siblingIds.length) return 0;
  const data: Record<string, unknown> = {};
  for (const k of SHARED_FIELDS) if (changed[k] !== undefined) data[k] = changed[k];
  if (!Object.keys(data).length) return 0;
  const r = await prisma.listing.updateMany({ where: { id: { in: siblingIds } }, data: data as Prisma.ListingUncheckedUpdateManyInput });
  return r.count;
}

/** Gives the listed covers the same interior PDF as this one, so it is uploaded once per issue. */
export async function shareInterior(fromListingId: string, toIds: string[]): Promise<void> {
  if (!toIds.length) return;
  const src = await prisma.listingFile.findFirst({ where: { listingId: fromListingId, kind: 'interior' }, orderBy: { version: 'desc' } });
  if (!src) return;
  for (const id of toIds) {
    const last = await prisma.listingFile.findFirst({ where: { listingId: id, kind: 'interior' }, orderBy: { version: 'desc' } });
    if (last?.mediaFileId === src.mediaFileId) continue;
    await prisma.listingFile.create({ data: { listingId: id, kind: 'interior', mediaFileId: src.mediaFileId, version: (last?.version ?? 0) + 1, reviewStatus: src.reviewStatus, preflight: (src.preflight as Prisma.InputJsonValue) ?? undefined, note: src.note, uploadedById: src.uploadedById } });
  }
}

/** A cover that has no interior yet borrows the one another cover of the issue has. */
export async function borrowInterior(l: Sibling & { id: string }): Promise<boolean> {
  if (await prisma.listingFile.count({ where: { listingId: l.id, kind: 'interior' } })) return false;
  const donor = await prisma.listingFile.findFirst({ where: { kind: 'interior', listing: otherCoversWhere(l) }, orderBy: { createdAt: 'desc' }, select: { listingId: true } });
  if (!donor) return false;
  await shareInterior(donor.listingId, [l.id]);
  return true;
}

/** Every other cover of the issue, with what each still needs before it can be reviewed. */
export async function coversOf(l: Sibling) {
  const rows = await prisma.listing.findMany({
    where: otherCoversWhere(l), orderBy: { createdAt: 'asc' },
    select: { id: true, catalogKey: true, coverDescription: true, upc: true, status: true, msrpCents: true, incentiveRatio: true, coverArtist: true, fulfillment: true, coverImage: { select: { url: true } }, files: { select: { kind: true } }, barcode: { select: { code: true } }, _count: { select: { orderItems: true } } },
  });
  return rows.map((o) => {
    const has = (k: string) => o.files.some((f) => f.kind === k);
    const needs: string[] = [];
    if (!has('cover_image')) needs.push('a cover picture');
    if (o.fulfillment === 'PRINTED_BY_US' && !has('cover')) needs.push('its cover PDF');
    const editable = PARTNER_EDITABLE.has(o.status as ListingStatusKey);
    return {
      id: o.id, catalogKey: o.catalogKey, coverDescription: o.coverDescription, upc: o.barcode?.code ?? o.upc, upcLocked: Boolean(o.barcode), status: o.status, statusLabel: LISTING_STATUS_LABELS[o.status as ListingStatusKey],
      coverImageUrl: o.coverImage?.url ?? null, msrpCents: o.msrpCents, incentiveRatio: o.incentiveRatio, coverArtist: o.coverArtist, printedByUs: o.fulfillment === 'PRINTED_BY_US', hasCoverPdf: has('cover'),
      editable, needs, removable: editable && o._count.orderItems === 0,
    };
  });
}
