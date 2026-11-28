import { prisma } from '../db.js';
import { decryptSecret, encryptSecret, maskSecret } from './crypto.js';

/**
 * Keys we treat as secrets: stored encrypted, masked when listing for UI,
 * but returned plaintext when read by server-side services.
 */
export const SECRET_KEYS = new Set<string>([
  'divinity.apiKey',
  'divinity.webhookSecret',
  'sendgrid.apiKey',
  'easypost.apiKey',
  'easypost.webhookSecret',
  'sendgrid.inboundSecret',
  'recaptcha.secretKey',
  'r2.accessKeyId',
  'r2.secretAccessKey',
]);

/**
 * Known setting keys that the admin UI renders. The UI can add arbitrary keys,
 * but these get labels/sections and have server-side readers.
 */
export const SETTING_KEYS = {
  store: {
    name: 'store.name',
    email: 'store.email',
    phone: 'store.phone',
    addressLine1: 'store.addressLine1',
    addressLine2: 'store.addressLine2',
    city: 'store.city',
    region: 'store.region',
    postalCode: 'store.postalCode',
    country: 'store.country',
    logoUrl: 'store.logoUrl',
    currency: 'store.currency',
    publicUrl: 'store.publicUrl',
  },
  divinity: {
    apiKey: 'divinity.apiKey',
    partnerId: 'divinity.partnerId',
    webhookSecret: 'divinity.webhookSecret',
    apiUrl: 'divinity.apiUrl', // optional override of the partner API endpoint
  },
  r2: {
    enabled: 'r2.enabled',
    accountId: 'r2.accountId',
    accessKeyId: 'r2.accessKeyId',
    secretAccessKey: 'r2.secretAccessKey',
    bucket: 'r2.bucket',
    endpoint: 'r2.endpoint',           // optional override
    publicBaseUrl: 'r2.publicBaseUrl', // public/custom domain for the bucket
  },
  sendgrid: {
    apiKey: 'sendgrid.apiKey',
    fromEmail: 'sendgrid.fromEmail',
    fromName: 'sendgrid.fromName',
    replyTo: 'sendgrid.replyTo',
    // The Event Webhook's verification key (a public key, shown by SendGrid).
    webhookPublicKey: 'sendgrid.webhookPublicKey',
    // A secret we choose; it rides in the Inbound Parse URL as ?key=.
    inboundSecret: 'sendgrid.inboundSecret',
    testMode: 'sendgrid.testMode',
    // Appended to every reply sent from the inbox (plain text; blank for none).
    signature: 'sendgrid.signature',
  },
  seo: {
    siteTitleTemplate: 'seo.siteTitleTemplate',
    defaultMetaDescription: 'seo.defaultMetaDescription',
    robotsPolicy: 'seo.robotsPolicy', // "index" | "noindex"
  },
};

function envFallback(key: string): unknown {
  switch (key) {
    case 'shipping.rateAdjustBps': return Number(process.env.SHIPPING_RATE_ADJUST_BPS ?? 0) || 0;
    case 'shipping.chargeBoxCost': return process.env.SHIPPING_CHARGE_BOX_COST !== 'false';
    case 'divinity.apiKey':        return process.env.DIVINITY_API_KEY ?? '';
    case 'divinity.partnerId':     return process.env.DIVINITY_PARTNER_ID ?? '';
    case 'divinity.webhookSecret': return process.env.DIVINITY_WEBHOOK_SECRET ?? '';
    case 'divinity.apiUrl':        return process.env.DIVINITY_API_URL ?? '';
    case 'r2.enabled':              return process.env.R2_ENABLED === 'true';
    case 'r2.accountId':            return process.env.R2_ACCOUNT_ID ?? '';
    case 'r2.accessKeyId':          return process.env.R2_ACCESS_KEY_ID ?? '';
    case 'r2.secretAccessKey':      return process.env.R2_SECRET_ACCESS_KEY ?? '';
    case 'r2.bucket':               return process.env.R2_BUCKET ?? '';
    case 'r2.endpoint':             return process.env.R2_ENDPOINT ?? '';
    case 'r2.publicBaseUrl':        return process.env.R2_PUBLIC_BASE_URL ?? '';
    case 'sendgrid.apiKey':           return process.env.SENDGRID_API_KEY ?? '';
    case 'sendgrid.fromEmail':        return process.env.SENDGRID_FROM_EMAIL ?? '';
    case 'sendgrid.fromName':         return process.env.SENDGRID_FROM_NAME ?? 'Comic Bistro';
    case 'sendgrid.replyTo':          return process.env.SENDGRID_REPLY_TO ?? '';
    case 'sendgrid.webhookPublicKey': return process.env.SENDGRID_WEBHOOK_PUBLIC_KEY ?? '';
    case 'sendgrid.inboundSecret':    return process.env.SENDGRID_INBOUND_SECRET ?? '';
    case 'sendgrid.testMode':         return process.env.SENDGRID_TEST_MODE === 'true';
    case 'sendgrid.signature':        return process.env.SENDGRID_SIGNATURE ?? '';
    case 'easypost.apiKey':        return process.env.EASYPOST_API_KEY ?? '';
    case 'easypost.webhookSecret': return process.env.EASYPOST_WEBHOOK_SECRET ?? '';
    case 'store.currency':      return 'USD';
    case 'store.country':       return 'US';
    case 'store.publicUrl':     return process.env.PUBLIC_URL ?? '';
    case 'contact.inboundEmail': return process.env.CONTACT_INBOUND_EMAIL ?? '';
    default: return null;
  }
}

/** In-process cache with short TTL to avoid hitting DB for every request. */
const cache = new Map<string, { value: unknown; expiresAt: number }>();
const TTL_MS = 5_000;

function cachePut(key: string, value: unknown) {
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
}

function cacheGet(key: string): unknown | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

export function invalidateSettingsCache() {
  cache.clear();
}

/** Get one setting's raw value (decrypted if secret). Falls back to env. */
export async function getSetting<T = unknown>(key: string, fallback?: T): Promise<T | null> {
  const cached = cacheGet(key);
  if (cached !== undefined) return cached as T;

  const row = await prisma.setting.findUnique({ where: { key } });
  let value: unknown;
  if (row) {
    if (row.encrypted && typeof row.value === 'string') {
      try { value = decryptSecret(row.value); } catch { value = null; }
    } else {
      value = row.value;
    }
  } else {
    value = envFallback(key);
  }
  if (value === undefined || value === null || value === '') {
    value = fallback ?? envFallback(key);
  }
  cachePut(key, value);
  return (value as T) ?? null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  const encrypt = SECRET_KEYS.has(key);
  let storedValue: unknown = value;
  if (encrypt) {
    const asString = typeof value === 'string' ? value : JSON.stringify(value);
    storedValue = encryptSecret(asString);
  }
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: storedValue as any, encrypted: encrypt },
    update: { value: storedValue as any, encrypted: encrypt },
  });
  cache.delete(key);
}

export async function deleteSetting(key: string): Promise<void> {
  await prisma.setting.delete({ where: { key } }).catch(() => undefined);
  cache.delete(key);
}

/** List every setting, with secret values masked, for the admin UI. */
export async function listAllSettings(): Promise<Record<string, unknown>> {
  const rows = await prisma.setting.findMany();
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    if (r.encrypted && typeof r.value === 'string') {
      try { out[r.key] = maskSecret(decryptSecret(r.value)); }
      catch { out[r.key] = null; }
    } else {
      out[r.key] = r.value;
    }
  }
  return out;
}

export async function getR2Config() {
  const keys = [
    'r2.enabled', 'r2.accountId', 'r2.accessKeyId', 'r2.secretAccessKey',
    'r2.bucket', 'r2.endpoint', 'r2.publicBaseUrl',
  ] as const;
  const values = await Promise.all(keys.map((k) => getSetting<string | boolean>(k)));
  const v = (i: number) => String((values[i] as string | undefined) ?? '').trim();
  return {
    enabled: values[0] === true || values[0] === 'true',
    accountId: v(1),
    accessKeyId: v(2),
    secretAccessKey: v(3),
    bucket: v(4),
    endpoint: v(5),
    publicBaseUrl: v(6),
  };
}

/** The checkout pricing rule for shipping (see the `shipping` keys above). */
export async function getShippingPricing(): Promise<{ rateAdjustBps: number; chargeBoxCost: boolean }> {
  const adjust = Number(await getSetting<number | string>('shipping.rateAdjustBps', 0)) || 0;
  const box = await getSetting<boolean | string>('shipping.chargeBoxCost', true);
  return { rateAdjustBps: Math.max(-10_000, Math.min(10_000, Math.round(adjust))), chargeBoxCost: box !== false && box !== 'false' };
}


export async function getSendgridConfig() {
  const [apiKey, fromEmail, fromName, replyTo, webhookPublicKey, inboundSecret, testMode, signature] = await Promise.all([
    getSetting<string>('sendgrid.apiKey'),
    getSetting<string>('sendgrid.fromEmail'),
    getSetting<string>('sendgrid.fromName'),
    getSetting<string>('sendgrid.replyTo'),
    getSetting<string>('sendgrid.webhookPublicKey'),
    getSetting<string>('sendgrid.inboundSecret'),
    getSetting<boolean>('sendgrid.testMode'),
    getSetting<string>('sendgrid.signature'),
  ]);
  // Trim every field: a stray space or newline pasted into the API key is a
  // common cause of a 401 from SendGrid.
  return {
    apiKey: (apiKey ?? '').trim(),
    signature: (signature ?? '').trim(),
    fromEmail: (fromEmail ?? '').trim(),
    fromName: (fromName ?? 'Comic Bistro').trim(),
    replyTo: (replyTo ?? '').trim(),
    webhookPublicKey: (webhookPublicKey ?? '').trim(),
    inboundSecret: (inboundSecret ?? '').trim(),
    testMode: Boolean(testMode),
  };
}
