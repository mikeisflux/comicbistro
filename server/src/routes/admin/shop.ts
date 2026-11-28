/**
 * /api/admin/shop: every control for the merch shop. Products and their
 * variants (price, stock, pictures, on/off), shop orders (ship, cancel,
 * record a refund) and the shop's settings. Needs the `shop` permission.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { getShopSettings, returnShopStock, saveShopSettings, slugify } from '../../lib/shop.js';
import { sendShippingNotificationEmail } from '../../lib/order-emails.js';

const router = Router();

const actor = (req: { session?: { sub?: string; email?: string } }) => ({ actorId: req.session?.sub ?? null, actorName: req.session?.email ?? 'staff' });

// ---- Overview numbers for the top of the page ----
router.get('/overview', async (_req, res) => {
  const [products, live, toShip, unpaid, paid] = await Promise.all([
    prisma.shopProduct.count(),
    prisma.shopProduct.count({ where: { active: true } }),
    prisma.order.count({ where: { source: 'shop', status: 'PAID' } }),
    prisma.order.count({ where: { source: 'shop', status: 'PENDING', paymentStatus: 'PENDING' } }),
    prisma.order.aggregate({ where: { source: 'shop', paymentStatus: 'CAPTURED' }, _sum: { totalCents: true }, _count: true }),
  ]);
  const low = await prisma.shopVariant.count({ where: { active: true, stock: { not: null, lte: 3 }, product: { active: true } } });
  res.json({ products, live, toShip, unpaid, lowStock: low, paidOrders: paid._count, salesCents: paid._sum.totalCents ?? 0, settings: await getShopSettings() });
});

// ---- Products ----
router.get('/products', async (_req, res) => {
  const products = await prisma.shopProduct.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], include: { variants: { orderBy: { sortOrder: 'asc' } } } });
  res.json({ products });
});

const variantSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  sku: z.string().trim().max(60).nullable().optional(),
  priceCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  stock: z.number().int().min(0).max(1_000_000).nullable().optional(),
  active: z.boolean().optional(),
});
const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(80).optional(),
  description: z.string().max(5000).nullable().optional(),
  priceCents: z.number().int().min(1, 'Set a price.').max(10_000_000),
  images: z.array(z.string().max(600)).max(12).optional(),
  category: z.string().trim().max(60).nullable().optional(),
  weightOz: z.number().min(0).max(2400).nullable().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  variants: z.array(variantSchema).min(1, 'A product needs at least one option to sell.').max(40),
});

async function freeSlug(wanted: string, exceptId?: string): Promise<string> {
  const base = slugify(wanted);
  for (let n = 0; n < 50; n++) {
    const slug = n === 0 ? base : `${base}-${n + 1}`;
    const clash = await prisma.shopProduct.findUnique({ where: { slug } });
    if (!clash || clash.id === exceptId) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

router.post('/products', async (req, res) => {
  const d = productSchema.parse(req.body);
  const product = await prisma.shopProduct.create({
    data: {
      name: d.name,
      slug: await freeSlug(d.slug || d.name),
      description: d.description?.trim() || null,
      priceCents: d.priceCents,
      images: d.images ?? [],
      category: d.category || null,
      weightOz: d.weightOz || null,
      active: d.active ?? false,
      sortOrder: d.sortOrder ?? 0,
      variants: { create: d.variants.map((v, i) => ({ name: v.name, sku: v.sku || null, priceCents: v.priceCents ?? null, stock: v.stock ?? null, active: v.active ?? true, sortOrder: i })) },
    },
    include: { variants: { orderBy: { sortOrder: 'asc' } } },
  });
  res.status(201).json({ product });
});

router.put('/products/:id', async (req, res) => {
  const id = String(req.params.id);
  const d = productSchema.parse(req.body);
  const existing = await prisma.shopProduct.findUnique({ where: { id }, include: { variants: true } });
  if (!existing) throw new HttpError(404, 'Product not found');
  const keep = new Set(d.variants.map((v) => v.id).filter(Boolean) as string[]);
  const gone = existing.variants.filter((v) => !keep.has(v.id));
  const product = await prisma.$transaction(async (tx) => {
    // A variant that has been ordered stays (switched off) so old orders keep their line; an unused one is removed.
    for (const v of gone) {
      const used = await tx.orderItem.count({ where: { shopVariantId: v.id } });
      if (used > 0) await tx.shopVariant.update({ where: { id: v.id }, data: { active: false, sortOrder: 999 } });
      else await tx.shopVariant.delete({ where: { id: v.id } });
    }
    for (const [i, v] of d.variants.entries()) {
      const data = { name: v.name, sku: v.sku || null, priceCents: v.priceCents ?? null, stock: v.stock ?? null, active: v.active ?? true, sortOrder: i };
      if (v.id && existing.variants.some((x) => x.id === v.id)) await tx.shopVariant.update({ where: { id: v.id }, data });
      else await tx.shopVariant.create({ data: { ...data, productId: id } });
    }
    return tx.shopProduct.update({
      where: { id },
      data: {
        name: d.name,
        slug: d.slug && d.slug !== existing.slug ? await freeSlug(d.slug, id) : existing.slug,
        description: d.description?.trim() || null,
        priceCents: d.priceCents,
        images: d.images ?? [],
        category: d.category || null,
        weightOz: d.weightOz || null,
        active: d.active ?? existing.active,
        sortOrder: d.sortOrder ?? existing.sortOrder,
      },
      include: { variants: { orderBy: { sortOrder: 'asc' } } },
    });
  });
  res.json({ product });
});

// Quick switches from the list, without opening the editor.
router.patch('/products/:id', async (req, res) => {
  const d = z.object({ active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(100_000).optional() }).parse(req.body);
  const product = await prisma.shopProduct.update({ where: { id: String(req.params.id) }, data: d, include: { variants: { orderBy: { sortOrder: 'asc' } } } }).catch(() => null);
  if (!product) throw new HttpError(404, 'Product not found');
  res.json({ product });
});

router.patch('/variants/:id', async (req, res) => {
  const d = z.object({ stock: z.number().int().min(0).max(1_000_000).nullable().optional(), active: z.boolean().optional() }).parse(req.body);
  const variant = await prisma.shopVariant.update({ where: { id: String(req.params.id) }, data: d }).catch(() => null);
  if (!variant) throw new HttpError(404, 'Option not found');
  res.json({ variant });
});

router.delete('/products/:id', async (req, res) => {
  const id = String(req.params.id);
  const used = await prisma.orderItem.count({ where: { shopVariant: { productId: id } } });
  if (used > 0) {
    // It has been sold: take it off the shelf but keep it for the order history.
    await prisma.shopProduct.update({ where: { id }, data: { active: false } });
    return res.json({ ok: true, archived: true });
  }
  await prisma.shopProduct.delete({ where: { id } }).catch(() => { throw new HttpError(404, 'Product not found'); });
  res.json({ ok: true, archived: false });
});

// ---- Orders ----
router.get('/orders', async (req, res) => {
  const filter = String(req.query.filter ?? 'open');
  const where: Record<string, unknown> = { source: 'shop' };
  if (filter === 'to-ship') where.status = 'PAID';
  else if (filter === 'unpaid') Object.assign(where, { status: 'PENDING', paymentStatus: 'PENDING' });
  else if (filter === 'shipped') where.status = { in: ['SHIPPED', 'DELIVERED'] };
  else if (filter === 'closed') where.status = { in: ['CANCELLED', 'REFUNDED'] };
  // Open: anything still in motion, shipped included, so a label just bought stays in view to print.
  else if (filter === 'open') where.status = { in: ['PAID', 'PENDING', 'SHIPPED'] };
  const orders = await prisma.order.findMany({
    where, orderBy: { createdAt: 'desc' }, take: 200,
    include: { items: { select: { id: true, name: true, quantity: true, unitPriceCents: true, totalCents: true } }, payments: { select: { provider: true, providerRef: true, status: true, amountCents: true } } },
  });
  res.json({ orders });
});

async function shopOrder(id: string) {
  const o = await prisma.order.findFirst({ where: { id, source: 'shop' } });
  if (!o) throw new HttpError(404, 'Shop order not found');
  return o;
}

router.post('/orders/:id/ship', async (req, res) => {
  const d = z.object({ carrier: z.string().trim().max(60).nullable().optional(), trackingNumber: z.string().trim().max(120).nullable().optional(), notify: z.boolean().optional() }).parse(req.body ?? {});
  const o = await shopOrder(String(req.params.id));
  if (o.paymentStatus !== 'CAPTURED') throw new HttpError(409, 'This order is not paid yet.');
  if (o.status !== 'PAID' && o.status !== 'SHIPPED') throw new HttpError(409, `This order is ${o.status.toLowerCase()}; it cannot be marked shipped.`);
  await prisma.order.update({
    where: { id: o.id },
    data: {
      status: 'SHIPPED', trackingNumber: d.trackingNumber || o.trackingNumber, shippingMethod: d.carrier || o.shippingMethod,
      events: { create: { kind: 'status', fromStatus: o.status, toStatus: 'SHIPPED', ...actor(req), message: `Shipped${d.carrier ? ` via ${d.carrier}` : ''}${d.trackingNumber ? ` (${d.trackingNumber})` : ''}` } },
    },
  });
  let emailed = false;
  if (d.notify !== false) emailed = await sendShippingNotificationEmail(o.id).catch(() => false);
  res.json({ ok: true, emailed });
});

router.post('/orders/:id/delivered', async (req, res) => {
  const o = await shopOrder(String(req.params.id));
  if (o.status !== 'SHIPPED') throw new HttpError(409, 'Only a shipped order can be marked delivered.');
  await prisma.order.update({ where: { id: o.id }, data: { status: 'DELIVERED', events: { create: { kind: 'status', fromStatus: 'SHIPPED', toStatus: 'DELIVERED', ...actor(req), message: 'Marked delivered' } } } });
  res.json({ ok: true });
});

// An order nobody paid for: close it. Nothing was taken from stock, so nothing goes back.
router.post('/orders/:id/cancel', async (req, res) => {
  const o = await shopOrder(String(req.params.id));
  if (o.paymentStatus === 'CAPTURED') throw new HttpError(409, 'This order is paid. Refund the card first, then record the refund here.');
  if (o.status === 'CANCELLED') return res.json({ ok: true });
  await prisma.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', events: { create: { kind: 'status', fromStatus: o.status, toStatus: 'CANCELLED', ...actor(req), message: 'Canceled by staff (never paid)' } } } });
  res.json({ ok: true });
});

// The money goes back at the payment processor; this records it, closes the order and optionally restocks.
router.post('/orders/:id/refund', async (req, res) => {
  const d = z.object({ reference: z.string().trim().max(120).nullable().optional(), restock: z.boolean().optional() }).parse(req.body ?? {});
  const o = await shopOrder(String(req.params.id));
  if (o.paymentStatus !== 'CAPTURED') throw new HttpError(409, 'This order has no captured payment to refund.');
  await prisma.$transaction([
    prisma.payment.updateMany({ where: { orderId: o.id, status: 'CAPTURED' }, data: { status: 'REFUNDED' } }),
    prisma.order.update({
      where: { id: o.id },
      data: { status: 'REFUNDED', paymentStatus: 'REFUNDED', events: { create: { kind: 'payment', fromStatus: 'CAPTURED', toStatus: 'REFUNDED', ...actor(req), message: `Refund recorded${d.reference ? ` (${d.reference})` : ''}${d.restock ? '; items returned to stock' : ''}` } } },
    }),
  ]);
  if (d.restock) await returnShopStock(o.id);
  res.json({ ok: true });
});

// ---- Settings ----
router.get('/settings', async (_req, res) => res.json({ settings: await getShopSettings() }));
router.put('/settings', async (req, res) => res.json({ settings: await saveShopSettings(req.body) }));

export default router;
