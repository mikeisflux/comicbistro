import { redeemCouponForOrder } from './coupons.js';

/**
 * Everything that follows an order becoming paid, whichever path got it
 * there — the browser's confirm, the payment webhook, staff mark-paid:
 * the discount code, if one was used, counts one more redemption.
 *
 * Callers guard with the paid compare-and-set so this runs once per order.
 * Each step logs and swallows its own failure: a stock hiccup must never
 * undo a payment that already happened.
 */
/** The order status once its money arrives: PENDING becomes PAID; a wholesale order that already shipped stays shipped. */
export function paidStatusFor(status: string): string {
  return status === 'PENDING' || status === 'CANCELLED' ? 'PAID' : status;
}

/**
 * The "you paid" email for whichever kind of order this is: the storefront
 * confirmation, or the wholesale receipt for a shop. Every path that marks an
 * order paid (browser confirm, payment webhook, staff mark-paid) sends through
 * here so a shop never gets the storefront's proofs-and-printing email.
 */
export async function sendPaidReceipt(orderId: string): Promise<void> {
  const { prisma } = await import('../db.js');
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { retailerId: true, source: true } });
  if (o?.source === 'shop') {
    const { sendShopReceiptEmail } = await import('./shop.js');
    await sendShopReceiptEmail(orderId).catch((e: any) => console.warn('[shop] receipt failed:', e?.message ?? e));
    return;
  }
  if (o?.source === 'listing_fee') {
    const { sendListingFeeReceipt } = await import('./pod/listing-fee.js');
    await sendListingFeeReceipt(orderId).catch((e: any) => console.warn('[pod] listing fee receipt failed:', e?.message ?? e));
    return;
  }
  const { sendRetailerReceiptEmail } = await import('./pod/emails.js');
  const { notifyRetailerSystem } = await import('./pod/integration.js');
  notifyRetailerSystem(o?.retailerId, 'order.paid', orderId);
  await sendRetailerReceiptEmail(orderId).catch((e: any) => console.warn('[pod] receipt failed:', e?.message ?? e));
}

export async function settlePaidOrder(orderId: string): Promise<void> {
  await redeemCouponForOrder(orderId).catch((e: any) => console.warn('[coupons] redeem failed:', e?.message ?? e));
  // A paid shop order takes its copies out of stock.
  const { takeShopStock } = await import('./shop.js');
  await takeShopStock(orderId).catch((e: any) => console.warn('[shop] stock update failed:', e?.message ?? e));
  // Owners' imprints carry their own card fees (agreement 4.5).
  const { chargeOwnerCardFees, stampCommissionManager } = await import('./accounting.js');
  // The distribution charge on this order belongs to the shop's manager as of now.
  await stampCommissionManager(orderId).catch((e: any) => console.warn('[accounting] commission stamp failed:', e?.message ?? e));
  await chargeOwnerCardFees(orderId).catch((e: any) => console.warn('[accounting] owner card fees failed:', e?.message ?? e));
  // A paid listing fee clears its series for the catalogs.
  const { onListingFeePaid } = await import('./pod/listing-fee.js');
  await onListingFeePaid(orderId).catch((e: any) => console.warn('[pod] listing fee release failed:', e?.message ?? e));
}
