/**
 * How a publisher or a manager is paid: bank account, PayPal, Zelle or a
 * mailed check, plus the tax details a 1099 needs. Stored the way
 * IndieCrowdfund stores creators' bank accounts: everything sensitive is
 * AES-256 encrypted at rest in one blob, and only the bank's name and the
 * last four digits are kept in the clear for display.
 *
 * Nobody is shown full numbers after saving, the owner included; to change
 * them they are typed again. An admin can reveal them to send a payment, and
 * every reveal and every change is written to `PayoutAccountAccess`.
 */
import { prisma } from '../db.js';
import { decryptSecret, encryptSecret } from './crypto.js';

export type PayoutOwner = { partnerId: string } | { userId: string };
export const PAYOUT_METHODS = ['bank', 'paypal', 'zelle', 'check', 'other'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];
export const PAYOUT_METHOD_LABELS: Record<PayoutMethod, string> = { bank: 'Bank transfer (ACH)', paypal: 'PayPal', zelle: 'Zelle', check: 'Mailed check', other: 'Other' };

/** Everything inside the encrypted blob. */
export interface PayoutData {
  payeeName: string;
  bankName: string; accountType: 'checking' | 'savings'; routingNumber: string; accountNumber: string;
  paypalEmail: string; zelleContact: string; otherInstructions: string;
  line1: string; line2: string; city: string; state: string; postalCode: string; country: string;
  taxName: string; taxClass: string; taxId: string;
}
const EMPTY: PayoutData = { payeeName: '', bankName: '', accountType: 'checking', routingNumber: '', accountNumber: '', paypalEmail: '', zelleContact: '', otherInstructions: '', line1: '', line2: '', city: '', state: '', postalCode: '', country: 'US', taxName: '', taxClass: '', taxId: '' };

export class PayoutInputError extends Error {}
const digits = (s: string) => s.replace(/\D/g, '');
const last4 = (s: string) => (s.length >= 4 ? s.slice(-4) : s);

/** The ABA checksum every US routing number passes. */
export function validRouting(r: string): boolean {
  if (!/^\d{9}$/.test(r)) return false;
  const d = r.split('').map(Number) as [number, number, number, number, number, number, number, number, number];
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

const where = (o: PayoutOwner) => ('partnerId' in o ? { partnerId: o.partnerId } : { userId: o.userId });
function open(blob: string): PayoutData {
  try { return { ...EMPTY, ...(JSON.parse(decryptSecret(blob)) as Partial<PayoutData>) }; }
  catch { throw new Error('These payout details cannot be read. The site\'s secret key has changed since they were saved; they need to be entered again.'); }
}

export interface PayoutSummary {
  exists: boolean; method: PayoutMethod | null; methodLabel: string | null; payeeName: string;
  /** Safe to show: "Chase ····1234", "PayPal j•••@example.com", "Check to 123 Main St, Austin". */
  display: string; last4: string | null; bankName: string | null; accountType: string | null;
  address: { line1: string; line2: string; city: string; state: string; postalCode: string; country: string };
  taxName: string; taxClass: string; taxIdLast4: string | null;
  /** True when there is enough to pay with. */
  ready: boolean; updatedAt: Date | null; updatedBy: string | null;
}
const maskEmail = (e: string) => { const [a, b] = e.split('@'); return a && b ? `${a.slice(0, 1)}•••@${b}` : '•••'; };

function summarize(row: { method: string; dataEncrypted: string; updatedAt: Date; updatedBy: string | null } | null): PayoutSummary {
  if (!row) return { exists: false, method: null, methodLabel: null, payeeName: '', display: '', last4: null, bankName: null, accountType: null, address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: 'US' }, taxName: '', taxClass: '', taxIdLast4: null, ready: false, updatedAt: null, updatedBy: null };
  const d = open(row.dataEncrypted);
  const method = (PAYOUT_METHODS as readonly string[]).includes(row.method) ? (row.method as PayoutMethod) : 'other';
  const display = method === 'bank' ? `${d.bankName || 'Bank'} ····${last4(d.accountNumber)}`
    : method === 'paypal' ? `PayPal ${maskEmail(d.paypalEmail)}`
    : method === 'zelle' ? `Zelle ${d.zelleContact.includes('@') ? maskEmail(d.zelleContact) : `····${last4(digits(d.zelleContact))}`}`
    : method === 'check' ? `Check to ${[d.line1, d.city].filter(Boolean).join(', ')}`
    : 'Other arrangement';
  const ready = method === 'bank' ? !!(d.routingNumber && d.accountNumber) : method === 'paypal' ? !!d.paypalEmail : method === 'zelle' ? !!d.zelleContact : method === 'check' ? !!(d.line1 && d.city && d.postalCode) : !!d.otherInstructions;
  return {
    exists: true, method, methodLabel: PAYOUT_METHOD_LABELS[method], payeeName: d.payeeName, display,
    last4: method === 'bank' ? last4(d.accountNumber) : null, bankName: method === 'bank' ? d.bankName : null, accountType: method === 'bank' ? d.accountType : null,
    address: { line1: d.line1, line2: d.line2, city: d.city, state: d.state, postalCode: d.postalCode, country: d.country },
    taxName: d.taxName, taxClass: d.taxClass, taxIdLast4: d.taxId ? last4(d.taxId) : null,
    ready: ready && !!d.payeeName, updatedAt: row.updatedAt, updatedBy: row.updatedBy,
  };
}

export async function payoutSummary(owner: PayoutOwner): Promise<PayoutSummary> {
  return summarize(await prisma.payoutAccount.findFirst({ where: where(owner) }));
}

/** Summaries for many owners at once (the lists in admin). Keyed by partner or user id. */
export async function payoutSummaries(kind: 'partner' | 'user', ids: string[]): Promise<Map<string, PayoutSummary>> {
  const rows = await prisma.payoutAccount.findMany({ where: kind === 'partner' ? { partnerId: { in: ids } } : { userId: { in: ids } } });
  const out = new Map<string, PayoutSummary>();
  for (const r of rows) { const id = kind === 'partner' ? r.partnerId : r.userId; if (id) { try { out.set(id, summarize(r)); } catch { /* unreadable: shows as not set */ } } }
  return out;
}

export type PayoutInput = Partial<Record<keyof PayoutData, unknown>> & { method?: unknown };

/**
 * Save payout details. Account number, routing number and tax ID may be left
 * blank on a re-save to keep the ones already stored.
 */
export async function savePayoutAccount(owner: PayoutOwner, input: PayoutInput, actor: { email: string | null; ip?: string | null }): Promise<PayoutSummary> {
  const row = await prisma.payoutAccount.findFirst({ where: where(owner) });
  const old = row ? open(row.dataEncrypted) : EMPTY;
  const str = (k: keyof PayoutData, max: number) => (typeof input[k] === 'string' ? (input[k] as string).trim().slice(0, max) : old[k]);
  const method = String(input.method ?? row?.method ?? '');
  if (!(PAYOUT_METHODS as readonly string[]).includes(method)) throw new PayoutInputError('Choose how you want to be paid.');
  const next: PayoutData = {
    payeeName: str('payeeName', 160) as string,
    bankName: str('bankName', 120) as string,
    accountType: input.accountType === 'savings' ? 'savings' : input.accountType === 'checking' ? 'checking' : old.accountType,
    routingNumber: typeof input.routingNumber === 'string' && input.routingNumber.trim() ? digits(input.routingNumber) : old.routingNumber,
    accountNumber: typeof input.accountNumber === 'string' && input.accountNumber.trim() ? digits(input.accountNumber) : old.accountNumber,
    paypalEmail: (str('paypalEmail', 200) as string).toLowerCase(),
    zelleContact: str('zelleContact', 200) as string,
    otherInstructions: str('otherInstructions', 1000) as string,
    line1: str('line1', 200) as string, line2: str('line2', 200) as string, city: str('city', 120) as string, state: str('state', 60) as string, postalCode: str('postalCode', 20) as string,
    country: ((str('country', 2) as string) || 'US').toUpperCase(),
    taxName: str('taxName', 160) as string, taxClass: str('taxClass', 60) as string,
    taxId: typeof input.taxId === 'string' && input.taxId.trim() ? digits(input.taxId) : old.taxId,
  };
  if (!next.payeeName) throw new PayoutInputError('Enter the name the payment should be made out to.');
  if (method === 'bank') {
    if (!next.bankName) throw new PayoutInputError('Enter the bank\'s name.');
    if (!validRouting(next.routingNumber)) throw new PayoutInputError('That routing number is not valid. It is the nine-digit number at the bottom left of a check.');
    if (!/^\d{4,17}$/.test(next.accountNumber)) throw new PayoutInputError('Enter the account number: 4 to 17 digits.');
  }
  if (method === 'paypal' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next.paypalEmail)) throw new PayoutInputError('Enter the email address of the PayPal account.');
  if (method === 'zelle' && !(next.zelleContact.includes('@') || digits(next.zelleContact).length >= 10)) throw new PayoutInputError('Enter the email address or mobile number registered with Zelle.');
  if (method === 'check' && !(next.line1 && next.city && next.state && next.postalCode)) throw new PayoutInputError('Enter the full mailing address for the check.');
  if (method === 'other' && !next.otherInstructions) throw new PayoutInputError('Tell us how you would like to be paid.');
  if (next.taxId && next.taxId.length !== 9) throw new PayoutInputError('A tax ID (SSN or EIN) has nine digits.');

  const data = { method, dataEncrypted: encryptSecret(JSON.stringify(next)), updatedBy: actor.email };
  const saved = row ? await prisma.payoutAccount.update({ where: { id: row.id }, data }) : await prisma.payoutAccount.create({ data: { ...where(owner), ...data } });
  await prisma.payoutAccountAccess.create({ data: { accountId: saved.id, actorEmail: actor.email, action: row ? 'updated' : 'created', ip: actor.ip ?? null } });
  return summarize(saved);
}

/** The full details, for the person sending the payment. Always logged. */
export async function revealPayoutAccount(owner: PayoutOwner, actor: { email: string | null; ip?: string | null }): Promise<PayoutData & { method: string }> {
  const row = await prisma.payoutAccount.findFirst({ where: where(owner) });
  if (!row) throw new PayoutInputError('No payout details have been entered yet.');
  const data = open(row.dataEncrypted);
  await prisma.payoutAccountAccess.create({ data: { accountId: row.id, actorEmail: actor.email, action: 'viewed', ip: actor.ip ?? null } });
  return { ...data, method: row.method };
}

export async function payoutAccessLog(owner: PayoutOwner): Promise<{ action: string; actorEmail: string | null; createdAt: Date }[]> {
  const row = await prisma.payoutAccount.findFirst({ where: where(owner), select: { id: true } });
  if (!row) return [];
  return prisma.payoutAccountAccess.findMany({ where: { accountId: row.id }, orderBy: { createdAt: 'desc' }, take: 30, select: { action: true, actorEmail: true, createdAt: true } });
}

export async function deletePayoutAccount(owner: PayoutOwner): Promise<void> {
  await prisma.payoutAccount.deleteMany({ where: where(owner) });
}
