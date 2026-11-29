/**
 * The merch shop: settings, pricing a cart, turning it into an order, and
 * what happens to stock and email once that order is paid.
 *
 * A shop order is an ordinary Order with `source: "shop"`. It is paid on the
 * order page straight after checkout (lib/manual-order.ts `orderPayable`),
 * through the same card checkout as wholesale invoices. Prices are always
 * worked out here from the database; nothing the browser sends is trusted
 * beyond which variant and how many.
 */
import { emailExempt } from './exemptions.js';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { getSetting, setSetting } from './settings.js';
import { newOrderNumber } from './checkout-order.js';
import { orderPayLink } from './manual-order.js';
import { sendEmail } from './sendgrid.js';
import { baseUrl, btn, esc, storeName, wrap } from './email-html.js';
import { boxFor, easypostConfigured, getShipment, rateLabel, rateShipment, toEasypostAddress } from './shipping/easypost.js';

export interface ShopSettings {
  /** The shop is visible and takes orders. */
  enabled: boolean;
  /** A line under the shop's title. */
  intro: string;
  /** Flat shipping per order, in cents. Used only when live carrier rates are unavailable. */
  shippingFlatCents: number;
  /** Orders at or above this subtotal ship free; 0 turns free shipping off. */
  freeShippingOverCents: number;
  /** Sales tax, in basis points, charged only on orders shipping to `taxState`; 0 for none. */
  taxRateBps: number;
  /** Two-letter state the tax applies to. */
  taxState: string;
}

const DEFAULTS: ShopSettings = { enabled: false, intro: 'Official Comic Bistro merch.', shippingFlatCents: 600, freeShippingOverCents: 0, taxRateBps: 0, taxState: 'IN' };
const KEY = 'shop.settings';

function clean(raw: unknown): ShopSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown, d: number, max: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : d; };
  return {
    enabled: r.enabled === true,
    intro: typeof r.intro === 'string' ? r.intro.slice(0, 300) : DEFAULTS.intro,
    shippingFlatCents: int(r.shippingFlatCents, DEFAULTS.shippingFlatCents, 100_000),
    freeShippingOverCents: int(r.freeShippingOverCents, DEFAULTS.freeShippingOverCents, 10_000_000),
    taxRateBps: int(r.taxRateBps, DEFAULTS.taxRateBps, 2_000),
    taxState: typeof r.taxState === 'string' && /^[A-Za-z]{2}$/.test(r.taxState.trim()) ? r.taxState.trim().toUpperCase() : DEFAULTS.taxState,
  };
}

export async function getShopSettings(): Promise<ShopSettings> {
  return clean(await getSetting<unknown>(KEY));
}

export async function saveShopSettings(patch: unknown): Promise<ShopSettings> {
  const next = clean({ ...(await getShopSettings()), ...(patch && typeof patch === 'object' ? patch : {}) });
  await setSetting(KEY, next);
  return next;
}

export const US_STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'];

export interface CartLine { variantId: string; quantity: number }

export interface PricedLine { variantId: string; productId: string; productName: string; variantName: string; slug: string; image: string | null; quantity: number; unitPriceCents: number; totalCents: number; weightOz: number }

/** A unit with no weight entered is assumed to weigh this much, so a rate can still be quoted. */
const DEFAULT_ITEM_OZ = 8;

/** The carrier rate a shopper picked: an EasyPost shipment and one of its rates. */
export interface ShippingChoice { shipmentId: string; rateId: string }

export interface Quote {
  lines: PricedLine[]; subtotalCents: number; shippingCents: number; taxCents: number; /** The buyer's account is excused from sales tax. */ taxExempt?: boolean; totalCents: number; freeShippingOverCents: number;
  /** Live rates are on and the shopper has not picked one yet: shipping is not in the total. */
  shippingPending: boolean;
  /** What the shipping line is called (the carrier service, or the flat rate). */
  shippingLabel: string;
  /** What we will pay the carrier for the chosen rate, kept on the order. */
  shipping?: { shipmentId: string; rateId: string; carrier: string; service: string; labelCents: number; weightOz: number };
}

/** Price a cart from the database. Throws a 409 naming the line when something cannot be bought. */
export async function priceCart(input: CartLine[], shipState: string | null, choice?: ShippingChoice | null, shipZip?: string | null, buyerEmail?: string | null): Promise<Quote> {
  const settings = await getShopSettings();
  const wanted = new Map<string, number>();
  for (const l of input) {
    const q = Math.floor(Number(l.quantity));
    if (!l.variantId || !Number.isFinite(q) || q < 1) continue;
    wanted.set(l.variantId, Math.min(99, (wanted.get(l.variantId) ?? 0) + q));
  }
  if (wanted.size === 0) throw new HttpError(400, 'Your cart is empty.');
  if (wanted.size > 50) throw new HttpError(400, 'That is too many different items for one order.');

  const variants = await prisma.shopVariant.findMany({ where: { id: { in: [...wanted.keys()] } }, include: { product: true } });
  const lines: PricedLine[] = [];
  for (const [variantId, quantity] of wanted) {
    const v = variants.find((x) => x.id === variantId);
    if (!v || !v.active || !v.product.active) throw new HttpError(409, 'An item in your cart is no longer available. Remove it and try again.', { variantId });
    const label = v.name && v.name !== 'One size' ? `${v.product.name} (${v.name})` : v.product.name;
    if (v.stock !== null && v.stock < quantity) {
      throw new HttpError(409, v.stock <= 0 ? `${label} is sold out.` : `Only ${v.stock} of ${label} left.`, { variantId, available: Math.max(0, v.stock) });
    }
    const unitPriceCents = v.priceCents ?? v.product.priceCents;
    lines.push({ variantId, productId: v.productId, productName: v.product.name, variantName: v.name, slug: v.product.slug, image: v.product.images[0] ?? null, quantity, unitPriceCents, totalCents: unitPriceCents * quantity, weightOz: (v.product.weightOz && v.product.weightOz > 0 ? v.product.weightOz : DEFAULT_ITEM_OZ) * quantity });
  }
  const subtotalCents = lines.reduce((n, l) => n + l.totalCents, 0);
  const free = settings.freeShippingOverCents > 0 && subtotalCents >= settings.freeShippingOverCents;
  const live = await easypostConfigured();
  let shippingCents = free ? 0 : settings.shippingFlatCents;
  let shippingLabel = free ? 'Free shipping' : 'Standard shipping';
  let shippingPending = false;
  let shipping: Quote['shipping'];
  if (live && !choice) {
    // Live rates: nothing to charge until the shopper has an address and picks a service.
    shippingCents = 0; shippingPending = true; shippingLabel = 'Calculated from your address';
  } else if (live && choice) {
    // The browser only names a shipment and a rate; the price is read back from EasyPost.
    // A shipment EasyPost no longer has (or never had) is just a stale choice: ask for rates again.
    const s = await getShipment(choice.shipmentId).catch(() => { throw new HttpError(409, 'That shipping option has expired. Choose a shipping option again.', { shipping: 'expired' }); });
    const rate = s.rates.find((r) => r.id === choice.rateId);
    if (!rate) throw new HttpError(409, 'That shipping option has expired. Choose a shipping option again.', { shipping: 'expired' });
    const expected = (await boxFor(lines.reduce((n, l) => n + l.weightOz, 0))).parcel.weightOz;
    if (Math.abs(s.weightOz - expected) > 0.25) throw new HttpError(409, 'Your cart changed. Choose a shipping option again.', { shipping: 'expired' });
    if (shipZip && s.toZip.slice(0, 5) !== shipZip.slice(0, 5)) throw new HttpError(409, 'Your address changed. Choose a shipping option again.', { shipping: 'expired' });
    shippingCents = shopperPrice(rate.cents, s.rates[0]?.cents ?? rate.cents, free);
    shippingLabel = rateLabel(rate);
    shipping = { shipmentId: choice.shipmentId, rateId: rate.id, carrier: rate.carrier, service: rate.service, labelCents: rate.cents, weightOz: s.weightOz };
  }
  // An account staff marked tax exempt pays no sales tax (lib/exemptions.ts), matched by the order's email.
  const taxExempt = await emailExempt(buyerEmail, 'salesTax');
  const taxed = !taxExempt && settings.taxRateBps > 0 && !!shipState && shipState.toUpperCase() === settings.taxState;
  const taxCents = taxed ? Math.round(((subtotalCents + shippingCents) * settings.taxRateBps) / 10_000) : 0;
  return { lines, subtotalCents, shippingCents, taxCents, taxExempt, totalCents: subtotalCents + shippingCents + taxCents, freeShippingOverCents: settings.freeShippingOverCents, shippingPending, shippingLabel, shipping };
}

/** What the shopper pays for a rate: the label price, except that free shipping covers the cheapest service. */
function shopperPrice(rateCents: number, cheapestCents: number, free: boolean): number {
  return free ? Math.max(0, rateCents - cheapestCents) : rateCents;
}

export interface ShopRate { id: string; label: string; cents: number; days: number | null }

/**
 * Live carrier rates for a cart going to an address. `live: false` means
 * EasyPost is not set up (or could not quote), and the flat rate applies.
 */
export async function shopRates(input: CartLine[], address: Record<string, unknown>): Promise<{ live: boolean; shipmentId?: string; rates: ShopRate[]; note?: string }> {
  if (!(await easypostConfigured())) return { live: false, rates: [] };
  const settings = await getShopSettings();
  const base = await priceCart(input, null, null);
  const free = settings.freeShippingOverCents > 0 && base.subtotalCents >= settings.freeShippingOverCents;
  const { parcel } = await boxFor(base.lines.reduce((n, l) => n + l.weightOz, 0));
  const quoted = await rateShipment(toEasypostAddress(address), parcel, 'shop-cart');
  if (quoted.rates.length === 0) throw new HttpError(400, quoted.messages[0] ? `No carrier could quote that address (${quoted.messages[0]}). Check the address and try again.` : 'No carrier could quote that address. Check the address and try again.');
  const cheapest = quoted.rates[0]!.cents;
  return { live: true, shipmentId: quoted.shipmentId, rates: quoted.rates.slice(0, 8).map((r) => ({ id: r.id, label: rateLabel(r), cents: shopperPrice(r.cents, cheapest, free), days: r.days })) };
}

export interface ShopCheckout {
  email: string;
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string | null;
  city: string;
  region: string;
  postalCode: string;
  phone?: string | null;
  lines: CartLine[];
  /** The carrier rate picked at checkout; required while live rates are on. */
  shipping?: ShippingChoice | null;
}

/** Create the unpaid order for a cart and hand back the page it is paid on. */
export async function createShopOrder(c: ShopCheckout): Promise<{ number: string; payUrl: string; totalCents: number }> {
  const settings = await getShopSettings();
  if (!settings.enabled) throw new HttpError(503, 'The shop is not taking orders right now.');
  const quote = await priceCart(c.lines, c.region, c.shipping ?? null, c.postalCode, c.email);
  if (quote.shippingPending) throw new HttpError(400, 'Choose a shipping option.');
  if (quote.totalCents <= 0) throw new HttpError(400, 'This order has nothing to pay.');
  const address = { firstName: c.firstName, lastName: c.lastName, line1: c.line1, line2: c.line2 || undefined, city: c.city, region: c.region, postalCode: c.postalCode, country: 'US', phone: c.phone || undefined };
  const order = await prisma.order.create({
    data: {
      number: newOrderNumber(),
      email: c.email,
      status: 'PENDING',
      paymentStatus: 'PENDING',
      source: 'shop',
      subtotalCents: quote.subtotalCents,
      shippingCents: quote.shippingCents,
      taxCents: quote.taxCents,
      totalCents: quote.totalCents,
      shippingAddress: address,
      billingAddress: address,
      shippingMethod: quote.shippingLabel,
      // The EasyPost rate the shopper chose, so staff can buy exactly that label.
      shippingQuote: quote.shipping ? { easypostShipmentId: quote.shipping.shipmentId, rateId: quote.shipping.rateId, carrier: quote.shipping.carrier, service: quote.shipping.service, labelCents: quote.shipping.labelCents, weightOz: quote.shipping.weightOz } : undefined,
      items: {
        create: quote.lines.map((l) => ({
          name: l.variantName && l.variantName !== 'One size' ? `${l.productName} (${l.variantName})` : l.productName,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          totalCents: l.totalCents,
          shopVariantId: l.variantId,
          options: { shop: true, slug: l.slug, variant: l.variantName, image: l.image },
        })),
      },
      events: { create: { kind: 'status', toStatus: 'PENDING', message: 'Shop order placed; waiting for payment' } },
    },
  });
  const link = await orderPayLink(order.id, order.number);
  // Same origin whatever the public URL setting says: the browser goes to the path.
  const url = new URL(link);
  return { number: order.number, payUrl: `${url.pathname}${url.search}`, totalCents: order.totalCents };
}

/**
 * A paid shop order takes its copies out of tracked stock. Runs once per
 * order (callers hold the paid compare-and-set). If stock ran out between
 * checkout and payment the count is floored at zero and staff are told on
 * the order, since the money has already been taken.
 */
export async function takeShopStock(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { source: true, items: { select: { name: true, quantity: true, shopVariantId: true } } } });
  if (!order || order.source !== 'shop') return;
  for (const item of order.items) {
    if (!item.shopVariantId) continue;
    const v = await prisma.shopVariant.findUnique({ where: { id: item.shopVariantId }, select: { stock: true } });
    if (!v || v.stock === null) continue;
    const taken = await prisma.shopVariant.updateMany({ where: { id: item.shopVariantId, stock: { gte: item.quantity } }, data: { stock: { decrement: item.quantity } } });
    if (taken.count === 0) {
      await prisma.shopVariant.update({ where: { id: item.shopVariantId }, data: { stock: 0 } });
      await prisma.orderStatusEvent.create({ data: { orderId, kind: 'note', message: `Oversold: ${item.name} x${item.quantity} was paid for with only ${v.stock} in stock. Restock or contact the customer.` } });
    }
  }
}

/** Put a shop order's copies back (a cancelled or refunded paid order). */
export async function returnShopStock(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { source: true, items: { select: { quantity: true, shopVariantId: true } } } });
  if (!order || order.source !== 'shop') return;
  for (const item of order.items) {
    if (!item.shopVariantId) continue;
    await prisma.shopVariant.updateMany({ where: { id: item.shopVariantId, stock: { not: null } }, data: { stock: { increment: item.quantity } } });
  }
}

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "You paid" for a shop order: what was bought, where it is going, and a link back to the order. */
export async function sendShopReceiptEmail(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
  if (!order) return;
  const [name, base] = [await storeName(), await baseUrl()];
  const link = await orderPayLink(order.id, order.number);
  const a = (order.shippingAddress ?? {}) as Record<string, string | undefined>;
  const rows = order.items.map((i) => `<tr><td style="padding:6px 0">${esc(i.name)} &times; ${i.quantity}</td><td style="padding:6px 0;text-align:right">${money(i.totalCents)}</td></tr>`).join('');
  const html = wrap(`
    <h2 style="margin:0 0 .5rem">Thanks for your order!</h2>
    <p>Order <strong>${esc(order.number)}</strong> is paid. We will email you again with tracking when it ships.</p>
    <table style="width:100%;border-collapse:collapse;margin-top:1rem">${rows}
      <tr><td style="padding:6px 0;border-top:1px solid #ddd">Subtotal</td><td style="padding:6px 0;border-top:1px solid #ddd;text-align:right">${money(order.subtotalCents)}</td></tr>
      <tr><td style="padding:6px 0">Shipping</td><td style="padding:6px 0;text-align:right">${order.shippingCents === 0 ? 'Free' : money(order.shippingCents)}</td></tr>
      ${order.taxCents > 0 ? `<tr><td style="padding:6px 0">Tax</td><td style="padding:6px 0;text-align:right">${money(order.taxCents)}</td></tr>` : ''}
      <tr style="font-weight:700"><td style="padding:6px 0">Total</td><td style="padding:6px 0;text-align:right">${money(order.totalCents)}</td></tr>
    </table>
    <p style="margin-top:1rem"><strong>Shipping to</strong><br>${esc([a.firstName, a.lastName].filter(Boolean).join(' '))}<br>${esc(a.line1 ?? '')}${a.line2 ? `<br>${esc(a.line2)}` : ''}<br>${esc(`${a.city ?? ''}, ${a.region ?? ''} ${a.postalCode ?? ''}`)}</p>
    ${btn(link, 'View your order')}
    <p style="color:#666;font-size:.9rem">Questions? Just reply to this email. Shop: ${esc(base)}/shop</p>`, name);
  try {
    const { providerRef } = await sendEmail({ trackClicks: false, to: { email: order.email }, subject: `Your ${name} order ${order.number}`, html, tags: [`order:${order.number}`, 'shop-receipt'] });
    await prisma.orderStatusEvent.create({ data: { orderId, kind: 'email', message: `Receipt sent to ${order.email}${providerRef ? ` (${providerRef})` : ''}` } });
  } catch (e: any) {
    await prisma.orderStatusEvent.create({ data: { orderId, kind: 'email', message: `Failed to send receipt: ${e?.message ?? e}` } });
  }
}

/** A URL-safe slug from a product name. */
export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
}
