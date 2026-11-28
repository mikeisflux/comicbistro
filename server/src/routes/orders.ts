/**
 * A shop's order as the pay link opens it: whoever holds the link (`?t=`) or
 * the signed-in owner sees it and, while it waits for its money, pays it
 * by card in the checkout embedded on the page.
 */
import { Router, type Request } from 'express';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { verifyOrderView } from '../lib/order-view.js';
import { orderPayable } from '../lib/manual-order.js';
import { checkoutSurfaceFor } from '../lib/payments/divinity/checkout.js';
import { confirmOrderCheckout, startOrderCheckout } from '../lib/payments/divinity/order-payment.js';

const router = Router();

router.get('/:number', async (req, res) => {
  const number = String(req.params.number);
  const sessionUser = req.session?.sub;
  const linkedOrderId = verifyOrderView(req.query.t);
  if (!sessionUser && !linkedOrderId) throw new HttpError(401, 'Not authenticated');
  const order = await prisma.order.findFirst({
    where: {
      number,
      OR: [
        ...(sessionUser ? [{ userId: sessionUser }] : []),
        ...(linkedOrderId ? [{ id: linkedOrderId }] : []),
      ],
    },
    include: {
      items: true,
      payments: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, provider: true, providerRef: true,
          amountCents: true, status: true, createdAt: true,
        },
      },
      events: {
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true, kind: true, message: true,
          fromStatus: true, toStatus: true,
          createdAt: true,
        },
      },
    },
  });
  if (!order) throw new HttpError(404, 'Order not found');
  const payable = await orderPayable(order);
  res.json({ order: { ...order, payable }, viewer: sessionUser && order.userId === sessionUser ? 'owner' : 'link' });
});

// ---- Paying for an order staff set up (the pay link's page) ----
// Whoever holds the link (`?t=`), or the signed-in owner, may pay — and only
// while the order is still waiting for its money.
async function orderForPayer(req: Request, opts: { mustBePayable: boolean } = { mustBePayable: true }) {
  const number = String(req.params.number);
  const sessionUser = req.session?.sub;
  const linkedOrderId = verifyOrderView(req.query.t ?? (req.body as { t?: unknown } | undefined)?.t);
  if (!sessionUser && !linkedOrderId) throw new HttpError(401, 'Not authenticated');
  const order = await prisma.order.findFirst({
    where: {
      number,
      OR: [
        ...(sessionUser ? [{ userId: sessionUser }] : []),
        ...(linkedOrderId ? [{ id: linkedOrderId }] : []),
      ],
    },
  });
  if (!order) throw new HttpError(404, 'Order not found');
  if (opts.mustBePayable && !(await orderPayable(order))) throw new HttpError(409, 'This order is not waiting for a payment.');
  return order;
}

// The order page calls this to open the checkout it embeds. Phones on
// WebKit and in-app browsers get the same checkout as a full page instead.
router.post('/:number/pay/checkout', async (req, res) => {
  const order = await orderForPayer(req);
  const asked = (req.body as { surface?: unknown } | undefined)?.surface;
  const surface = asked === 'embed' || asked === 'redirect' ? asked : checkoutSurfaceFor(req.headers['user-agent']);
  res.json(await startOrderCheckout(order.id, surface));
});

// ...and this when the checkout says it is done (or the payer comes back from
// the full-page checkout with ?session_id=). The answer comes from the
// payment service, never from the browser: a completed session marks the
// order paid, settles the code and sends the receipt.
router.post('/:number/pay/confirm', async (req, res) => {
  const order = await orderForPayer(req, { mustBePayable: false });
  const sessionId = String((req.body as { sessionId?: unknown } | undefined)?.sessionId ?? '');
  if (!sessionId) throw new HttpError(400, 'Which checkout session?');
  res.json(await confirmOrderCheckout(order.id, sessionId));
});


export default router;
