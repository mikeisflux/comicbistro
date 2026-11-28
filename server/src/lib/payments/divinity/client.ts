/**
 * The Divinity partner API: one POST endpoint, the operation named by
 * `?action=`. Same contract IndieCrowdfund talks to.
 *
 * Credentials live in Admin → Settings → Payments (encrypted), with the
 * DIVINITY_* env vars as the bootstrap fallback.
 */
import { getSetting } from '../../settings.js';
import { HttpError } from '../../../middleware/error.js';

export interface DivinityConfig {
  apiKey: string;
  partnerId: string;
  webhookSecret: string;
  baseUrl: string;
}

const DEFAULT_API_URL = 'https://divinitycoin.com/internal';

/** What is configured, without throwing: the webhook and the public config read this. */
export async function readDivinityConfig(): Promise<DivinityConfig> {
  const [apiKey, partnerId, webhookSecret, apiUrl] = await Promise.all([
    getSetting<string>('divinity.apiKey'),
    getSetting<string>('divinity.partnerId'),
    getSetting<string>('divinity.webhookSecret'),
    getSetting<string>('divinity.apiUrl'),
  ]);
  // Trim: a stray space or newline from a paste makes a key fail byte-for-byte.
  return {
    apiKey: String(apiKey ?? '').trim(),
    partnerId: String(partnerId ?? '').trim(),
    webhookSecret: String(webhookSecret ?? '').trim(),
    baseUrl: String(apiUrl ?? '').trim() || DEFAULT_API_URL,
  };
}

export async function getDivinityConfig(): Promise<DivinityConfig> {
  const cfg = await readDivinityConfig();
  if (!cfg.apiKey) throw new HttpError(503, 'Card payments are not configured. Set the Divinity credentials in Admin → Settings → Payments.');
  return cfg;
}

/** Divinity's error text sits in different fields depending on which layer refused the call. */
function errorMessage(body: Record<string, unknown>): string | null {
  for (const c of [body.error, body.message, body.detail, body.reason]) {
    if (typeof c === 'string' && c.trim()) return c.trim();
    if (c && typeof c === 'object') {
      const o = c as Record<string, unknown>;
      for (const k of ['message', 'error', 'detail', 'code']) {
        if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).trim();
      }
    }
  }
  return null;
}

const GATEWAY_STATUSES = new Set([502, 503, 504]);
const READ_ONLY_ACTIONS = new Set(['get-checkout-session', 'verify-payment', 'lookup-payment']);

export type DivinityResult =
  | { success: true; data: Record<string, unknown> }
  | { success: false; error: string; code?: string };

export async function callDivinityAPI(action: string, payload: Record<string, unknown>): Promise<DivinityResult> {
  const config = await getDivinityConfig();
  const send = () =>
    fetch(`${config.baseUrl}?action=${encodeURIComponent(action)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'X-Partner-ID': config.partnerId,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });

  try {
    let response = await send();
    // Their gateway answers 502/503/504 for a moment during deploys. A read
    // is safe to send again; writes carry idempotency keys and are not retried here.
    if (GATEWAY_STATUSES.has(response.status) && READ_ONLY_ACTIONS.has(action)) {
      await new Promise((r) => setTimeout(r, 1500));
      response = await send();
    }

    const raw = await response.text();
    let body: Record<string, unknown> = {};
    try {
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch { /* a gateway error page: handled below */ }

    if (!response.ok) {
      const gateway = GATEWAY_STATUSES.has(response.status) || /^\s*<(!doctype|html)/i.test(raw);
      const error = gateway
        ? `The payment service is unavailable (HTTP ${response.status})`
        : errorMessage(body) || raw.slice(0, 300) || `${action} failed with status ${response.status}`;
      const code = gateway ? 'gateway_unavailable' : typeof body.code === 'string' ? body.code : typeof body.errorCode === 'string' ? body.errorCode : undefined;
      console.error(`[divinity] ${action} failed (${response.status}): ${error}`);
      return { success: false, error, code };
    }
    // A 200 can still carry { success: false } for a payload-level refusal.
    if (body.success === false) {
      const error = errorMessage(body) || `${action} reported failure`;
      console.error(`[divinity] ${action} returned success:false: ${error}`);
      return { success: false, error };
    }
    return { success: true, data: body };
  } catch (e: any) {
    if (e instanceof HttpError) throw e;
    console.error(`[divinity] ${action} error:`, e?.message ?? e);
    return { success: false, error: 'The payment service could not be reached. Please try again in a moment.', code: 'network' };
  }
}
