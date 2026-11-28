/**
 * The public side of the merch shop: what is for sale, what a cart costs,
 * and checkout. Anyone may buy; no account is needed. Checkout creates the
 * unpaid order and returns the order page, where the card is taken.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { US_STATES, createShopOrder, getShopSettings, priceCart } from '../lib/shop.js';

const router = Router();

/** A product as shoppers see it: only what is live, and stock as "how many can I buy", never the raw count beyond that. */
function present(p: { id: string; slug: string; name: string; description: string | null; priceCents: number; images: string[]; category: string | null; variants: { id: string; name: string; priceCents: number | null; stock: number | null; active: boolean; sortOrder: number }[] }) {
  const variants = p.variants.filter((v) => v.active).sort((a, b) => a.sortOrder - b.sortOrder).map((v) => ({
    id: v.id,
    name: v.name,
    priceCents: v.priceCents ?? p.priceCents,
    // null: not tracked. Otherwise how many are left, capped so the shelf count is not broadcast.
    available: v.stock === null ? null : Math.max(0, Math.min(v.stock, 20)),
  }));
  const prices = variants.map((v) => v.priceCents);
  return {
    id: p.id, slug: p.slug, name: p.name, description: p.description, images: p.images, category: p.category,
    fromCents: prices.length ? Math.min(...prices) : p.priceCents,
    toCents: prices.length ? Math.max(...prices) : p.priceCents,
    soldOut: variants.length === 0 || variants.every((v) => v.available === 0),
    variants,
  };
}

async function requireOpen() {
  const settings = await getShopSettings();
  if (!settings.enabled) throw new HttpError(404, 'The shop is not open yet.');
  return settings;
}

router.get('/', async (_req, res) => {
  const settings = await getShopSettings();
  if (!settings.enabled) return res.json({ enabled: false, products: [] });
  const products = await prisma.shopProduct.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], include: { variants: true } });
  res.json({
    enabled: true,
    intro: settings.intro,
    shippingFlatCents: settings.shippingFlatCents,
    freeShippingOverCents: settings.freeShippingOverCents,
    states: US_STATES,
    products: products.map(present),
  });
});

router.get('/products/:slug', async (req, res) => {
  await requireOpen();
  const p = await prisma.shopProduct.findFirst({ where: { slug: String(req.params.slug), active: true }, include: { variants: true } });
  if (!p) throw new HttpError(404, 'That item is not in the shop.');
  res.json({ product: present(p) });
});

const lines = z.array(z.object({ variantId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(99) })).min(1).max(50);

router.post('/quote', async (req, res) => {
  await requireOpen();
  const body = z.object({ lines, region: z.string().max(2).nullable().optional() }).parse(req.body);
  res.json({ quote: await priceCart(body.lines, body.region ?? null) });
});

const text = (max: number) => z.string().trim().min(1).max(max);
const checkout = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  firstName: text(80),
  lastName: text(80),
  line1: text(160),
  line2: z.string().trim().max(160).nullable().optional(),
  city: text(80),
  region: z.string().trim().toUpperCase().refine((s) => US_STATES.includes(s), 'Choose a U.S. state.'),
  postalCode: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code.'),
  phone: z.string().trim().max(40).nullable().optional(),
  lines,
});

// Each checkout writes an order, so it gets a tighter limit than browsing.
router.post('/orders', rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false }), async (req, res) => {
  const body = checkout.parse(req.body);
  res.status(201).json(await createShopOrder(body));
});

export default router;
