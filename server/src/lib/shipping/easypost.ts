/**
 * Shipping through EasyPost: live carrier rates and label buying, for both
 * merch shop orders and the boxes of books going to comic shops.
 *
 *   rateShipment   an address + a parcel → EasyPost shipment + its rates
 *   getShipment    read a shipment back (to check a rate a browser names)
 *   buyLabel       buy one rate → tracking number + printable label
 *   refundLabel    void a label that was not used
 *
 * The API key is Admin → Settings → Shipping (encrypted) or EASYPOST_API_KEY.
 * A test key (EZTK…) buys free practice labels; a production key (EZAK…)
 * spends real money. Where we ship from and the boxes we use are settings
 * too (`shipping.from`, `shipping.boxes`).
 */
import { getSetting, setSetting } from '../settings.js';
import { HttpError } from '../../middleware/error.js';

const API = () => (process.env.EASYPOST_API_URL ?? 'https://api.easypost.com').replace(/\/$/, '');

export interface FromAddress { name: string; company: string; street1: string; street2: string; city: string; state: string; zip: string; country: string; phone: string; email: string }
export interface Box { id: string; name: string; lengthIn: number; widthIn: number; heightIn: number; /** The empty box, in ounces. */ weightOz: number; /** The most it should carry, in ounces; 0 for no limit. */ maxWeightOz: number }
export interface Parcel { lengthIn: number; widthIn: number; heightIn: number; weightOz: number }
export interface Rate { id: string; carrier: string; service: string; cents: number; days: number | null }

const DEFAULT_FROM: FromAddress = { name: 'Comic Bistro', company: 'Printing Comics', street1: '6313 Central Ave', street2: '', city: 'Portage', state: 'IN', zip: '46368', country: 'US', phone: '', email: '' };
/** Used until boxes are entered under Settings → Shipping: a flat comics mailer. */
export const DEFAULT_PARCEL = { lengthIn: 12, widthIn: 9, heightIn: 2, tareOz: 3 };

const str = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, max: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 100) / 100) : 0; };

export async function getFromAddress(): Promise<FromAddress> {
  const r = ((await getSetting<unknown>('shipping.from')) ?? {}) as Record<string, unknown>;
  const pick = (k: keyof FromAddress) => (typeof r[k] === 'string' ? str(r[k]) : DEFAULT_FROM[k]);
  return { name: pick('name'), company: pick('company'), street1: pick('street1'), street2: pick('street2'), city: pick('city'), state: pick('state').toUpperCase(), zip: pick('zip'), country: (pick('country') || 'US').toUpperCase(), phone: pick('phone'), email: pick('email') };
}

export async function getBoxes(): Promise<Box[]> {
  const raw = await getSetting<unknown>('shipping.boxes');
  if (!Array.isArray(raw)) return [];
  return raw.map((b: any, i: number): Box => ({ id: str(b?.id, 40) || `box-${i + 1}`, name: str(b?.name, 60) || `Box ${i + 1}`, lengthIn: num(b?.lengthIn, 108), widthIn: num(b?.widthIn, 108), heightIn: num(b?.heightIn, 108), weightOz: num(b?.weightOz, 1120), maxWeightOz: num(b?.maxWeightOz, 2400) }))
    .filter((b) => b.lengthIn > 0 && b.widthIn > 0 && b.heightIn > 0);
}

export async function saveShippingSetup(input: { from?: unknown; boxes?: unknown }): Promise<{ from: FromAddress; boxes: Box[] }> {
  if (input.from && typeof input.from === 'object') {
    const f = input.from as Record<string, unknown>;
    const from: FromAddress = { name: str(f.name), company: str(f.company), street1: str(f.street1), street2: str(f.street2), city: str(f.city), state: str(f.state, 2).toUpperCase(), zip: str(f.zip, 10), country: (str(f.country, 2) || 'US').toUpperCase(), phone: str(f.phone, 30), email: str(f.email, 120) };
    if (!from.street1 || !from.city || !from.state || !from.zip) throw new HttpError(400, 'The ship-from address needs a street, city, state and ZIP.');
    await setSetting('shipping.from', from);
  }
  if (Array.isArray(input.boxes)) {
    const boxes = input.boxes.slice(0, 40).map((b: any, i: number) => ({ id: str(b?.id, 40) || `box-${Date.now().toString(36)}-${i}`, name: str(b?.name, 60) || `Box ${i + 1}`, lengthIn: num(b?.lengthIn, 108), widthIn: num(b?.widthIn, 108), heightIn: num(b?.heightIn, 108), weightOz: num(b?.weightOz, 1120), maxWeightOz: num(b?.maxWeightOz, 2400) }));
    for (const b of boxes) if (!(b.lengthIn > 0 && b.widthIn > 0 && b.heightIn > 0)) throw new HttpError(400, `Give "${b.name}" a length, width and height in inches.`);
    await setSetting('shipping.boxes', boxes);
  }
  return { from: await getFromAddress(), boxes: await getBoxes() };
}

async function apiKey(): Promise<string> {
  return String((await getSetting<string>('easypost.apiKey')) ?? '').trim();
}

export async function easypostConfigured(): Promise<boolean> {
  return Boolean(await apiKey());
}

/** "test" for an EZTK key (practice labels, no charge), "live" for a production key. */
export async function easypostMode(): Promise<'off' | 'test' | 'live'> {
  const k = await apiKey();
  return !k ? 'off' : /^EZTK/i.test(k) ? 'test' : 'live';
}

async function ep(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  const key = await apiKey();
  if (!key) throw new HttpError(503, 'Shipping labels are not set up. Add the EasyPost API key in Admin → Settings → Shipping.');
  let res: Response;
  try {
    res = await fetch(`${API()}/v2${path}`, {
      method,
      headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e: any) {
    throw new HttpError(502, `EasyPost could not be reached: ${e?.message ?? e}`);
  }
  const raw = await res.text();
  let json: any = {};
  try { json = raw ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
  if (!res.ok) {
    // EasyPost answers { error: { code, message, errors: [{ field, message }] } }.
    const err = json?.error ?? {};
    const fields = Array.isArray(err.errors) ? err.errors.map((x: any) => (x?.field ? `${x.field}: ${x.message}` : x?.message)).filter(Boolean).join('; ') : '';
    const message = [err.message, fields].filter(Boolean).join(' ') || raw.slice(0, 300) || `HTTP ${res.status}`;
    console.error(`[easypost] ${method} ${path} failed (${res.status}): ${message}`);
    if (res.status === 401) throw new HttpError(502, 'EasyPost rejected the API key. Re-paste it in Admin → Settings → Shipping.');
    throw new HttpError(res.status === 422 || res.status === 400 ? 400 : 502, `EasyPost: ${message}`);
  }
  return json;
}

/** Our address JSON (orders, retailers) as EasyPost wants it. */
export function toEasypostAddress(a: Record<string, unknown>, fallback: { name?: string | null; company?: string | null; email?: string | null; phone?: string | null } = {}) {
  const s = (k: string) => (typeof a[k] === 'string' ? (a[k] as string).trim() : '');
  const name = [s('firstName'), s('lastName')].filter(Boolean).join(' ') || s('name') || fallback.name || '';
  return {
    name: name || undefined,
    company: s('company') || fallback.company || undefined,
    street1: s('line1') || s('street1'),
    street2: s('line2') || s('street2') || undefined,
    city: s('city'),
    state: s('region') || s('state'),
    zip: s('postalCode') || s('zip'),
    country: s('country') || 'US',
    phone: s('phone') || fallback.phone || undefined,
    email: s('email') || fallback.email || undefined,
  };
}

function ratesOf(shipment: any): Rate[] {
  const rates: Rate[] = (Array.isArray(shipment?.rates) ? shipment.rates : []).map((r: any) => ({
    id: String(r.id), carrier: String(r.carrier ?? ''), service: String(r.service ?? ''),
    cents: Math.round(Number(r.rate) * 100),
    days: Number.isFinite(Number(r.delivery_days ?? r.est_delivery_days)) && (r.delivery_days ?? r.est_delivery_days) != null ? Number(r.delivery_days ?? r.est_delivery_days) : null,
  })).filter((r: Rate) => r.id && Number.isFinite(r.cents) && r.cents >= 0);
  return rates.sort((a, b) => a.cents - b.cents);
}

/** "USPS GroundAdvantage" → "USPS Ground Advantage" */
export function rateLabel(r: { carrier: string; service: string }): string {
  // EasyPost names some carrier accounts by program ("UPSDAP", "FedExDefault"); shoppers know them by the carrier.
  const carrier = /^ups/i.test(r.carrier) ? 'UPS' : /^fedex/i.test(r.carrier) ? 'FedEx' : /^dhl/i.test(r.carrier) ? 'DHL' : r.carrier;
  return `${carrier} ${r.service.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')}`.trim();
}

export async function rateShipment(to: ReturnType<typeof toEasypostAddress>, parcel: Parcel, reference?: string): Promise<{ shipmentId: string; rates: Rate[]; messages: string[] }> {
  if (!to.street1 || !to.city || !to.state || !to.zip) throw new HttpError(400, 'The ship-to address is incomplete.');
  if (!(parcel.weightOz > 0)) throw new HttpError(400, 'Enter the weight of the package.');
  const from = await getFromAddress();
  const shipment = await ep('POST', '/shipments', {
    shipment: {
      reference,
      to_address: to,
      from_address: { name: from.name || undefined, company: from.company || undefined, street1: from.street1, street2: from.street2 || undefined, city: from.city, state: from.state, zip: from.zip, country: from.country, phone: from.phone || undefined, email: from.email || undefined },
      parcel: { length: parcel.lengthIn, width: parcel.widthIn, height: parcel.heightIn, weight: Math.round(parcel.weightOz * 10) / 10 },
    },
  });
  // Carriers that could not quote say why here (a missing phone number, an oversize box…).
  const messages = (Array.isArray(shipment.messages) ? shipment.messages : []).map((m: any) => `${m.carrier ?? 'Carrier'}: ${m.message ?? ''}`.trim()).slice(0, 8);
  return { shipmentId: String(shipment.id), rates: ratesOf(shipment), messages };
}

export async function getShipment(shipmentId: string): Promise<{ rates: Rate[]; toZip: string; weightOz: number }> {
  const s = await ep('GET', `/shipments/${encodeURIComponent(shipmentId)}`);
  return { rates: ratesOf(s), toZip: String(s?.to_address?.zip ?? ''), weightOz: Number(s?.parcel?.weight ?? 0) };
}

export interface BoughtLabel { trackingCode: string; labelUrl: string; trackerUrl: string | null; carrier: string; service: string; cents: number }

export async function buyLabel(shipmentId: string, rateId: string): Promise<BoughtLabel> {
  const s = await ep('POST', `/shipments/${encodeURIComponent(shipmentId)}/buy`, { rate: { id: rateId } });
  const rate = s?.selected_rate ?? {};
  if (!s?.tracking_code || !s?.postage_label?.label_url) throw new HttpError(502, 'EasyPost bought the label but did not return it. Check the shipment in your EasyPost dashboard before buying again.');
  return {
    trackingCode: String(s.tracking_code),
    labelUrl: String(s.postage_label.label_url),
    trackerUrl: s?.tracker?.public_url ? String(s.tracker.public_url) : null,
    carrier: String(rate.carrier ?? ''),
    service: String(rate.service ?? ''),
    cents: Math.round(Number(rate.rate ?? 0) * 100),
  };
}

export async function refundLabel(shipmentId: string): Promise<string> {
  const s = await ep('POST', `/shipments/${encodeURIComponent(shipmentId)}/refund`);
  return String(s?.refund_status ?? 'submitted');
}

/** The smallest configured box that will carry this weight, or the default mailer when none are set up. */
export async function boxFor(contentsOz: number): Promise<{ box: Box | null; parcel: Parcel }> {
  const boxes = (await getBoxes()).sort((a, b) => a.lengthIn * a.widthIn * a.heightIn - b.lengthIn * b.widthIn * b.heightIn);
  const fit = boxes.find((b) => !b.maxWeightOz || b.maxWeightOz >= contentsOz) ?? boxes[boxes.length - 1] ?? null;
  if (fit) return { box: fit, parcel: { lengthIn: fit.lengthIn, widthIn: fit.widthIn, heightIn: fit.heightIn, weightOz: contentsOz + fit.weightOz } };
  return { box: null, parcel: { lengthIn: DEFAULT_PARCEL.lengthIn, widthIn: DEFAULT_PARCEL.widthIn, heightIn: DEFAULT_PARCEL.heightIn, weightOz: contentsOz + DEFAULT_PARCEL.tareOz } };
}
