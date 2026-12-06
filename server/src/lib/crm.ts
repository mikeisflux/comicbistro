/**
 * The managers' CRM: the comic shops and publishers a manager is courting,
 * from the first note to a confirmed applicant.
 *
 * The pipeline is  lead → contacted → interested → invited → applied →
 * confirmed, with "lost" to one side. The first four are moved by the
 * manager. The last two are facts, read from the real records: a contact is
 * "applied" when an application exists for it and "confirmed" when that
 * application is approved, so the board can never disagree with the
 * Distribution admin. A contact is tied to its application by the invitation
 * link the manager sent (`CrmContact.inviteToken`), or failing that by email.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { sendEmail } from './sendgrid.js';
import { mailboxOf } from './mailbox.js';
import { baseUrl, btn, esc, storeName, wrap } from './email-html.js';
import type { Prisma } from '../generated/prisma/client.js';

export const CRM_KINDS = ['shop', 'publisher'] as const;
export const CRM_STAGES = ['lead', 'contacted', 'interested', 'invited', 'applied', 'confirmed', 'lost'] as const;
export type CrmStage = (typeof CRM_STAGES)[number];
/** Stages a person may set by hand. "applied" and "confirmed" follow the real application. */
export const MANUAL_STAGES = new Set<CrmStage>(['lead', 'contacted', 'interested', 'invited', 'lost']);
export const STAGE_LABELS: Record<CrmStage, string> = { lead: 'Lead', contacted: 'Contacted', interested: 'Interested', invited: 'Invited to apply', applied: 'Applied', confirmed: 'Confirmed', lost: 'Lost' };
export const ACTIVITY_KINDS = ['call', 'email', 'meeting', 'visit', 'text', 'note'] as const;
const rank = (s: string) => CRM_STAGES.indexOf(s as CrmStage);

export type Contact = Prisma.CrmContactGetPayload<Record<string, never>>;
export interface Who { id: string | null; name: string }

const fullName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

/** Everyone who can work the CRM: admins, and staff holding Distribution. */
export async function crmPeople(): Promise<{ id: string; name: string; email: string; isManager: boolean; admin: boolean }[]> {
  const rows = await prisma.user.findMany({ where: { active: true, OR: [{ role: 'ADMIN' }, { role: 'STAFF', permissions: { has: 'pod' } }] }, select: { id: true, firstName: true, lastName: true, email: true, isManager: true, role: true }, orderBy: [{ firstName: 'asc' }, { email: 'asc' }] });
  return rows.map((u) => ({ id: u.id, name: fullName(u), email: u.email, isManager: u.isManager, admin: u.role === 'ADMIN' }));
}

export async function logActivity(contactId: string, kind: string, summary: string, who: Who, extra: { outcome?: string | null; at?: Date } = {}) {
  return prisma.crmActivity.create({ data: { contactId, kind, summary, outcome: extra.outcome ?? null, at: extra.at ?? new Date(), userId: who.id, userName: who.name } });
}

// ---------------------------------------------------------------------------
// Following the real application
// ---------------------------------------------------------------------------

interface Link { stage: 'applied' | 'confirmed' | 'lost'; retailerId?: string; applicationId?: string; partnerId?: string | null; at: Date; name: string }

/** What the real records say about each contact, in a handful of queries. */
async function linksFor(contacts: Contact[]): Promise<Map<string, Link>> {
  const out = new Map<string, Link>();
  const lower = (s: string | null) => (s ?? '').trim().toLowerCase();
  const shops = contacts.filter((c) => c.kind === 'shop');
  const pubs = contacts.filter((c) => c.kind === 'publisher');
  if (shops.length) {
    // The accounts are few and the lead list can be thousands long, so read the accounts once and match in memory.
    const rows = await prisma.retailer.findMany({ select: { id: true, name: true, status: true, contactEmail: true, createdAt: true }, orderBy: { createdAt: 'desc' } });
    // A chain's stores can share one address, so an account found by email goes to one contact only: the one with its name, else the first.
    const byEmail = new Map<string, Contact[]>();
    for (const c of shops) if (!c.retailerId && c.email) byEmail.set(lower(c.email), [...(byEmail.get(lower(c.email)) ?? []), c]);
    const emailPick = new Map<string, string>();
    for (const x of rows) {
      if (x.status === 'ARCHIVED' || shops.some((c) => c.retailerId === x.id)) continue;
      const group = byEmail.get(lower(x.contactEmail));
      if (!group || [...emailPick.values()].includes(x.id)) continue;
      const pick = group.find((c) => !emailPick.has(c.id) && lower(c.company) === lower(x.name)) ?? group.find((c) => !emailPick.has(c.id));
      if (pick) emailPick.set(pick.id, x.id);
    }
    for (const c of shops) {
      const r = c.retailerId ? rows.find((x) => x.id === c.retailerId) : emailPick.has(c.id) ? rows.find((x) => x.id === emailPick.get(c.id)) : undefined;
      if (r) out.set(c.id, { stage: r.status === 'ACTIVE' ? 'confirmed' : r.status === 'PENDING' ? 'applied' : 'lost', retailerId: r.id, at: r.createdAt, name: r.name });
    }
  }
  if (pubs.length) {
    const [apps, partners] = await Promise.all([
      prisma.partnerApplication.findMany({ select: { id: true, name: true, status: true, contactEmail: true, partnerId: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
      prisma.partner.findMany({ where: { status: { not: 'ARCHIVED' } }, select: { id: true, name: true, contactEmail: true, createdAt: true } }),
    ]);
    for (const c of pubs) {
      const a = (c.applicationId && apps.find((x) => x.id === c.applicationId)) || (!c.applicationId && c.email ? apps.find((x) => lower(x.contactEmail) === lower(c.email)) : undefined);
      if (a) { out.set(c.id, { stage: a.status === 'APPROVED' ? 'confirmed' : a.status === 'PENDING' ? 'applied' : 'lost', applicationId: a.id, partnerId: a.partnerId, at: a.createdAt, name: a.name }); continue; }
      // A publisher staff added by hand has no application; the account itself is the proof.
      const p = c.email ? partners.find((x) => lower(x.contactEmail) === lower(c.email)) : undefined;
      if (p) out.set(c.id, { stage: 'confirmed', partnerId: p.id, at: p.createdAt, name: p.name });
    }
  }
  return out;
}

/**
 * Bring contacts in line with their applications. Stages only move the way
 * the facts point: to "applied" once an application exists, to "confirmed"
 * once it is approved, and to "lost" only when an application the contact was
 * waiting on is turned down. The owner is told each time.
 */
export async function reconcile(contacts: Contact[]): Promise<Contact[]> {
  if (!contacts.length) return contacts;
  const links = await linksFor(contacts);
  const system: Who = { id: null, name: 'Comic Bistro' };
  const out: Contact[] = [];
  for (const c of contacts) {
    const l = links.get(c.id);
    if (!l) { out.push(c); continue; }
    const data: Prisma.CrmContactUpdateInput = {};
    if (l.retailerId && c.retailerId !== l.retailerId) data.retailerId = l.retailerId;
    if (l.applicationId && c.applicationId !== l.applicationId) data.applicationId = l.applicationId;
    if (l.partnerId && c.partnerId !== l.partnerId) data.partnerId = l.partnerId;
    let moved: CrmStage | null = null;
    if (l.stage === 'confirmed' && c.stage !== 'confirmed') moved = 'confirmed';
    else if (l.stage === 'applied' && c.stage !== 'applied' && c.stage !== 'confirmed') moved = 'applied';
    else if (l.stage === 'lost' && c.stage === 'applied') moved = 'lost';
    if (moved) {
      data.stage = moved;
      if (moved !== 'lost') { data.appliedAt = c.appliedAt ?? l.at; data.nextFollowUpAt = null; data.lostReason = null; }
      if (moved === 'confirmed') data.confirmedAt = c.confirmedAt ?? new Date();
      if (moved === 'lost') data.lostReason = 'The application was not approved';
    }
    if (!Object.keys(data).length) { out.push(c); continue; }
    const updated = await prisma.crmContact.update({ where: { id: c.id }, data });
    out.push(updated);
    if (moved) {
      const what = moved === 'applied' ? `Application received${l.name && l.name !== c.company ? ` as "${l.name}"` : ''}. It is waiting for review.` : moved === 'confirmed' ? 'Application approved. The account is open.' : 'The application was not approved.';
      await logActivity(c.id, 'stage', what, system);
      void notifyOwner(updated, moved).catch(() => undefined);
    }
  }
  return out;
}

/** Called when an application comes in or is decided, so the board and the owner hear at once. */
export async function crmApplicationChanged(args: { kind: 'shop' | 'publisher'; email?: string | null; retailerId?: string | null; applicationId?: string | null; inviteToken?: string | null }): Promise<void> {
  try {
    const or: Prisma.CrmContactWhereInput[] = [];
    if (args.inviteToken) or.push({ inviteToken: args.inviteToken });
    if (args.retailerId) or.push({ retailerId: args.retailerId });
    if (args.applicationId) or.push({ applicationId: args.applicationId });
    if (args.email) or.push({ email: { equals: args.email.trim(), mode: 'insensitive' } });
    if (!or.length) return;
    let rows = await prisma.crmContact.findMany({ where: { kind: args.kind, OR: or } });
    // The invitation link is the strongest tie: bind this application to that contact even if the applicant used another email.
    if (args.inviteToken) {
      const invited = rows.find((c) => c.inviteToken === args.inviteToken);
      if (invited) {
        const bind: Prisma.CrmContactUpdateInput = {};
        if (args.retailerId && invited.retailerId !== args.retailerId) bind.retailerId = args.retailerId;
        if (args.applicationId && invited.applicationId !== args.applicationId) bind.applicationId = args.applicationId;
        if (Object.keys(bind).length) rows = rows.map((c) => (c.id === invited.id ? { ...c, ...(bind as Partial<Contact>) } : c));
        if (Object.keys(bind).length) await prisma.crmContact.update({ where: { id: invited.id }, data: bind });
      }
    }
    await reconcile(rows);
  } catch (e) { console.error('[crm] could not follow an application', e); }
}

/** The manager who invited this applicant, if the invitation link was used and its owner is a manager. */
export async function invitingManager(inviteToken: string | null | undefined, kind: 'shop' | 'publisher'): Promise<string | null> {
  if (!inviteToken) return null;
  const c = await prisma.crmContact.findUnique({ where: { inviteToken }, select: { ownerId: true, kind: true } });
  if (!c?.ownerId || c.kind !== kind) return null;
  const u = await prisma.user.findUnique({ where: { id: c.ownerId }, select: { id: true, active: true, isManager: true, role: true } });
  return u && u.active && u.isManager && u.role !== 'CUSTOMER' ? u.id : null;
}

async function notifyOwner(c: Contact, moved: CrmStage): Promise<void> {
  if (!c.ownerId) return;
  const owner = await prisma.user.findUnique({ where: { id: c.ownerId }, select: { email: true, firstName: true, active: true } });
  if (!owner?.active) return;
  const [name, base] = [await storeName(), await baseUrl()];
  const what = c.kind === 'shop' ? 'comic shop' : 'publisher';
  const line = moved === 'applied' ? `<strong>${esc(c.company)}</strong> has applied. The application is waiting for review.`
    : moved === 'confirmed' ? `<strong>${esc(c.company)}</strong> has been approved. Their account is open${c.kind === 'shop' ? ' and they can order from the catalog' : ' and they can list their books'}.`
    : `The application from <strong>${esc(c.company)}</strong> was not approved.`;
  const subject = moved === 'applied' ? `${c.company} applied` : moved === 'confirmed' ? `${c.company} is confirmed` : `${c.company}: application not approved`;
  const html = wrap(`<h2 style="margin:0 0 .5rem">${moved === 'confirmed' ? 'A confirmed applicant' : moved === 'applied' ? 'An application came in' : 'An application was turned down'}</h2><p>${owner.firstName ? `${esc(owner.firstName)}, ` : ''}${line}</p><p style="color:#6B5A45">This ${what} is one of your contacts in the CRM.</p>${btn(`${base}/admin/crm?contact=${c.id}`, 'Open the contact')}`, name);
  await sendEmail({ to: { email: owner.email }, subject, html, trackClicks: false, tags: ['crm'] });
}

// ---------------------------------------------------------------------------
// The invitation
// ---------------------------------------------------------------------------

export async function inviteLink(c: { kind: string; inviteToken: string | null }): Promise<string | null> {
  if (!c.inviteToken) return null;
  return `${await baseUrl()}/apply?as=${c.kind === 'shop' ? 'retailer' : 'publisher'}&invite=${c.inviteToken}`;
}

/** Make the contact's invitation link (once) and, if asked, email it from the manager. */
export async function inviteContact(contactId: string, who: Who & { email?: string | null }, opts: { send: boolean; message?: string | null }) {
  let c = await prisma.crmContact.findUnique({ where: { id: contactId } });
  if (!c) throw new HttpError(404, 'Contact not found');
  if (c.stage === 'applied' || c.stage === 'confirmed') throw new HttpError(400, 'This contact has already applied.');
  if (opts.send && !c.email) throw new HttpError(400, 'Add an email address for this contact first, or copy the link and send it yourself.');
  if (!c.inviteToken) c = await prisma.crmContact.update({ where: { id: c.id }, data: { inviteToken: randomBytes(18).toString('base64url') } });
  const link = (await inviteLink(c))!;
  let mail: { sent: boolean; error?: string } | null = null;
  if (opts.send) {
    const name = await storeName();
    const first = c.contactName?.trim().split(/\s+/)[0];
    const pitch = c.kind === 'shop'
      ? `${esc(name)} is one quarterly catalog of juried independent comics for comic shops: wholesale discounts from the first copy, no minimum order, one box and one invoice. Opening an account is free.`
      : `${esc(name)} puts independent comics in front of comic shops in one juried quarterly catalog. We print to the count shops order, ship, collect and pay you each cycle.`;
    const note = opts.message?.trim() ? `<p style="white-space:pre-wrap;border-left:3px solid #F2B23A;padding-left:.8rem;margin:1rem 0">${esc(opts.message.trim())}</p>` : '';
    const html = wrap(`<h2 style="margin:0 0 .5rem">${c.kind === 'shop' ? 'Your invitation to open a wholesale account' : 'Your invitation to apply as a publisher'}</h2><p>${first ? `Hi ${esc(first)},` : 'Hello,'}</p>${note}<p>${pitch}</p>${btn(link, c.kind === 'shop' ? 'Open your account' : 'Start your application')}<p style="color:#6B5A45;font-size:.9rem">The form is already filled in with what I have for ${esc(c.company)}; change anything that is wrong. ${c.kind === 'publisher' ? 'The catalog is juried, so have a PDF of a finished issue ready. ' : ''}Reply to this email and it comes straight to me.</p><p>${esc(who.name)}<br><span style="color:#6B5A45">${esc(name)}</span></p>`, name);
    // From the manager's own mailbox when they have one, so the answer comes back to them.
    const box = await mailboxOf(who.id);
    try {
      await sendEmail({ to: { email: c.email!, name: c.contactName ?? undefined }, subject: c.kind === 'shop' ? `${c.company}: your ${name} wholesale invitation` : `${c.company}: your invitation to ${name}`, html, trackClicks: false, tags: ['crm-invite'], ...(box ? { from: { email: box.email, name: box.name } } : { headers: who.email ? { 'Reply-To': who.email } : undefined }) });
      mail = { sent: true };
    } catch (e: any) { mail = { sent: false, error: e?.message ?? String(e) }; }
  }
  const data: Prisma.CrmContactUpdateInput = { invitedAt: new Date() };
  if (!opts.send || mail?.sent) {
    if (rank(c.stage) < rank('invited') || c.stage === 'lost') { data.stage = 'invited'; data.lostReason = null; }
    if (opts.send) data.lastContactedAt = new Date();
    c = await prisma.crmContact.update({ where: { id: c.id }, data });
    await logActivity(c.id, 'email', opts.send ? `Invitation to apply emailed to ${c.email}` : 'Invitation link made to send by hand', who);
  }
  return { contact: c, link, mail };
}

/** What the application form is prefilled with for an invitation link. Says nothing a stranger with the link should not see. */
export async function inviteView(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const c = await prisma.crmContact.findUnique({ where: { inviteToken: token } });
  if (!c || c.stage === 'confirmed') return null;
  const owner = c.ownerId ? await prisma.user.findUnique({ where: { id: c.ownerId }, select: { firstName: true, lastName: true } }) : null;
  return { kind: c.kind, company: c.company, contactName: c.contactName, email: c.email, phone: c.phone, website: c.website, address: c.address, postalCode: c.postalCode, city: c.city, region: c.region, posSystem: c.posSystem, invitedBy: owner ? [owner.firstName, owner.lastName].filter(Boolean).join(' ') || null : null };
}

// ---------------------------------------------------------------------------
// "Tell me more" from the public site
// ---------------------------------------------------------------------------

export interface InfoRequest { kind: 'shop' | 'publisher'; company: string; contactName: string; email: string; phone?: string | null; website?: string | null; city?: string | null; region?: string | null; message?: string | null }

const HOT_TAG = 'requested info';
const SITE: Who = { id: null, name: 'Website' };

/**
 * A shop or publisher asked for more information on the public site. They land in the CRM as a hot
 * contact (high priority, Interested) under the right type. Someone already on the list is warmed up
 * in place, and stays with the manager who has them; a new one is free for the first manager to answer.
 */
export async function crmInfoRequest(r: InfoRequest): Promise<void> {
  const email = r.email.toLowerCase();
  const found = await prisma.crmContact.findMany({ where: { OR: [{ email: { equals: email, mode: 'insensitive' } }, { kind: r.kind, company: { equals: r.company, mode: 'insensitive' } }] }, orderBy: { updatedAt: 'desc' } });
  // Prefer the same type with the same email, then the same email, then the same name.
  const old = found.find((c) => c.kind === r.kind && c.email?.toLowerCase() === email) ?? found.find((c) => c.email?.toLowerCase() === email && c.kind === r.kind) ?? found.find((c) => c.kind === r.kind);
  const said = `Asked for more information through the website${r.message ? `: "${r.message.slice(0, 1500)}"` : '.'}`;
  let c: Contact;
  if (old) {
    const warm = old.stage === 'lead' || old.stage === 'contacted' || (old.stage === 'lost' && !old.retailerId && !old.applicationId);
    c = await prisma.crmContact.update({ where: { id: old.id }, data: {
      priority: 'high', tags: [...new Set([...old.tags, HOT_TAG])].slice(0, 12), nextFollowUpAt: old.nextFollowUpAt && old.nextFollowUpAt < new Date() ? old.nextFollowUpAt : new Date(),
      contactName: old.contactName ?? r.contactName, email: old.email ?? email, phone: old.phone ?? r.phone ?? null, website: old.website ?? r.website ?? null, city: old.city ?? r.city ?? null, region: old.region ?? r.region ?? null,
      ...(warm ? { stage: 'interested', lostReason: null } : {}),
    } });
    await logActivity(c.id, 'note', `${r.contactName} ${said.charAt(0).toLowerCase()}${said.slice(1)}`, SITE);
    if (warm) await logActivity(c.id, 'stage', `Moved to Interested: they asked to hear more`, SITE);
  } else {
    c = await prisma.crmContact.create({ data: { kind: r.kind, company: r.company, contactName: r.contactName, email, phone: r.phone ?? null, website: r.website ?? null, city: r.city ?? null, region: r.region ?? null, country: 'US', stage: 'interested', priority: 'high', source: 'Website request', tags: [HOT_TAG], notes: r.message ?? null, nextFollowUpAt: new Date(), ownerId: null } });
    await logActivity(c.id, 'stage', 'Came in from the website asking for more information', SITE);
    if (r.message) await logActivity(c.id, 'note', `${r.contactName} wrote: "${r.message.slice(0, 1500)}"`, SITE);
  }
  // Tell whoever should answer: the manager who has them, or everyone when nobody does.
  const people = await crmPeople();
  const to = c.ownerId ? people.filter((p) => p.id === c.ownerId) : people;
  if (!to.length) return;
  const [name, base] = [await storeName(), await baseUrl()];
  const what = r.kind === 'shop' ? 'comic shop' : 'publisher';
  const where = [r.city, r.region].filter(Boolean).join(', ');
  const html = wrap(`<h2 style="margin:0 0 .5rem">A ${what} wants to hear more</h2><p><strong>${esc(r.company)}</strong>${where ? ` (${esc(where)})` : ''} asked for more information on the website.</p><p>${esc(r.contactName)} · <a href="mailto:${esc(email)}">${esc(email)}</a>${r.phone ? ` · ${esc(r.phone)}` : ''}</p>${r.message ? `<p style="border-left:3px solid #E8A33D;padding-left:.8rem;color:#6B5A45">${esc(r.message)}</p>` : ''}<p style="color:#6B5A45">${c.ownerId ? 'This is one of your contacts in the CRM.' : 'Nobody has this contact yet. The first manager to answer takes it.'}</p>${btn(`${base}/admin/crm?contact=${c.id}`, 'Open the contact')}`, name);
  await Promise.allSettled(to.map((p) => sendEmail({ to: { email: p.email }, subject: `Hot ${what}: ${r.company} asked for more information`, html, trackClicks: false, tags: ['crm'] })));
}
