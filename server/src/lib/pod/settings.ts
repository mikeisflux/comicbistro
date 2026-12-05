import { HttpError } from '../../middleware/error.js';
/**
 * Distribution program settings — the retailer tier table, our
 * commission on publisher sales, how retailer shipping is charged, and the
 * words on the public page. Stored as one JSON blob under `pod.settings` so
 * staff edit it as a whole (Admin → Distribution → Settings).
 *
 * Wholesale pricing (MSRP × tier) is a separate world from the configurator
 * pricing engine (`lib/pricing.ts`): nothing here touches print prices.
 */
import { getSetting, setSetting } from '../settings.js';

export interface RetailerTier {
  /** "Tier I" */
  name: string;
  /** Order subtotal at MSRP (cents) from which this tier applies. */
  minCents: number;
  /** Discount off MSRP in basis points: 4000 = 40%. */
  discountBps: number;
}

export interface PodSettings {
  /** Shown on /distribution and used for new applications. */
  enabled: boolean;
  programName: string;
  intro: string;
  tiers: RetailerTier[];
  /**
   * Our commission: one rate on what shops pay at wholesale, the same however the book is printed or shipped
   * (bps). Printing is charged separately and never changes it. The three fields below mirror this rate; they
   * are kept because the ledger code reads them by fulfillment.
   */
  commissionBps: number;
  /** Mirrors commissionBps. */
  commissionBpsPrintedByUs: number;
  /** …and when the publisher ships from a purchase order (bps). */
  commissionBpsPartnerShips: number;
  /** …and when we ship from stock the publisher consigned to us (bps). */
  commissionBpsConsignment: number;
  /** Copies a shop may return or claim damaged per order, by tier (same order as `tiers`). */
  returnAllowanceByTier: number[];
  /** Publishers may pull a barcode from the free pool onto a listing themselves. */
  publishersSelfAssignBarcodes: boolean;
  /** Retailer orders below this MSRP subtotal are refused (cents). */
  retailerMinOrderCents: number;
  /** How retailer orders are shipped: billed after packing (0 at order time) or a flat amount per order. */
  retailerShipping: { mode: 'billed_later' | 'flat'; flatCents: number };
  /** Appended to retailer confirmations and purchase orders. */
  retailerTerms: string;
  publisherTerms: string;
  /** Where applications and FOC notices go; the store email when blank. */
  notifyEmail: string;
  /** The lowest cover price a listing may carry (cents); 0 = no floor. */
  minMsrpCents: number;
  /** One-time fee a publisher pays per series once it is accepted (cents); 0 turns it off. */
  listingFeeCents: number;
  /** Interior page counts a listing may use (must match our press). */
  pageCountStep: number;
  minPageCount: number;
  maxPageCount: number;
  /**
   * What a printed copy costs the publisher, per copy in cents, by format,
   * interior color, page count and run size. Pages and quantities between
   * the rows are interpolated; outside them the nearest row holds.
   */
  printCosts: PrintCostTable;
}

export type PrintCostFormat = 'comic' | 'graphic_novel';
export type PrintCostColor = 'color' | 'bw';
export interface PrintCostRow { pages: number; byQuantity: Record<string, number> }
export type PrintCostTable = Record<PrintCostFormat, Record<PrintCostColor, PrintCostRow[]>>;

/** The run sizes every row prices (ascending). */
export const PRINT_COST_QUANTITIES = [25, 50, 100, 250, 500, 1000] as const;

/** Numbers taken from our press price list on day one; edit under Settings. */
export const DEFAULT_PRINT_COSTS: PrintCostTable = {
  comic: {
    color: [
      { pages: 24, byQuantity: { 25: 376, 50: 373, 100: 363, 250: 349, 500: 337, 1000: 305 } },
      { pages: 32, byQuantity: { 25: 427, 50: 425, 100: 413, 250: 397, 500: 384, 1000: 347 } },
      { pages: 48, byQuantity: { 25: 531, 50: 528, 100: 513, 250: 493, 500: 477, 1000: 431 } },
    ],
    bw: [
      { pages: 24, byQuantity: { 25: 339, 50: 336, 100: 327, 250: 314, 500: 304, 1000: 275 } },
      { pages: 32, byQuantity: { 25: 372, 50: 369, 100: 359, 250: 345, 500: 334, 1000: 302 } },
      { pages: 48, byQuantity: { 25: 438, 50: 436, 100: 423, 250: 407, 500: 394, 1000: 356 } },
    ],
  },
  graphic_novel: {
    color: [
      { pages: 64, byQuantity: { 25: 881, 50: 726, 100: 679, 250: 638, 500: 618, 1000: 594 } },
      { pages: 100, byQuantity: { 25: 1112, 50: 916, 100: 857, 250: 806, 500: 780, 1000: 750 } },
      { pages: 150, byQuantity: { 25: 1445, 50: 1191, 100: 1113, 250: 1047, 500: 1014, 1000: 974 } },
      { pages: 200, byQuantity: { 25: 1752, 50: 1444, 100: 1350, 250: 1270, 500: 1229, 1000: 1182 } },
    ],
    bw: [
      { pages: 64, byQuantity: { 25: 808, 50: 666, 100: 623, 250: 585, 500: 567, 1000: 545 } },
      { pages: 100, byQuantity: { 25: 956, 50: 788, 100: 737, 250: 693, 500: 671, 1000: 645 } },
      { pages: 150, byQuantity: { 25: 1170, 50: 964, 100: 902, 250: 848, 500: 821, 1000: 789 } },
      { pages: 200, byQuantity: { 25: 1368, 50: 1127, 100: 1054, 250: 991, 500: 960, 1000: 922 } },
    ],
  },
};

/** Per-copy cost in cents for a run, or null when the table has no rows for that format and color. */
export function printUnitCost(table: PrintCostTable, format: string, color: string | null, pages: number, quantity: number): number | null {
  const fmt: PrintCostFormat = format === 'graphic_novel' || format === 'trade_paperback' || format === 'hardcover' || format === 'book' ? 'graphic_novel' : 'comic';
  const rows = [...(table[fmt]?.[color === 'bw' ? 'bw' : 'color'] ?? [])].sort((a, b) => a.pages - b.pages);
  if (!rows.length || pages < 1 || quantity < 1) return null;
  const atQty = (row: PrintCostRow): number => {
    const qs = Object.keys(row.byQuantity).map(Number).filter((q) => Number.isFinite(row.byQuantity[q]!)).sort((a, b) => a - b);
    if (!qs.length) return 0;
    if (quantity <= qs[0]!) return row.byQuantity[qs[0]!]!;
    if (quantity >= qs[qs.length - 1]!) return row.byQuantity[qs[qs.length - 1]!]!;
    for (let i = 1; i < qs.length; i++) if (quantity <= qs[i]!) { const a = qs[i - 1]!, b = qs[i]!; const t = (quantity - a) / (b - a); return row.byQuantity[a]! + t * (row.byQuantity[b]! - row.byQuantity[a]!); }
    return row.byQuantity[qs[qs.length - 1]!]!;
  };
  if (pages <= rows[0]!.pages) return Math.round(atQty(rows[0]!) * (rows[0]!.pages > 0 ? Math.max(0.5, pages / rows[0]!.pages) : 1));
  if (pages >= rows[rows.length - 1]!.pages) { const last = rows[rows.length - 1]!; return Math.round(atQty(last) * (pages / last.pages)); }
  for (let i = 1; i < rows.length; i++) if (pages <= rows[i]!.pages) { const a = rows[i - 1]!, b = rows[i]!; const t = (pages - a.pages) / (b.pages - a.pages); return Math.round(atQty(a) + t * (atQty(b) - atQty(a))); }
  return Math.round(atQty(rows[rows.length - 1]!));
}

export const DEFAULT_POD_SETTINGS: PodSettings = {
  enabled: true,
  programName: 'Comic Bistro',
  intro: 'List your comics with us, sell them to comic shops at wholesale, and let us print and ship every order. No minimums, no inventory, one quarterly catalog.',
  tiers: [
    { name: 'Tier I', minCents: 0, discountBps: 4000 },
    { name: 'Tier II', minCents: 10100, discountBps: 4500 },
    { name: 'Tier III', minCents: 25100, discountBps: 5000 },
  ],
  commissionBps: 1500,
  commissionBpsPrintedByUs: 1500,
  commissionBpsPartnerShips: 1500,
  commissionBpsConsignment: 1500,
  returnAllowanceByTier: [2, 4, 8],
  publishersSelfAssignBarcodes: true,
  retailerMinOrderCents: 0,
  retailerShipping: { mode: 'billed_later', flatCents: 0 },
  retailerTerms: 'Orders are final at the catalog’s final order cutoff (FOC). Shipping is billed at cost when the order ships. Payment is due on invoice.',
  publisherTerms: 'Approved listings appear in the next open catalog. Wholesale sales are paid out per catalog cycle, less our 15% commission on wholesale. Printing, when we print, is charged separately.',
  notifyEmail: '',
  minMsrpCents: 999,
  listingFeeCents: 15000,
  pageCountStep: 4,
  minPageCount: 8,
  maxPageCount: 200,
  printCosts: DEFAULT_PRINT_COSTS,
};

const KEY = 'pod.settings';

function int(v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** Validate anything that claims to be settings; unknown fields are dropped. */
export function normalizePodSettings(raw: unknown): PodSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_POD_SETTINGS;
  const tiersRaw = Array.isArray(r.tiers) ? r.tiers : d.tiers;
  const tiers = tiersRaw
    .map((t) => {
      const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
      return { name: String(o.name ?? '').trim() || 'Tier', minCents: int(o.minCents, 0), discountBps: int(o.discountBps, 0, 0, 9999) };
    })
    .filter((t) => t.name)
    .sort((a, b) => a.minCents - b.minCents);
  const ship = (r.retailerShipping && typeof r.retailerShipping === 'object' ? r.retailerShipping : {}) as Record<string, unknown>;
  const step = int(r.pageCountStep, d.pageCountStep, 1, 64);
  const rate = int(r.commissionBps, d.commissionBps, 0, 9999);
  return {
    enabled: r.enabled === undefined ? d.enabled : Boolean(r.enabled),
    programName: String(r.programName ?? d.programName).trim() || d.programName,
    // The catalog went from monthly to quarterly; a stored intro still saying the old default is brought along.
    intro: String(r.intro ?? d.intro).replace('one monthly catalog', 'one quarterly catalog'),
    tiers: tiers.length ? tiers : d.tiers,
    // One rate. Per-fulfillment rates saved before this was a single setting are ignored on purpose.
    commissionBps: rate,
    commissionBpsPrintedByUs: rate,
    commissionBpsPartnerShips: rate,
    commissionBpsConsignment: rate,
    returnAllowanceByTier: (Array.isArray(r.returnAllowanceByTier) ? r.returnAllowanceByTier : d.returnAllowanceByTier).map((n) => int(n, 0, 0, 10_000)),
    publishersSelfAssignBarcodes: r.publishersSelfAssignBarcodes === undefined ? d.publishersSelfAssignBarcodes : Boolean(r.publishersSelfAssignBarcodes),
    retailerMinOrderCents: int(r.retailerMinOrderCents, d.retailerMinOrderCents),
    retailerShipping: { mode: ship.mode === 'flat' ? 'flat' : 'billed_later', flatCents: int(ship.flatCents, 0) },
    retailerTerms: String(r.retailerTerms ?? d.retailerTerms),
    publisherTerms: String(r.publisherTerms ?? d.publisherTerms),
    notifyEmail: String(r.notifyEmail ?? '').trim(),
    minMsrpCents: int(r.minMsrpCents, d.minMsrpCents, 0, 100_000),
    listingFeeCents: int(r.listingFeeCents, d.listingFeeCents, 0, 10_000_00),
    pageCountStep: step,
    minPageCount: int(r.minPageCount, d.minPageCount, 1),
    maxPageCount: int(r.maxPageCount, d.maxPageCount, 1),
    printCosts: normalizePrintCosts(r.printCosts, d.printCosts),
  };
}

function normalizePrintCosts(raw: unknown, d: PrintCostTable): PrintCostTable {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown>>;
  const out = {} as PrintCostTable;
  for (const fmt of ['comic', 'graphic_novel'] as const) {
    out[fmt] = { color: [], bw: [] };
    for (const color of ['color', 'bw'] as const) {
      const rows = Array.isArray(r[fmt]?.[color]) ? (r[fmt]![color] as unknown[]) : null;
      const clean: PrintCostRow[] = [];
      for (const row of rows ?? []) {
        const o = (row ?? {}) as { pages?: unknown; byQuantity?: Record<string, unknown> };
        const pages = int(o.pages, 0, 1, 2000);
        const byQuantity: Record<string, number> = {};
        for (const [q, c] of Object.entries(o.byQuantity ?? {})) { const qn = Number(q); const cn = Number(c); if (Number.isInteger(qn) && qn > 0 && Number.isFinite(cn) && cn >= 0) byQuantity[String(qn)] = Math.round(cn); }
        if (pages > 0 && Object.keys(byQuantity).length) clean.push({ pages, byQuantity });
      }
      out[fmt][color] = rows === null ? d[fmt][color] : clean.sort((a, b) => a.pages - b.pages);
    }
  }
  return out;
}

export async function getPodSettings(): Promise<PodSettings> {
  return normalizePodSettings(await getSetting(KEY, null));
}

export async function savePodSettings(raw: unknown): Promise<PodSettings> {
  const s = normalizePodSettings(raw);
  // Nonsense that normalizing cannot fix is refused rather than saved.
  if (s.minPageCount > s.maxPageCount) throw new HttpError(400, 'The minimum page count is above the maximum.');
  if (s.pageCountStep < 1 || s.minPageCount % s.pageCountStep !== 0) throw new HttpError(400, 'The minimum page count must be a multiple of the page step.');
  if (!s.tiers.length) throw new HttpError(400, 'Keep at least one wholesale tier.');
  for (let i = 1; i < s.tiers.length; i++) if (s.tiers[i]!.minCents <= s.tiers[i - 1]!.minCents) throw new HttpError(400, 'Tier thresholds must rise from one tier to the next.');
  if (s.tiers.some((t) => t.discountBps > 9000)) throw new HttpError(400, 'A tier discount above 90% would sell below cost.');
  if (s.returnAllowanceByTier.length && s.returnAllowanceByTier.length < s.tiers.length) throw new HttpError(400, `Give every tier a return allowance (${s.tiers.length} tiers, ${s.returnAllowanceByTier.length} allowances).`);
  await setSetting(KEY, s);
  return s;
}

/** The part of the settings the public page and retailers may see. */
export function publicPodSettings(s: PodSettings) {
  return {
    enabled: s.enabled,
    programName: s.programName,
    intro: s.intro,
    tiers: s.tiers,
    // Our commission is a selling point for publishers, so it is public.
    commissionBps: s.commissionBps,
    commissionBpsPrintedByUs: s.commissionBpsPrintedByUs,
    commissionBpsPartnerShips: s.commissionBpsPartnerShips,
    commissionBpsConsignment: s.commissionBpsConsignment,
    returnAllowanceByTier: s.returnAllowanceByTier,
    publishersSelfAssignBarcodes: s.publishersSelfAssignBarcodes,
    retailerMinOrderCents: s.retailerMinOrderCents,
    retailerShipping: s.retailerShipping,
    retailerTerms: s.retailerTerms,
    publisherTerms: s.publisherTerms,
    minMsrpCents: s.minMsrpCents,
    listingFeeCents: s.listingFeeCents,
    pageCountStep: s.pageCountStep,
    minPageCount: s.minPageCount,
    maxPageCount: s.maxPageCount,
  };
}
