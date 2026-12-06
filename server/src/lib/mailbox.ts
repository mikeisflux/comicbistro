/**
 * Personal mailboxes. The company has one shared inbox (Admin → Email). A staff member can
 * also be given an address of their own at the same domain (User.mailbox): mail sent to it
 * becomes a conversation only they (and admins) can open, and what they send goes out from it.
 * SendGrid receives every address at the domain, so nothing is set up there per mailbox.
 */
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { getSendgridConfig } from './settings.js';

export interface Mailbox { id: string; email: string; name: string }

/** "Jane <jane@x.com>" → jane@x.com */
export const addressOf = (s: string | null | undefined): string => (/<([^>]+)>/.exec(s ?? '')?.[1] ?? s ?? '').trim().toLowerCase();

const nameOf = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

export async function mailboxOf(userId: string | null | undefined): Promise<Mailbox | null> {
  if (!userId) return null;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, mailbox: true, firstName: true, lastName: true, email: true, active: true, role: true } });
  return u?.mailbox && u.active && u.role !== 'CUSTOMER' ? { id: u.id, email: u.mailbox, name: nameOf(u) } : null;
}

/** Of these addresses, the first that is somebody's mailbox. */
export async function mailboxFor(addresses: (string | null | undefined)[]): Promise<Mailbox | null> {
  const list = [...new Set(addresses.map(addressOf).filter(Boolean))];
  if (!list.length) return null;
  const rows = await prisma.user.findMany({ where: { mailbox: { in: list }, active: true, role: { not: 'CUSTOMER' } }, select: { id: true, mailbox: true, firstName: true, lastName: true, email: true } });
  const hit = list.map((a) => rows.find((u) => u.mailbox === a)).find(Boolean);
  return hit ? { id: hit.id, email: hit.mailbox!, name: nameOf(hit) } : null;
}

export async function allMailboxes(): Promise<Mailbox[]> {
  const rows = await prisma.user.findMany({ where: { mailbox: { not: null }, active: true, role: { not: 'CUSTOMER' } }, select: { id: true, mailbox: true, firstName: true, lastName: true, email: true }, orderBy: { firstName: 'asc' } });
  return rows.map((u) => ({ id: u.id, email: u.mailbox!, name: nameOf(u) }));
}

/** The domain mailboxes live at: the one the site already sends from. */
export async function mailDomain(): Promise<string | null> {
  const cfg = await getSendgridConfig();
  return cfg.fromEmail.includes('@') ? cfg.fromEmail.split('@')[1]!.toLowerCase() : null;
}

// Addresses that belong to the company, or that mail systems expect to exist.
const RESERVED = new Set(['support', 'hello', 'info', 'admin', 'sales', 'billing', 'orders', 'noreply', 'no-reply', 'postmaster', 'abuse', 'mailer-daemon', 'webmaster', 'security', 'press', 'team']);

/** Check an address an admin typed for someone. Returns it cleaned, or throws saying why not. */
export async function checkMailbox(raw: string, userId: string): Promise<string> {
  const domain = await mailDomain();
  if (!domain) throw new HttpError(400, 'Set the "from" address under Settings → Email first; mailboxes use the same domain.');
  const typed = raw.trim().toLowerCase();
  const address = typed.includes('@') ? typed : `${typed}@${domain}`;
  const [local, host] = address.split('@');
  if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(local ?? '')) throw new HttpError(400, 'Use letters, numbers, dots and dashes before the @.');
  if (host !== domain) throw new HttpError(400, `A mailbox has to be at ${domain}, the domain the site receives mail for.`);
  const cfg = await getSendgridConfig();
  if (RESERVED.has(local!) || address === cfg.fromEmail.toLowerCase() || address === (cfg.replyTo ?? '').toLowerCase()) throw new HttpError(400, `${address} belongs to the company inbox. Choose another.`);
  const taken = await prisma.user.findFirst({ where: { mailbox: address, id: { not: userId } }, select: { email: true } });
  if (taken) throw new HttpError(409, `${address} is already ${taken.email}'s mailbox.`);
  return address;
}

/** A free address for this person: first initial and last name (jsmith), then first.last, then numbered. */
export async function suggestMailbox(u: { id: string; firstName: string | null; lastName: string | null; email: string }): Promise<string | null> {
  const domain = await mailDomain();
  if (!domain) return null;
  const clean = (s: string | null) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const first = clean(u.firstName) || clean(u.email.split('@')[0] ?? '');
  const last = clean(u.lastName);
  if (!first) return null;
  const base = last ? `${first[0]}${last}` : first;
  const tries = [base, last ? `${first}.${last}` : '', ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}${n}`)].filter(Boolean);
  for (const t of tries) {
    try { return await checkMailbox(`${t}@${domain}`, u.id); } catch { /* taken or reserved: next */ }
  }
  return null;
}

/** Give a mailbox to everyone in `ids` who has none. Returns what was assigned. */
export async function assignMailboxes(ids: string[]): Promise<{ name: string; mailbox: string }[]> {
  const out: { name: string; mailbox: string }[] = [];
  const users = await prisma.user.findMany({ where: { id: { in: ids }, mailbox: null, active: true, role: { not: 'CUSTOMER' } }, select: { id: true, firstName: true, lastName: true, email: true }, orderBy: { createdAt: 'asc' } });
  for (const u of users) {
    const address = await suggestMailbox(u);
    if (!address) continue;
    await prisma.user.update({ where: { id: u.id }, data: { mailbox: address } });
    out.push({ name: nameOf(u), mailbox: address });
  }
  return out;
}

/** Mail from one of a manager's CRM contacts is written into that contact's history. */
export async function noteCrmEmail(ownerId: string, fromEmail: string, subject: string): Promise<void> {
  const c = await prisma.crmContact.findFirst({ where: { ownerId, email: { equals: fromEmail, mode: 'insensitive' } }, select: { id: true, contactName: true, company: true } });
  if (!c) return;
  await prisma.crmActivity.create({ data: { contactId: c.id, kind: 'email', summary: `They wrote: "${(subject || '(no subject)').slice(0, 200)}"`, userId: null, userName: c.contactName ?? c.company } });
}
