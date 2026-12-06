/**
 * Paying for an order: the card checkout embedded on the order's own page,
 * reached from the emailed pay link.
 *
 * The checkout is Divinity's white-label hosted page in an iframe. The card
 * form, 3-D Secure and every processor script live inside that frame; this
 * page loads none of them. The frame talks to us by postMessage
 * (`ready`, `resize`, `complete`), and whatever it says, the outcome is
 * always read back from our own server before the shop is told anything.
 *
 * iPhones, iPads and in-app browsers cannot be trusted with a card form in a
 * nested frame (the keyboard does not open), so they get the same checkout as
 * a full page and come back here with `?session_id=`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, formatMoney } from '../api/client';

type Surface = 'embed' | 'redirect';
type ConfirmStatus = 'paid' | 'pending' | 'failed' | 'expired' | 'canceled';
interface Checkout { checkoutUrl: string; sessionId: string; surface: Surface; alreadyComplete: boolean }
interface Confirm { status: ConfirmStatus; message?: string }

const NAMESPACE = 'divinitycoin-checkout';
const INITIAL_HEIGHT = 480;

function surfaceForThisBrowser(): Surface {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'redirect';
  // iPadOS reports as a desktop Mac; the touch screen gives it away.
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return 'redirect';
  if (/FBAN|FBAV|FB_IAB|Instagram|Twitter|TwitterAndroid|Line\/|Snapchat|TikTok|musical_ly|Pinterest|; wv\)|GSA\//i.test(ua)) return 'redirect';
  return 'embed';
}

/** `#abc`, `#aabbcc` or `rgb(…)` as six hex digits, or null. */
function toHex(value: string): string | null {
  const v = value.trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = (hex[1] ?? '').toLowerCase();
    return h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v);
  return rgb ? rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('') : null;
}

/** Our colors for the checkout, read from the page's tokens so it follows the site. */
function siteTheme(surface: Surface): { bg: string; text: string; accent: string } {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => toHex(style.getPropertyValue(name)) ?? fallback;
  return {
    bg: surface === 'embed' ? 'ffffff' : token('--bg', 'fffbf3'), // the card it sits in, or the page
    text: token('--ink', '1a1208'),
    accent: token('--brand', 'c8871a'),
  };
}

function themedUrl(checkoutUrl: string, surface: Surface): string {
  try {
    const url = new URL(checkoutUrl);
    const theme = siteTheme(surface);
    url.searchParams.set('bg', theme.bg);
    url.searchParams.set('text', theme.text);
    url.searchParams.set('accent', theme.accent);
    return url.toString();
  } catch {
    return checkoutUrl;
  }
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Payment failed. Please try again.';
}

export function PayOrderCard({ number, viewToken, totalCents, onPaid }: {
  number: string;
  viewToken: string | null;
  totalCents: number;
  onPaid: (status: 'paid' | 'pending') => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<'paid' | 'pending' | null>(null);
  const [surface] = useState<Surface>(surfaceForThisBrowser);
  // A session id in the address bar means the payer just came back from the full-page checkout.
  const [returnedSession] = useState(() => new URLSearchParams(window.location.search).get('session_id'));

  const base = `/orders/${encodeURIComponent(number)}/pay`;
  const q = viewToken ? `?t=${encodeURIComponent(viewToken)}` : '';

  useEffect(() => {
    void fetch('/api/config/payments', { credentials: 'include' })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(`API ${r.status}`))))
      .then((j) => setEnabled(j.enabled === true))
      .catch(() => setEnabled(false));
  }, []);

  const confirm = useCallback((sessionId: string) => api.post<Confirm>(`${base}/confirm${q}`, { sessionId }), [base, q]);

  const finish = useCallback((c: Confirm) => {
    if (c.status === 'paid') {
      setResult('paid');
      onPaid('paid');
    } else if (c.status === 'pending') {
      setResult('pending');
    } else {
      setCheckout(null);
      setError(c.message ?? 'The payment did not go through. Please try again.');
    }
  }, [onPaid]);

  const start = useCallback(async () => {
    setError(null);
    setStarting(true);
    try {
      const c = await api.post<Checkout>(`${base}/checkout${q}`, { surface });
      if (c.alreadyComplete) { finish(await confirm(c.sessionId)); return; }
      if (c.surface === 'redirect') { window.location.assign(themedUrl(c.checkoutUrl, 'redirect')); return; }
      setCheckout(c);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setStarting(false);
    }
  }, [base, q, surface, confirm, finish]);

  // On arrival: settle a checkout the payer is returning from, or open the
  // embedded one straight away. The full-page checkout waits for a click.
  const arrived = useRef(false);
  useEffect(() => {
    if (enabled !== true || arrived.current) return;
    arrived.current = true;
    if (returnedSession) {
      void confirm(returnedSession).then(finish).catch((e) => setError(describeError(e)));
    } else if (surface === 'embed') {
      void start();
    }
  }, [enabled, returnedSession, surface, confirm, finish, start]);

  // A payment still settling: keep asking until it lands.
  useEffect(() => {
    if (result !== 'pending') return;
    const sessionId = checkout?.sessionId ?? returnedSession;
    if (!sessionId) return;
    const timer = setInterval(() => {
      void confirm(sessionId).then((c) => { if (c.status !== 'pending') finish(c); }).catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [result, checkout, returnedSession, confirm, finish]);

  return (
    <section id="pay" className="admin-card pay-order" data-testid="pay-order" aria-label="Pay for this order">
      <div className="spread" style={{ alignItems: 'baseline', flexWrap: 'wrap', gap: '.5rem' }}>
        <h3 style={{ margin: 0 }} data-tip="The full amount due on this order.">Pay {formatMoney(totalCents)}</h3>
        <span className="muted" style={{ fontSize: '.85rem' }} data-tip="Card details are typed into the card processor's secure form and are not stored by this site.">🔒 Secure payment · any major card · no account needed</span>
      </div>
      {result === 'paid' ? (
        <p style={{ margin: '.75rem 0 0', fontWeight: 600, color: '#166534' }}>Paid — thank you! Your confirmation is on its way by email.</p>
      ) : result === 'pending' ? (
        <div style={{ background: '#fff3cd', border: '1px solid #f0d58c', borderRadius: 8, padding: '.75rem 1rem', marginTop: '.75rem', fontSize: '.92rem' }}>
          <strong>Your payment is still being processed.</strong> This page updates by itself, and we’ll email you the moment it clears. Please don’t pay again.
        </div>
      ) : enabled === null ? (
        <p className="muted" style={{ margin: '.75rem 0 0' }}>Loading payment options…</p>
      ) : !enabled ? (
        <p className="muted" style={{ margin: '.75rem 0 0' }}>Online payment isn’t available right now. Reply to the email you received and we’ll sort it out another way.</p>
      ) : (
        <>
          {error && <div className="error" role="alert">{error}</div>}
          {checkout ? (
            <CheckoutFrame
              key={checkout.sessionId}
              checkout={checkout}
              confirm={confirm}
              onDone={finish}
              onError={(message) => { setCheckout(null); setError(message); }}
            />
          ) : starting ? (
            <p className="muted" style={{ margin: '.75rem 0 0' }}>Opening secure checkout…</p>
          ) : (
            <button className="btn" style={{ marginTop: '1rem' }} onClick={() => void start()} data-testid="pay-start" data-tip={surface === 'redirect' ? 'Opens the secure checkout as a full page, then brings you back to this order.' : 'Opens the secure card form here on this page.'}>
              {error ? 'Try again' : surface === 'redirect' ? 'Continue to secure checkout' : `Pay ${formatMoney(totalCents)} by card`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function CheckoutFrame({ checkout, confirm, onDone, onError }: {
  checkout: Checkout;
  confirm: (sessionId: string) => Promise<Confirm>;
  onDone: (c: Confirm) => void;
  onError: (message: string) => void;
}) {
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  const frame = useRef<HTMLIFrameElement>(null);
  const finished = useRef(false);
  // Fixed once: changing an iframe's src reloads it and wipes a half-typed card.
  const [src] = useState(() => themedUrl(checkout.checkoutUrl, 'embed'));
  const [origin] = useState(() => { try { return new URL(checkout.checkoutUrl).origin; } catch { return ''; } });
  const { sessionId } = checkout;

  // The frame's word is a hint; our server asks the payment service for the truth.
  const settle = useCallback(async () => {
    if (finished.current) return;
    finished.current = true;
    try {
      onDone(await confirm(sessionId));
    } catch (e) {
      onError(`We couldn’t verify your payment just now (${describeError(e)}). If your card was charged, this order will show as paid within a few minutes; please don’t pay twice.`);
    }
  }, [confirm, sessionId, onDone, onError]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!origin || event.origin !== origin) return;
      const data = event.data as { namespace?: unknown; type?: unknown; sessionId?: unknown; height?: unknown } | null;
      if (!data || typeof data !== 'object' || data.namespace !== NAMESPACE || data.sessionId !== sessionId) return;
      if (data.type === 'ready') {
        // Sent on every load of the frame (again after 3-D Secure); answer each with our colors.
        const theme = siteTheme('embed');
        frame.current?.contentWindow?.postMessage({ namespace: NAMESPACE, type: 'theme', bg: `#${theme.bg}`, text: `#${theme.text}`, accent: `#${theme.accent}` }, origin);
        setReady(true);
      } else if (data.type === 'resize') {
        if (typeof data.height === 'number' && data.height > 0) setHeight(data.height);
      } else if (data.type === 'complete') {
        void settle();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, sessionId, settle]);

  // Backstop for a `complete` message that never arrives: once the frame has
  // been up a while, ask our server whether the session has ended.
  useEffect(() => {
    if (!ready) return;
    let interval: ReturnType<typeof setInterval> | null = null;
    const poll = async () => {
      if (finished.current) return;
      try {
        const c = await confirm(sessionId);
        if (finished.current || c.status === 'pending') return;
        finished.current = true;
        onDone(c);
      } catch { /* try again next time */ }
    };
    const first = setTimeout(() => { void poll(); interval = setInterval(() => void poll(), 10_000); }, 30_000);
    return () => { clearTimeout(first); if (interval) clearInterval(interval); };
  }, [ready, confirm, sessionId, onDone]);

  return (
    <div style={{ position: 'relative', marginTop: '1rem', maxWidth: 560, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', background: '#fff' }}>
      {!ready && (
        <div className="muted" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,.95)', zIndex: 1 }}>
          Loading secure checkout…
        </div>
      )}
      <iframe
        ref={frame}
        src={src}
        title="Secure checkout"
        allow="payment *; publickey-credentials-get *"
        data-testid="pay-frame"
        style={{ display: 'block', width: '100%', height, border: 'none', transition: 'height 200ms ease' }}
      />
    </div>
  );
}
