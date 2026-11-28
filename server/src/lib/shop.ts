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
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { getSetting, setSetting } from './settings.js';
import { newOrderNumber } from './checkout-order.js';
import { orderPayLink } from './manual-order.js';
import { sendEmail } from './sendgrid.js';
import { baseUrl, btn, esc, storeName, wrap } from './email-html.js';

export interface ShopSettings {
  /** The shop is visible and takes orders. */
  enabled: boolean;
  /** A line under the shop's title. */
  intro: string;
  /** Flat shipping per order, in cents. */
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

export interface PricedLine { variantId: string; productId: string; productName: string; variantName: string; slug: string; image: string | null; quantity: number; unitPriceCents: number; totalCents: number }

export interface Quote { lines: PricedLine[]; subtotalCents: number; shippingCents: number; taxCents: number; totalCents: number; freeShippingOverCents: number }

/** Price a cart from the database. Throws a 409 naming the line when something cannot be bought. */
export async function priceCart(input: CartLine[], shipState: string | null): Promise<Quote> {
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
    lines.push({ variantId, productId: v.productId, productName: v.product.name, variantName: v.name, slug: v.product.slug, image: v.product.images[0] ?? null, quantity, unitPriceCents, totalCents: unitPriceCents * quantity });
  }
  const subtotalCents = lines.reduce((n, l) => n + l.totalCents, 0);
  const free = settings.freeShippingOverCents > 0 && subtotalCents >= settings.freeShippingOverCents;
  const shippingCents = free ? 0 : settings.shippingFlatCents;
  const taxed = settings.taxRateBps > 0 && !!shipState && shipState.toUpperCase() === settings.taxState;
  const taxCents = taxed ? Math.round(((subtotalCents + shippingCents) * settings.taxRateBps) / 10_000) : 0;
  return { lines, subtotalCents, shippingCents, taxCents, totalCents: subtotalCents + shippingCents + taxCents, freeShippingOverCents: settings.freeShippingOverCents };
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
}

/** Create the unpaid order for a cart and hand back the page it is paid on. */
export async function createShopOrder(c: ShopCheckout): Promise<{ number: string; payUrl: string; totalCents: number }> {
  const settings = await getShopSettings();
  if (!settings.enabled) throw new HttpError(503, 'The shop is not taking orders right now.');
  const quote = await priceCart(c.lines, c.region);
  if (quote.totalCents <= 0) throw new HttpError(400, 'This order has nothing to pay.');
  const address = { firstName: c.firstName, lastName: c.lastName, line1: c.line1, line2: c.line2 || undefined, city: c.city, region: c.region, postalCode: c.postalCode, country: 'US', phone: c.phone || undefined };
  const free = quote.shippingCents === 0;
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
      shippingMethod: free ? 'Free shipping' : 'Standard shipping',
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
