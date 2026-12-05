/**
 * Lightspeed Retail (X-Series, formerly Vend) through its date-versioned
 * API with a personal token the shop's admin makes under Setup → Personal
 * tokens (Plus plan only).
 *
 * Written against the 2026-10 release (x-series-api.lightspeedhq.com):
 * a title is a STANDARD product family with one product; its codes are our
 * catalog id (CUSTOM, which becomes the SKU) and the barcode (UPC or EAN).
 * Each version is supported for twelve months, so this one needs moving
 * forward before October 2027.
 *
 * Received copies go in as a supplier stock order (a "consignment") that is
 * created, filled, dispatched and marked received in one go, which is how
 * X-Series records stock arriving with a cost.
 */
import { money2, posFetch, posOrigin, PosError, type PosAdapter, type PosLineResult, type PosLocation } from './types.js';
import type { PosLine } from '../pos-files.js';

export const LIGHTSPEED_X_API_VERSION = '2026-10';

export interface LightspeedXSecrets { token: string }
type Code = { type: 'CUSTOM' | 'UPC' | 'EAN' | 'ISBN'; code: string };

/** Our catalog id is always the first code (the SKU); the barcode follows when the title has one. */
export function codesFor(line: Pick<PosLine, 'catalogKey' | 'upc'>): Code[] {
  const codes: Code[] = [{ type: 'CUSTOM', code: line.catalogKey }];
  const digits = (line.upc ?? '').replace(/\D/g, '');
  if (digits.length === 12) codes.push({ type: 'UPC', code: digits });
  else if (digits.length === 13) codes.push({ type: /^97[89]/.test(digits) ? 'ISBN' : 'EAN', code: digits });
  else if (digits.length >= 8) codes.push({ type: 'CUSTOM', code: digits });
  return codes;
}

export class LightspeedXAdapter implements PosAdapter {
  readonly kind = 'lightspeed_x' as const;
  /** Stores set to show prices with tax take the cover price as tax-inclusive; learned from /retailer. */
  private taxExclusive: boolean | null = null;
  constructor(private prefix: string, private secrets: LightspeedXSecrets) {}
  updatedSecrets() { return null; }
  private get base() { return `${posOrigin('lsx', `https://${this.prefix}.retail.lightspeed.app`, this.prefix)}/api/${LIGHTSPEED_X_API_VERSION}`; }

  private async raw(method: string, path: string, body?: unknown) {
    return posFetch(`${this.base}${path}`, { method, headers: { Authorization: `Bearer ${this.secrets.token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  }
  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.raw(method, path, body);
    if (r.status === 401 || r.status === 403) throw new PosError(`Lightspeed rejected the personal token (${r.status}). Make a new one under Setup → Personal tokens (Plus plan).`, r.status, r.text);
    if (r.status >= 400) throw new PosError(`Lightspeed answered ${r.status}: ${r.text.slice(0, 200)}`, r.status, r.text);
    return r.json;
  }
  /**
   * Stock order calls. The written guide shows a plain body and the generated
   * reference shows the same fields inside `data`; send it plain, and once
   * more wrapped if that is refused as malformed.
   */
  private async consignment(method: string, path: string, body: Record<string, unknown>): Promise<any> {
    const r = await this.raw(method, path, body);
    if (r.status === 400 || r.status === 422) return this.call(method, path, { data: body });
    if (r.status === 401 || r.status === 403) throw new PosError(`Lightspeed rejected the personal token (${r.status}). Make a new one under Setup → Personal tokens (Plus plan).`, r.status, r.text);
    if (r.status >= 400) throw new PosError(`Lightspeed answered ${r.status}: ${r.text.slice(0, 200)}`, r.status, r.text);
    return r.json;
  }

  private async retailer(): Promise<{ name: string | null }> {
    const r = await this.call('GET', '/retailer');
    const d = r?.data ?? r ?? {};
    if (typeof d.tax_exclusive === 'boolean') this.taxExclusive = d.tax_exclusive;
    return { name: d.name ?? null };
  }

  async test() {
    try {
      const retailer = await this.retailer();
      const outlets = await this.call('GET', '/outlets');
      const locations: PosLocation[] = ((outlets?.data ?? []) as { id: string; name: string; deleted_at?: string | null }[]).filter((o) => !o.deleted_at).map((o) => ({ id: o.id, name: o.name }));
      return { ok: true, account: `${retailer.name ?? this.prefix} (${this.prefix}.retail.lightspeed.app)`, locations };
    } catch (e: any) { return { ok: false, account: this.prefix, locations: [], error: e?.message ?? String(e) }; }
  }

  private async findProduct(line: PosLine): Promise<{ id: string } | null> {
    const r = await this.call('GET', `/products?sku=${encodeURIComponent(line.catalogKey)}`);
    const list = Array.isArray(r?.data) ? r.data : r?.data ? [r.data] : [];
    const hit = list.find((p: any) => !p.deleted_at && (p.sku ?? '').toUpperCase() === line.catalogKey.toUpperCase()) ?? null;
    return hit ? { id: hit.id } : null;
  }

  private prices(line: PosLine) {
    return this.taxExclusive === false ? { price_including_tax: money2(line.msrpCents) } : { price_excluding_tax: money2(line.msrpCents) };
  }

  async push(lines: PosLine[], opts: { locationId: string; receive: boolean; reference: string }): Promise<PosLineResult[]> {
    const out: PosLineResult[] = [];
    const received: { product_id: string; count: number; cost: string; catalogKey: string }[] = [];
    if (this.taxExclusive === null) await this.retailer().catch(() => undefined);
    for (const line of lines) {
      try {
        const found = await this.findProduct(line);
        let id = found?.id ?? null;
        if (!id) {
          const made = await this.call('POST', '/product_families', {
            name: line.title, classification: 'STANDARD', track_inventory: true,
            ...(line.description ? { description: line.description } : {}),
            products: [{ codes: codesFor(line), prices: this.prices(line) }],
          });
          id = made?.data?.product_ids?.[0] ?? null;
          if (!id) throw new PosError('Lightspeed did not return a product id');
        } else {
          // The cover price and the barcode follow the catalog. Codes are replaced as a set.
          await this.call('PATCH', `/products/${id}`, { prices: this.prices(line), codes: codesFor(line) });
        }
        if (opts.receive && line.quantity > 0) received.push({ product_id: id, count: line.quantity, cost: money2(line.unitCents), catalogKey: line.catalogKey });
        out.push({ catalogKey: line.catalogKey, ok: true, action: found ? 'updated' : 'created', remoteId: id, received: 0 });
      } catch (e: any) { out.push({ catalogKey: line.catalogKey, ok: false, action: 'failed', received: 0, error: (e?.message ?? String(e)).slice(0, 300) }); }
    }
    if (received.length) {
      try {
        // Every update of a stock order has to restate its name, outlet and type.
        const head = { name: `Comic Bistro ${opts.reference}`, outlet_id: opts.locationId, type: 'SUPPLIER' };
        const c = await this.consignment('POST', '/consignments', { ...head, status: 'OPEN', reference: opts.reference });
        const cid = c?.data?.id ?? c?.id;
        if (!cid) throw new PosError('Lightspeed did not return a stock order id');
        for (const p of received) await this.consignment('POST', `/consignments/${cid}/products`, { product_id: p.product_id, count: p.count, received: p.count, cost: p.cost });
        // OPEN → DISPATCHED → RECEIVED. The middle step is skipped quietly where the store does not need it.
        await this.consignment('PUT', `/consignments/${cid}`, { ...head, status: 'DISPATCHED' }).catch(() => undefined);
        await this.consignment('PUT', `/consignments/${cid}`, { ...head, status: 'RECEIVED' });
        for (const p of received) { const row = out.find((o) => o.catalogKey === p.catalogKey); if (row) row.received = p.count; }
      } catch (e: any) {
        for (const p of received) { const row = out.find((o) => o.catalogKey === p.catalogKey); if (row) { row.ok = false; row.action = 'product ok, stock failed'; row.error = (e?.message ?? String(e)).slice(0, 300); } }
      }
    }
    return out;
  }
}

/** "myshop" or "myshop.retail.lightspeed.app" or a URL → "myshop". */
export function normalizeXPrefix(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.retail\.lightspeed\.app.*$/, '').replace(/\.vendhq\.com.*$/, '').replace(/\/.*$/, '');
  return /^[a-z0-9][a-z0-9-]*$/.test(s) ? s : null;
}
