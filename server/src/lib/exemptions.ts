/**
 * Admin exemptions: per-account switches that excuse a person from a charge.
 * Staff set them on the user's page in /admin (Users & access → the account →
 * Admin exemptions); the reason and who changed them are kept on the account.
 *
 *   salesTax    no sales tax on the account's merch shop orders (matched by the order's email)
 *   listingFee  no per-series listing fee for the publisher this account belongs to
 *   commission  no commission on that publisher's wholesale sales
 *
 * A publisher is exempt when any of its member accounts is, or the account
 * whose email is the publisher's contact address. A publisher marked as an
 * owners' imprint (`Partner.ownerImprint`) is always exempt from commission.
 * A publisher can also be excused from listing fees directly, with the switch
 * on its own page in Distribution (`Partner.listingFeeExempt`).
 */
import { prisma } from '../db.js';

export const EXEMPTIONS = [
  { key: 'salesTax', label: 'Sales tax', help: 'No sales tax is added to merch shop orders placed with this account\'s email address. Keep their exemption certificate on file.' },
  { key: 'listingFee', label: 'Title listing fees', help: 'The publisher this account belongs to is not billed the one-time listing fee: approved series go straight into the catalog.' },
  { key: 'commission', label: 'Distribution commission', help: 'No commission is taken on wholesale sales of the publisher this account belongs to. They are paid the full wholesale amount, less printing.' },
] as const;
export type ExemptionKey = (typeof EXEMPTIONS)[number]['key'];
export const EXEMPTION_KEYS = EXEMPTIONS.map((e) => e.key) as ExemptionKey[];
export const isExemptionKey = (k: string): k is ExemptionKey => (EXEMPTION_KEYS as string[]).includes(k);

/** Does the account with this email hold the exemption? (Disabled accounts hold nothing.) */
export async function emailExempt(email: string | null | undefined, key: ExemptionKey): Promise<boolean> {
  const e = String(email ?? '').trim();
  if (!e) return false;
  const n = await prisma.user.count({ where: { email: { equals: e, mode: 'insensitive' }, active: true, exemptions: { has: key } } });
  return n > 0;
}

/** Is this publisher excused, through any of its accounts? Returns the account's email for the record, or null. */
export async function partnerExemptVia(partnerId: string, key: ExemptionKey): Promise<string | null> {
  if (key === 'commission') {
    const own = await prisma.partner.findUnique({ where: { id: partnerId }, select: { ownerImprint: true } });
    if (own?.ownerImprint) return "an owners' imprint";
  }
  if (key === 'listingFee') {
    const own = await prisma.partner.findUnique({ where: { id: partnerId }, select: { listingFeeExempt: true } });
    if (own?.listingFeeExempt) return 'this publisher';
  }
  const member = await prisma.user.findFirst({ where: { partnerId, active: true, exemptions: { has: key } }, select: { email: true } });
  if (member) return member.email;
  const p = await prisma.partner.findUnique({ where: { id: partnerId }, select: { contactEmail: true } });
  if (p?.contactEmail && (await emailExempt(p.contactEmail, key))) return p.contactEmail;
  return null;
}

export async function partnerExempt(partnerId: string, key: ExemptionKey): Promise<boolean> {
  return (await partnerExemptVia(partnerId, key)) !== null;
}

/** Every publisher excused from a charge, for reports that look at many at once. */
export async function exemptPartnerIds(key: ExemptionKey): Promise<Set<string>> {
  const users = await prisma.user.findMany({ where: { active: true, exemptions: { has: key } }, select: { partnerId: true, email: true } });
  const ids = new Set(users.map((u) => u.partnerId).filter((x): x is string => !!x));
  if (key === 'commission') for (const p of await prisma.partner.findMany({ where: { ownerImprint: true }, select: { id: true } })) ids.add(p.id);
  if (key === 'listingFee') for (const p of await prisma.partner.findMany({ where: { listingFeeExempt: true }, select: { id: true } })) ids.add(p.id);
  const emails = users.map((u) => u.email.toLowerCase());
  if (emails.length) {
    const byContact = await prisma.partner.findMany({ where: { contactEmail: { in: emails, mode: 'insensitive' } }, select: { id: true } });
    for (const p of byContact) ids.add(p.id);
  }
  return ids;
}
