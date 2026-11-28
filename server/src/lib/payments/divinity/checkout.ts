/**
 * Divinity's white-label hosted checkout: we open a session for an amount,
 * the card form (and 3-D Secure, and every processor script) lives on their
 * page, which we embed in an iframe on the order page. Nothing from the
 * processor is loaded on our own origin.
 */
import { callDivinityAPI } from './client.js';

export type CheckoutStatus = 'pending' | 'complete' | 'failed' | 'expired' | 'canceled';

/**
 * "embed": their page in an iframe on ours. "redirect": the browser goes to
 * their page and is sent back with ?session_id=…. Mobile WebKit drops keyboard
 * focus on card inputs nested two frames deep, and in-app browsers block the
 * popup used to work around that, so those get the plain top-level page.
 */
export type CheckoutSurface = 'embed' | 'redirect';

const IOS = /iPhone|iPad|iPod/i;
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Twitter|TwitterAndroid|Line\/|Snapchat|TikTok|musical_ly|Pinterest|; wv\)|GSA\//i;

export function checkoutSurfaceFor(userAgent: string | null | undefined): CheckoutSurface {
  const ua = userAgent || '';
  return IOS.test(ua) || IN_APP.test(ua) ? 'redirect' : 'embed';
}

export interface CreateSessionInput {
  /** Our reference for the charge (the order id); echoed back in payment webhooks. */
  referenceId: string;
  /** The group the charge belongs to on their side (the shop, or "wholesale"). */
  groupId: string;
  platformUserId: string;
  email: string;
  amountCents: number;
  description: string;
  returnUrl: string;
  cancelUrl?: string;
  partnerLogoUrl?: string;
  disableAutoRedirect: boolean;
  idempotencyKey: string;
}

export interface CheckoutSession {
  sessionId: string;
  checkoutUrl: string;
  reused: boolean;
  status?: CheckoutStatus;
}

export async function createCheckoutSession(input: CreateSessionInput): Promise<{ ok: true; session: CheckoutSession } | { ok: false; error: string }> {
  const payload: Record<string, unknown> = {
    mode: 'payment',
    platformUserId: input.platformUserId,
    email: input.email,
    returnUrl: input.returnUrl,
    description: input.description,
    amount: input.amountCents,
    currency: 'usd',
    // The partner API names these after its first integration; they are our
    // order id and the shop it belongs to.
    pledgeId: input.referenceId,
    projectId: input.groupId,
    idempotencyKey: input.idempotencyKey.slice(0, 255),
  };
  if (input.cancelUrl) payload.cancelUrl = input.cancelUrl;
  if (input.partnerLogoUrl) payload.partnerLogoUrl = input.partnerLogoUrl;
  if (input.disableAutoRedirect) payload.disableAutoRedirect = true;

  const r = await callDivinityAPI('create-checkout-session', payload);
  if (!r.success) return { ok: false, error: r.error };
  const d = r.data;
  if (typeof d.sessionId !== 'string' || typeof d.checkoutUrl !== 'string') {
    console.error('[divinity] create-checkout-session returned without a session', Object.keys(d));
    return { ok: false, error: 'The payment service returned an incomplete checkout session.' };
  }
  return {
    ok: true,
    session: {
      sessionId: d.sessionId,
      checkoutUrl: d.checkoutUrl,
      reused: d.reused === true,
      status: typeof d.status === 'string' ? (d.status as CheckoutStatus) : undefined,
    },
  };
}

export interface CheckoutSessionDetails {
  sessionId: string;
  status: CheckoutStatus;
  amountCents: number | null;
  referenceId: string | null;
  paymentIntentId: string | null;
}

/**
 * The authoritative state of a session. Divinity refreshes from the
 * processor before answering, so this is the truth once the payer is done.
 */
export async function getCheckoutSession(sessionId: string): Promise<{ ok: true; session: CheckoutSessionDetails } | { ok: false; error: string }> {
  const r = await callDivinityAPI('get-checkout-session', { sessionId });
  if (!r.success) return { ok: false, error: r.error };
  const s = ((r.data.session ?? r.data) as Record<string, unknown>) ?? {};
  if (typeof s.sessionId !== 'string' || typeof s.status !== 'string') {
    return { ok: false, error: 'The payment service returned an incomplete checkout session.' };
  }
  return {
    ok: true,
    session: {
      sessionId: s.sessionId,
      status: s.status as CheckoutStatus,
      amountCents: typeof s.amount === 'number' ? s.amount : null,
      referenceId: typeof s.pledgeId === 'string' ? s.pledgeId : null,
      paymentIntentId: typeof s.paymentIntentId === 'string' ? s.paymentIntentId : null,
    },
  };
}
