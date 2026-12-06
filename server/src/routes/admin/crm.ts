/**
 * The managers' CRM API (/api/admin/crm, permission `pod`).
 *
 * Every manager sees every contact, so two people never pitch the same shop;
 * each contact has one owner, and only the owner or an admin changes it. A
 * contact nobody owns can be taken by whoever works it first.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { csvEscape, parseCsv } from '../../lib/pod/csv.js';
import { ACTIVITY_KINDS, CRM_KINDS, CRM_STAGES, MANUAL_STAGES, STAGE_LABELS, crmPeople, inviteContact, inviteLink, logActivity, reconcile, type Contact, type CrmStage, type Who } from '../../lib/crm.js';
import type { Prisma } from '../../generated/prisma/client.js';

const router = Router();

const str = (max = 500) => z.string().trim().max(max);
const opt = (max = 500) => z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), str(max).nullable().optional());
const when = z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullable().optional());
const OPEN: CrmStage[] = ['lead', 'contacted', 'interested', 'invited'];

const isAdmin = (req: Request) => req.session!.role === 'ADMIN';
async function who(req: Request): Promise<Who & { email: string }> {
  const u = await prisma.user.findUnique({ where: { id: req.session!.sub }, select: { firstName: true, lastName: true, email: true } });
  return { id: req.session!.sub, name: [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || req.session!.email, email: u?.email ?? req.session!.email };
}
const canEdit = (req: Request, c: { ownerId: string | null }) => isAdmin(req) || !c.ownerId || c.ownerId === req.session!.sub;
async function editable(req: Request, id: string): Promise<Contact> {
  const c = await prisma.crmContact.findUnique({ where: { id } });
  if (!c) throw new HttpError(404, 'Contact not found');
  if (!canEdit(req, c)) throw new HttpError(403, 'This contact belongs to another manager. Ask them, or an admin, to hand it over.');
  return c;
}
/**
 * A lead belongs to one manager from the moment they begin contact until it is filled (confirmed) or given up
 * (marked lost, or released). Taking an unclaimed lead is one conditional write, so when two managers reach for
 * the same shop at the same moment exactly one gets it and the other is told who did.
 */
async function claim(c: Contact, me: Who): Promise<boolean> {
  if (c.ownerId) return false;
  const got = await prisma.crmContact.updateMany({ where: { id: c.id, ownerId: null }, data: { ownerId: me.id } });
  if (got.count) { await logActivity(c.id, 'stage', `${me.name} took this lead`, me); return true; }
  const now = await prisma.crmContact.findUnique({ where: { id: c.id }, select: { ownerId: true } });
  if (now?.ownerId === me.id) return false;
  const name = (await crmPeople()).find((p) => p.id === now?.ownerId)?.name ?? 'another manager';
  throw new HttpError(409, `${name} just took this lead. It is theirs until it is confirmed or they give it up.`);
}
/** Leads a manager may hold that they have not yet contacted. It stops one person parking the whole list. */
const UNTOUCHED_LIMIT = 100;
const BULK_LIMIT = 100;
const untouchedHeld = (userId: string) => prisma.crmContact.count({ where: { ownerId: userId, stage: 'lead', lastContactedAt: null } });
const limitText = `You are already holding ${UNTOUCHED_LIMIT} leads you have not contacted yet. Work some of those, or release them, before taking more.`;

const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; };
const isDue = (c: { stage: string; nextFollowUpAt: Date | null }) => !!c.nextFollowUpAt && OPEN.includes(c.stage as CrmStage) && c.nextFollowUpAt <= endOfToday();

const contactBody = z.object({
  kind: z.enum(CRM_KINDS), company: str(160).min(1, 'Give the shop or publisher a name'),
  contactName: opt(120), role: opt(80), email: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().toLowerCase().email('That email address does not look right').max(200).nullable().optional()),
  phone: opt(40), website: opt(300), address: opt(200), postalCode: opt(20), city: opt(100), region: opt(100), country: opt(60),
  priority: z.enum(['low', 'normal', 'high']).optional(), source: opt(80), posSystem: opt(80),
  tags: z.array(str(30).min(1)).max(12).optional(), notes: opt(8000),
  stage: z.enum(CRM_STAGES).optional(), lostReason: opt(300), ownerId: z.string().max(40).nullable().optional(), nextFollowUpAt: when,
});

async function checkOwner(req: Request, ownerId: string | null | undefined, current?: string | null): Promise<void> {
  if (ownerId === undefined || ownerId === (current ?? null)) return;
  const me = req.session!.sub;
  if (!isAdmin(req) && ownerId !== me && !(ownerId === null && current === me)) throw new HttpError(403, 'Only an admin can hand a contact to someone else.');
  if (ownerId && !(await crmPeople()).some((p) => p.id === ownerId)) throw new HttpError(400, 'That person does not have access to the CRM.');
}

/** A contact that looks like one already on file: same email, or same name of the same kind. */
async function duplicateOf(kind: string, company: string, email: string | null | undefined, notId?: string, address?: string | null) {
  // Same name is the same contact unless both carry a street address and they differ (a chain's stores).
  const sameName: Prisma.CrmContactWhereInput = { kind, company: { equals: company, mode: 'insensitive' }, ...(address ? { OR: [{ address: null }, { address: { equals: address, mode: 'insensitive' } }] } : {}) };
  const or: Prisma.CrmContactWhereInput[] = [sameName];
  if (email) or.push({ email: { equals: email, mode: 'insensitive' } });
  return prisma.crmContact.findFirst({ where: { OR: or, ...(notId ? { id: { not: notId } } : {}) }, select: { id: true, company: true, ownerId: true, stage: true }, orderBy: { ownerId: { sort: 'desc', nulls: 'last' } } });
}

function present(req: Request, c: Contact & { _count?: { tasks: number } }, names: Map<string, string>) {
  const { inviteToken, ...rest } = c;
  return { ...rest, invited: !!inviteToken, ownerName: c.ownerId ? names.get(c.ownerId) ?? 'Former staff' : null, canEdit: canEdit(req, c), canReopen: c.stage === 'lost' && !c.retailerId && !c.applicationId, due: isDue(c), openTasks: c._count?.tasks ?? 0 };
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/** Sales regions, worked out from the state so every contact has one, however it got here. */
const REGIONS: Record<string, string[]> = {
  Northeast: ['CT', 'DE', 'MA', 'MD', 'ME', 'NH', 'NJ', 'NY', 'PA', 'RI', 'VT', 'DC'],
  Southeast: ['AL', 'AR', 'FL', 'GA', 'KY', 'LA', 'MS', 'NC', 'SC', 'TN', 'VA', 'WV', 'PR'],
  Midwest: ['IA', 'IL', 'IN', 'KS', 'MI', 'MN', 'MO', 'ND', 'NE', 'OH', 'SD', 'WI'],
  Southwest: ['AZ', 'NM', 'OK', 'TX'],
  West: ['AK', 'CA', 'CO', 'HI', 'ID', 'MT', 'NV', 'OR', 'UT', 'WA', 'WY'],
};
const IN_REGION = Object.values(REGIONS).flat();

function listWhere(req: Request): Prisma.CrmContactWhereInput {
  const q = String(req.query.q ?? '').trim();
  const kind = String(req.query.kind ?? '');
  const owner = String(req.query.owner ?? '');
  const tag = String(req.query.tag ?? '').trim();
  const stage = String(req.query.stage ?? '');
  const state = String(req.query.state ?? '').trim();
  const where: Prisma.CrmContactWhereInput = {};
  if ((CRM_KINDS as readonly string[]).includes(kind)) where.kind = kind;
  if ((CRM_STAGES as readonly string[]).includes(stage)) where.stage = stage;
  if (owner === 'me') where.ownerId = req.session!.sub; else if (owner === 'none') where.ownerId = null; else if (owner && owner !== 'all') where.ownerId = owner;
  if (tag) where.tags = { has: tag };
  if (state) where.region = { equals: state, mode: 'insensitive' };
  const and: Prisma.CrmContactWhereInput[] = [];
  const area = String(req.query.region ?? '');
  if (REGIONS[area]) and.push({ region: { in: REGIONS[area].flatMap((x) => [x, x.toLowerCase()]) } });
  else if (area === 'other') and.push({ OR: [{ region: null }, { region: { notIn: IN_REGION.flatMap((x) => [x, x.toLowerCase()]) } }] });
  const letter = String(req.query.letter ?? '');
  if (/^[a-z]$/i.test(letter)) and.push({ company: { startsWith: letter, mode: 'insensitive' } });
  else if (letter === '0') and.push({ NOT: 'abcdefghijklmnopqrstuvwxyz'.split('').map((l) => ({ company: { startsWith: l, mode: 'insensitive' as const } })) });
  const has = String(req.query.has ?? '');
  if (has === 'email') and.push({ email: { not: null } });
  else if (has === 'phone') and.push({ phone: { not: null } });
  else if (has === 'noemail') and.push({ email: null });
  else if (has === 'none') and.push({ email: null, phone: null });
  if (and.length) where.AND = and;
  if (q) where.OR = ['company', 'contactName', 'email', 'phone', 'city', 'region', 'notes'].map((f) => ({ [f]: { contains: q, mode: 'insensitive' } }));
  return where;
}

router.get('/', async (req, res) => {
  const [rows, people] = await Promise.all([
    prisma.crmContact.findMany({ where: listWhere(req), orderBy: [{ updatedAt: 'desc' }], take: 8000, include: { _count: { select: { tasks: { where: { doneAt: null } } } } } }),
    crmPeople(),
  ]);
  const counts = new Map(rows.map((r) => [r.id, r._count]));
  const fresh = (await reconcile(rows)).map((c) => ({ ...c, _count: counts.get(c.id) }));
  const names = new Map(people.map((p) => [p.id, p.name]));
  // The filters' choices come from everything on file, not from the filtered page.
  const all = await prisma.crmContact.findMany({ select: { tags: true, stage: true, ownerId: true, nextFollowUpAt: true, kind: true, confirmedAt: true, region: true } });
  const me = req.session!.sub;
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const mine = all.filter((c) => c.ownerId === me);
  res.json({
    contacts: fresh.map((c) => present(req, c, names)),
    people, me, admin: isAdmin(req),
    stages: CRM_STAGES.map((key) => ({ key, label: STAGE_LABELS[key], manual: MANUAL_STAGES.has(key) })),
    tags: [...new Set(all.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b)),
    regions: [...Object.keys(REGIONS), 'other'].map((key) => ({ key, states: REGIONS[key] ?? [] })),
    states: [...new Set(all.map((c) => (c.region ?? '').trim().toUpperCase()).filter(Boolean))].sort(),
    stats: {
      total: all.length, mine: mine.length,
      open: all.filter((c) => c.stage === 'contacted' || c.stage === 'interested' || c.stage === 'invited').length,
      leads: all.filter((c) => c.stage === 'lead').length,
      unclaimed: all.filter((c) => !c.ownerId && OPEN.includes(c.stage as CrmStage)).length,
      due: mine.filter(isDue).length,
      applied: all.filter((c) => c.stage === 'applied').length,
      confirmed: all.filter((c) => c.stage === 'confirmed').length,
      confirmedRecently: all.filter((c) => c.stage === 'confirmed' && c.confirmedAt && c.confirmedAt >= monthAgo).length,
      myConfirmed: mine.filter((c) => c.stage === 'confirmed').length,
    },
  });
});

/** The number on the menu: my follow-ups due today or overdue, plus my tasks due. */
router.get('/summary', async (req, res) => {
  const me = req.session!.sub;
  const [followUps, tasks] = await Promise.all([
    prisma.crmContact.count({ where: { ownerId: me, stage: { in: OPEN }, nextFollowUpAt: { lte: endOfToday() } } }),
    prisma.crmTask.count({ where: { ownerId: me, doneAt: null, dueAt: { lte: endOfToday() } } }),
  ]);
  res.json({ due: followUps + tasks, followUps, tasks });
});

const COLUMNS = ['Type', 'Company', 'Contact', 'Role', 'Email', 'Phone', 'Website', 'Address', 'City', 'State', 'Zip', 'Country', 'Stage', 'Priority', 'Source', 'POS', 'Tags', 'Owner', 'Next follow-up', 'Last contacted', 'Notes'] as const;

router.get('/export.csv', async (req, res) => {
  const [rows, people] = await Promise.all([prisma.crmContact.findMany({ where: listWhere(req), orderBy: [{ kind: 'asc' }, { company: 'asc' }] }), crmPeople()]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
  const lines = [COLUMNS.join(','), ...rows.map((c) => [c.kind === 'shop' ? 'Comic shop' : 'Publisher', c.company, c.contactName, c.role, c.email, c.phone, c.website, c.address, c.city, c.region, c.postalCode, c.country, STAGE_LABELS[c.stage as CrmStage] ?? c.stage, c.priority, c.source, c.posSystem, c.tags.join('; '), c.ownerId ? names.get(c.ownerId) ?? '' : '', day(c.nextFollowUpAt), day(c.lastContactedAt), c.notes].map(csvEscape).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="crm-contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join('\r\n')}\r\n`);
});

/**
 * Bring in a spreadsheet of leads. Headings are matched loosely; a row already on file (same name at the
 * same address or town) is skipped. A "Status" column is read too: Closed rows come in as lost, and any
 * other value (mailed, moved, unknown) becomes a tag so the list can be filtered by it.
 */
router.post('/import', async (req, res) => {
  const body = z.object({ csv: z.string().min(1).max(5_000_000), kind: z.enum(CRM_KINDS).optional(), mine: z.boolean().optional() }).parse(req.body);
  const rows = parseCsv(body.csv).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2) throw new HttpError(400, 'That file needs a heading row and at least one contact.');
  if (rows.length > 10_001) throw new HttpError(400, 'That file has more than 10,000 rows. Split it and import the parts one at a time.');
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ix = { kind: col('type', 'kind'), company: col('company', 'shop', 'store', 'storename', 'shopname', 'publisher', 'name', 'business'), contact: col('contact', 'contactname', 'owner', 'person'), role: col('role', 'title'), email: col('email', 'emailaddress'), phone: col('phone', 'telephone', 'phonenumber'), website: col('website', 'url', 'site'), address: col('address', 'street', 'streetaddress', 'addressline'), city: col('city', 'town'), state: col('state', 'province', 'st'), zip: col('zip', 'zipcode', 'postalcode', 'postcode'), country: col('country'), area: col('region', 'territory', 'area'), source: col('source'), pos: col('pos', 'possystem'), tags: col('tags'), notes: col('notes', 'note', 'comments'), priority: col('priority'), status: col('status') };
  if (ix.company < 0) throw new HttpError(400, 'No column for the shop or publisher name was found. Name one "Company" or "Name".');
  const me = await who(req);
  const cell = (r: string[], i: number, max: number) => (i >= 0 ? (r[i] ?? '').trim().slice(0, max) || null : null);
  // Same name is the same contact, unless both rows carry a street address and the addresses differ (a chain's stores).
  const norm = (x: string | null) => (x ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const seen = new Map<string, Set<string>>();
  const known = (kind: string, company: string, address: string | null) => { const at = seen.get(`${kind}|${norm(company)}`); return !!at && (!norm(address) || at.has('') || at.has(norm(address))); };
  const remember = (kind: string, company: string, address: string | null) => { const k = `${kind}|${norm(company)}`; seen.set(k, (seen.get(k) ?? new Set()).add(norm(address))); };
  for (const c of await prisma.crmContact.findMany({ select: { kind: true, company: true, address: true } })) remember(c.kind, c.company, c.address);
  const batch = `import:${Date.now().toString(36)}`;
  const data: Prisma.CrmContactCreateManyInput[] = [];
  let skipped = 0; let lost = 0;
  for (const r of rows.slice(1)) {
    const company = cell(r, ix.company, 160);
    if (!company) continue;
    const k = (cell(r, ix.kind, 40) ?? '').toLowerCase();
    const kind = k.includes('pub') ? 'publisher' : k.includes('shop') || k.includes('store') || k.includes('retail') ? 'shop' : body.kind ?? 'shop';
    const address = cell(r, ix.address, 200); const city = cell(r, ix.city, 100);
    if (known(kind, company, address)) { skipped++; continue; }
    remember(kind, company, address);
    const rawEmail = cell(r, ix.email, 200)?.toLowerCase() ?? null;
    const email = rawEmail && z.string().email().safeParse(rawEmail).success ? rawEmail : null;
    const pr = (cell(r, ix.priority, 10) ?? '').toLowerCase();
    const status = (cell(r, ix.status, 30) ?? '').toLowerCase();
    const closed = /^(closed|out of business|defunct)/.test(status);
    const tags = (cell(r, ix.tags, 400) ?? '').split(/[;,]/).map((t) => t.trim().slice(0, 30)).filter(Boolean);
    const area = cell(r, ix.area, 30); if (area) tags.push(area);
    if (status && !closed && !/^(open|active|lead|new)$/.test(status)) tags.push(status === 'unknown' ? 'status unknown' : status.slice(0, 30));
    if (closed) lost++;
    data.push({ kind, company, contactName: cell(r, ix.contact, 120), role: cell(r, ix.role, 80), email, phone: cell(r, ix.phone, 40), website: cell(r, ix.website, 300), address, postalCode: cell(r, ix.zip, 20), city, region: cell(r, ix.state, 100), country: cell(r, ix.country, 60), source: cell(r, ix.source, 80) ?? 'Imported list', posSystem: cell(r, ix.pos, 80), notes: cell(r, ix.notes, 8000), priority: pr === 'high' || pr === 'low' ? pr : 'normal', tags: [...new Set(tags)].slice(0, 12), stage: closed ? 'lost' : 'lead', lostReason: closed ? 'Closed down' : null, ownerId: body.mine === false ? null : me.id, createdById: batch });
  }
  for (let i = 0; i < data.length; i += 500) await prisma.crmContact.createMany({ data: data.slice(i, i + 500) });
  // One history line each, then the batch marker gives way to the person who imported.
  const made = await prisma.crmContact.findMany({ where: { createdById: batch }, select: { id: true } });
  for (let i = 0; i < made.length; i += 500) await prisma.crmActivity.createMany({ data: made.slice(i, i + 500).map((c) => ({ contactId: c.id, kind: 'stage', summary: 'Added from an imported list', userId: me.id, userName: me.name })) });
  await prisma.crmContact.updateMany({ where: { createdById: batch }, data: { createdById: me.id } });
  res.json({ added: data.length, skipped, lost });
});

/** One change to many contacts at once, for working a long lead list. Contacts the caller may not change are left alone and counted. */
router.post('/bulk', async (req, res) => {
  const body = z.object({ ids: z.array(z.string().max(40)).min(1).max(5000), action: z.enum(['claim', 'release', 'assign', 'stage', 'tag', 'untag', 'delete']), stage: z.enum(CRM_STAGES).optional(), tag: str(30).optional(), ownerId: z.string().max(40).optional(), lostReason: opt(300) }).parse(req.body);
  const me = await who(req);
  // An admin deals out a whole list; a manager works it a page or two at a time.
  if (!isAdmin(req) && body.ids.length > BULK_LIMIT) throw new HttpError(400, `Change up to ${BULK_LIMIT} contacts at a time.`);
  const found = await prisma.crmContact.findMany({ where: { id: { in: body.ids } } });
  let rows = found.filter((c) => canEdit(req, c));
  const refused = found.length - rows.length;
  let note: string | null = null;
  let held = 0;
  if (body.action === 'claim') {
    rows = rows.filter((c) => !c.ownerId);
    if (!isAdmin(req)) {
      const room = Math.max(0, UNTOUCHED_LIMIT - (await untouchedHeld(me.id!)));
      const fresh = rows.filter((c) => c.stage === 'lead' && !c.lastContactedAt);
      if (fresh.length > room) { const keep = new Set(fresh.slice(0, room).map((c) => c.id)); held = fresh.length - room; rows = rows.filter((c) => keep.has(c.id) || !(c.stage === 'lead' && !c.lastContactedAt)); }
    }
    // Conditional on still being free, so a lead someone took a moment ago is not taken from them.
    const ids = rows.map((c) => c.id);
    await prisma.crmContact.updateMany({ where: { id: { in: ids }, ownerId: null }, data: { ownerId: me.id } });
    const mine = new Set((await prisma.crmContact.findMany({ where: { id: { in: ids }, ownerId: me.id }, select: { id: true } })).map((c) => c.id));
    rows = rows.filter((c) => mine.has(c.id)); note = `${me.name} took this lead`;
  }
  else if (body.action === 'release') { rows = rows.filter((c) => c.ownerId); await prisma.crmContact.updateMany({ where: { id: { in: rows.map((c) => c.id) } }, data: { ownerId: null } }); note = 'Released; nobody owns this contact now'; }
  else if (body.action === 'assign') {
    if (!isAdmin(req)) throw new HttpError(403, 'Only an admin can hand contacts to someone else.');
    const to = (await crmPeople()).find((p) => p.id === body.ownerId);
    if (!to) throw new HttpError(400, 'That person does not have access to the CRM.');
    rows = rows.filter((c) => c.ownerId !== to.id);
    await prisma.crmContact.updateMany({ where: { id: { in: rows.map((c) => c.id) } }, data: { ownerId: to.id } }); note = `Handed to ${to.name}`;
  } else if (body.action === 'stage') {
    const to = body.stage;
    if (!to || !MANUAL_STAGES.has(to)) throw new HttpError(400, 'Contacts reach Applied and Confirmed through their application, not by hand.');
    rows = rows.filter((c) => c.stage !== to && c.stage !== 'applied' && c.stage !== 'confirmed');
    for (const from of [...new Set(rows.map((c) => c.stage))]) {
      const ids = rows.filter((c) => c.stage === from).map((c) => c.id);
      await prisma.crmContact.updateMany({ where: { id: { in: ids } }, data: { stage: to, ...(to === 'lost' ? { nextFollowUpAt: null, lostReason: body.lostReason ?? null } : { lostReason: null }) } });
      await prisma.crmActivity.createMany({ data: ids.map((contactId) => ({ contactId, kind: 'stage', summary: `Moved from ${STAGE_LABELS[from as CrmStage]} to ${STAGE_LABELS[to]}`, userId: me.id, userName: me.name })) });
    }
    // Working an unclaimed lead makes it yours, the same as it does one at a time.
    await prisma.crmContact.updateMany({ where: { id: { in: rows.map((c) => c.id) }, ownerId: null }, data: { ownerId: me.id } });
  } else if (body.action === 'tag' || body.action === 'untag') {
    const tag = body.tag?.trim();
    if (!tag) throw new HttpError(400, 'Name the tag.');
    rows = rows.filter((c) => (body.action === 'tag' ? !c.tags.includes(tag) && c.tags.length < 12 : c.tags.includes(tag)));
    for (const c of rows) await prisma.crmContact.update({ where: { id: c.id }, data: { tags: body.action === 'tag' ? [...c.tags, tag] : c.tags.filter((t) => t !== tag) } });
  } else if (body.action === 'delete') {
    await prisma.crmContact.deleteMany({ where: { id: { in: rows.map((c) => c.id) } } });
  }
  if (note && rows.length) await prisma.crmActivity.createMany({ data: rows.map((c) => ({ contactId: c.id, kind: 'stage', summary: note!, userId: me.id, userName: me.name })) });
  res.json({ changed: rows.length, refused, held, ...(held ? { message: limitText } : {}) });
});

// ---------------------------------------------------------------------------
// Tasks (before /:id so "tasks" is never read as a contact id)
// ---------------------------------------------------------------------------

const taskBody = z.object({ title: str(200).min(1, 'Say what needs doing'), dueAt: when, contactId: z.string().max(40).nullable().optional() });

router.get('/tasks', async (req, res) => {
  const tasks = await prisma.crmTask.findMany({ where: { ownerId: req.session!.sub, OR: [{ doneAt: null }, { doneAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }] }, orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], include: { contact: { select: { id: true, company: true, kind: true } } } });
  res.json({ tasks });
});

router.post('/tasks', async (req, res) => {
  const body = taskBody.parse(req.body);
  if (body.contactId && !(await prisma.crmContact.findUnique({ where: { id: body.contactId }, select: { id: true } }))) throw new HttpError(404, 'Contact not found');
  const task = await prisma.crmTask.create({ data: { title: body.title, dueAt: body.dueAt ?? null, contactId: body.contactId ?? null, ownerId: req.session!.sub }, include: { contact: { select: { id: true, company: true, kind: true } } } });
  res.status(201).json({ task });
});

async function myTask(req: Request) {
  const t = await prisma.crmTask.findUnique({ where: { id: String(req.params.taskId) } });
  if (!t) throw new HttpError(404, 'Task not found');
  if (t.ownerId !== req.session!.sub && !isAdmin(req)) throw new HttpError(403, 'That task belongs to someone else.');
  return t;
}

router.patch('/tasks/:taskId', async (req, res) => {
  const t = await myTask(req);
  const body = z.object({ title: str(200).min(1).optional(), dueAt: when, done: z.boolean().optional() }).parse(req.body);
  const task = await prisma.crmTask.update({ where: { id: t.id }, data: { title: body.title, dueAt: body.dueAt, ...(body.done === undefined ? {} : { doneAt: body.done ? t.doneAt ?? new Date() : null }) }, include: { contact: { select: { id: true, company: true, kind: true } } } });
  res.json({ task });
});

router.delete('/tasks/:taskId', async (req, res) => {
  const t = await myTask(req);
  await prisma.crmTask.delete({ where: { id: t.id } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

async function myActivity(req: Request) {
  const a = await prisma.crmActivity.findUnique({ where: { id: String(req.params.activityId) } });
  if (!a) throw new HttpError(404, 'Entry not found');
  if (a.kind === 'stage') throw new HttpError(400, 'The pipeline history is kept as it happened.');
  if (a.userId !== req.session!.sub && !isAdmin(req)) throw new HttpError(403, 'Only the person who wrote an entry can change it.');
  return a;
}

router.patch('/activities/:activityId', async (req, res) => {
  const a = await myActivity(req);
  const body = z.object({ kind: z.enum(ACTIVITY_KINDS).optional(), summary: str(4000).min(1).optional(), outcome: opt(120), at: z.coerce.date().optional() }).parse(req.body);
  res.json({ activity: await prisma.crmActivity.update({ where: { id: a.id }, data: body }) });
});

router.delete('/activities/:activityId', async (req, res) => {
  const a = await myActivity(req);
  await prisma.crmActivity.delete({ where: { id: a.id } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

router.post('/', async (req, res) => {
  const body = contactBody.extend({ force: z.boolean().optional() }).parse(req.body);
  const { force, stage, ownerId, ...data } = body;
  if (stage && !MANUAL_STAGES.has(stage)) throw new HttpError(400, 'A contact reaches Applied and Confirmed through its application, not by hand.');
  await checkOwner(req, ownerId === undefined ? req.session!.sub : ownerId, null);
  const dup = await duplicateOf(data.kind, data.company, data.email, undefined, data.address);
  if (dup) {
    // Someone else's live lead cannot be worked around by adding it a second time.
    const theirs = !!dup.ownerId && dup.ownerId !== req.session!.sub && dup.stage !== 'lost' && !isAdmin(req);
    if (!force || theirs) {
      const people = await crmPeople();
      const holder = dup.ownerId ? people.find((p) => p.id === dup.ownerId)?.name ?? 'another manager' : null;
      return res.status(409).json({ error: theirs ? `${dup.company} is ${holder}'s lead. It stays theirs until it is confirmed or they give it up.` : `${dup.company} is already in the CRM${holder ? `, with ${holder}` : ', unclaimed. Open it and start working it to make it yours'}.`, duplicate: dup, locked: theirs });
    }
  }
  const me = await who(req);
  const c = await prisma.crmContact.create({ data: { ...data, tags: data.tags ?? [], stage: stage ?? 'lead', ownerId: ownerId === undefined ? me.id : ownerId, createdById: me.id } });
  await logActivity(c.id, 'stage', `Added as a ${c.kind === 'shop' ? 'comic shop' : 'publisher'} lead`, me);
  const [fresh] = await reconcile([c]);
  res.status(201).json({ contact: await detail(req, fresh.id) });
});

async function detail(req: Request, id: string) {
  const found = await prisma.crmContact.findUnique({ where: { id } });
  if (!found) throw new HttpError(404, 'Contact not found');
  const [c] = await reconcile([found]);
  const [activities, tasks, people, retailer, application] = await Promise.all([
    prisma.crmActivity.findMany({ where: { contactId: id }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: 300 }),
    prisma.crmTask.findMany({ where: { contactId: id }, orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] }),
    crmPeople(),
    c.retailerId ? prisma.retailer.findUnique({ where: { id: c.retailerId }, select: { id: true, name: true, status: true, createdAt: true, managerId: true } }) : null,
    c.applicationId ? prisma.partnerApplication.findUnique({ where: { id: c.applicationId }, select: { id: true, name: true, status: true, createdAt: true, reviewedAt: true, partnerId: true } }) : null,
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const me = req.session!.sub;
  const account = retailer ? { type: 'shop' as const, name: retailer.name, status: retailer.status, at: retailer.createdAt, href: `/admin/pod/retailers/${retailer.id}`, managerName: retailer.managerId ? names.get(retailer.managerId) ?? null : null }
    : application ? { type: 'publisher' as const, name: application.name, status: application.status, at: application.createdAt, href: application.partnerId ? `/admin/pod/publishers/${application.partnerId}` : '/admin/pod/publishers?tab=applications', managerName: null }
    : c.partnerId ? { type: 'publisher' as const, name: c.company, status: 'APPROVED', at: c.confirmedAt ?? c.updatedAt, href: `/admin/pod/publishers/${c.partnerId}`, managerName: null } : null;
  return {
    ...present(req, c, names), inviteLink: await inviteLink(c), account,
    activities: activities.map((a) => ({ ...a, mine: a.kind !== 'stage' && (a.userId === me || isAdmin(req)) })),
    tasks: tasks.map((t) => ({ ...t, ownerName: names.get(t.ownerId) ?? 'Former staff', mine: t.ownerId === me || isAdmin(req) })),
  };
}

router.get('/:id', async (req, res) => { res.json({ contact: await detail(req, String(req.params.id)) }); });

router.patch('/:id', async (req, res) => {
  const body = contactBody.partial().parse(req.body);
  const me = await who(req);
  // A lead its manager gave up is free again: anyone may reopen it, and reopening makes it theirs.
  const first = await prisma.crmContact.findUnique({ where: { id: String(req.params.id) } });
  if (first && !canEdit(req, first) && first.stage === 'lost' && !first.retailerId && !first.applicationId && body.stage && body.stage !== 'lost' && MANUAL_STAGES.has(body.stage)) {
    await prisma.crmContact.update({ where: { id: first.id }, data: { stage: body.stage, lostReason: null, ownerId: me.id } });
    await logActivity(first.id, 'stage', `${me.name} reopened this lead and took it (${STAGE_LABELS[body.stage]})`, me);
    return res.json({ contact: await detail(req, first.id) });
  }
  const c = await editable(req, String(req.params.id));
  const { stage, ownerId, ...data } = body;
  await checkOwner(req, ownerId, c.ownerId);
  if (!isAdmin(req) && !c.ownerId && ownerId !== null && c.stage === 'lead' && !c.lastContactedAt && (stage ?? 'lead') === 'lead' && (await untouchedHeld(me.id!)) >= UNTOUCHED_LIMIT) throw new HttpError(409, limitText);
  const update: Prisma.CrmContactUpdateInput = { ...data };
  if (data.company || data.email !== undefined || data.kind) {
    const dup = await duplicateOf(data.kind ?? c.kind, data.company ?? c.company, data.email === undefined ? c.email : data.email, c.id, data.address === undefined ? c.address : data.address);
    if (dup && (data.email && data.email !== c.email ? true : data.company && data.company.toLowerCase() !== c.company.toLowerCase())) throw new HttpError(409, `${dup.company} is already in the CRM.`);
  }
  if (data.kind && data.kind !== c.kind && (c.retailerId || c.applicationId || c.partnerId)) throw new HttpError(400, 'This contact is tied to an application, so its type cannot change.');
  const notes: string[] = [];
  if (stage && stage !== c.stage) {
    if (c.stage === 'applied' || c.stage === 'confirmed') throw new HttpError(400, `This contact is ${STAGE_LABELS[c.stage as CrmStage].toLowerCase()} because of its application. The pipeline follows that record.`);
    if (!MANUAL_STAGES.has(stage)) throw new HttpError(400, 'A contact reaches Applied and Confirmed through its application. Send the invitation and the rest follows on its own.');
    update.stage = stage;
    if (stage === 'lost') update.nextFollowUpAt = null; else update.lostReason = null;
    notes.push(`Moved from ${STAGE_LABELS[c.stage as CrmStage]} to ${STAGE_LABELS[stage]}${stage === 'lost' && data.lostReason ? `: ${data.lostReason}` : ''}`);
  }
  if (ownerId !== undefined && ownerId !== c.ownerId) {
    update.ownerId = ownerId;
    const people = await crmPeople();
    notes.push(ownerId ? (ownerId === me.id ? `${me.name} took this contact` : `Handed to ${people.find((p) => p.id === ownerId)?.name ?? 'another manager'}`) : 'Released; nobody owns this contact now');
  } else if (!c.ownerId && ownerId === undefined) {
    // Working an unclaimed lead makes it yours, unless someone got there first.
    await claim(c, me);
  }
  await prisma.crmContact.update({ where: { id: c.id }, data: update });
  for (const n of notes) await logActivity(c.id, 'stage', n, me);
  res.json({ contact: await detail(req, c.id) });
});

router.delete('/:id', async (req, res) => {
  const c = await editable(req, String(req.params.id));
  await prisma.crmContact.delete({ where: { id: c.id } });
  res.json({ ok: true });
});

router.post('/:id/activities', async (req, res) => {
  const c = await editable(req, String(req.params.id));
  const body = z.object({ kind: z.enum(ACTIVITY_KINDS), summary: str(4000).min(1, 'Write a line about what happened'), outcome: opt(120), at: z.coerce.date().optional(), nextFollowUpAt: when }).parse(req.body);
  const me = await who(req);
  const at = body.at && body.at <= new Date() ? body.at : new Date();
  await claim(c, me);
  await logActivity(c.id, body.kind, body.summary, me, { outcome: body.outcome ?? null, at });
  const update: Prisma.CrmContactUpdateInput = {};
  if (body.kind !== 'note') {
    if (!c.lastContactedAt || at > c.lastContactedAt) update.lastContactedAt = at;
    // The first real conversation moves a lead along on its own.
    if (c.stage === 'lead') { update.stage = 'contacted'; await logActivity(c.id, 'stage', 'Moved from Lead to Contacted', me); }
    // A follow-up that was due is answered by this touch, unless a new one is set below.
    if (c.nextFollowUpAt && c.nextFollowUpAt <= endOfToday() && body.nextFollowUpAt === undefined) update.nextFollowUpAt = null;
  }
  if (body.nextFollowUpAt !== undefined) update.nextFollowUpAt = body.nextFollowUpAt;
  if (Object.keys(update).length) await prisma.crmContact.update({ where: { id: c.id }, data: update });
  res.status(201).json({ contact: await detail(req, c.id) });
});

router.post('/:id/tasks', async (req, res) => {
  const c = await prisma.crmContact.findUnique({ where: { id: String(req.params.id) }, select: { id: true } });
  if (!c) throw new HttpError(404, 'Contact not found');
  const body = taskBody.omit({ contactId: true }).parse(req.body);
  await prisma.crmTask.create({ data: { title: body.title, dueAt: body.dueAt ?? null, contactId: c.id, ownerId: req.session!.sub } });
  res.status(201).json({ contact: await detail(req, c.id) });
});

/** Make (and optionally email) the invitation to apply. The link is what ties the application back to this contact. */
router.post('/:id/invite', async (req, res) => {
  const c = await editable(req, String(req.params.id));
  const body = z.object({ send: z.boolean().default(true), message: opt(2000) }).parse(req.body ?? {});
  const me = await who(req);
  await claim(c, me);
  const out = await inviteContact(c.id, me, { send: body.send, message: body.message ?? null });
  res.json({ contact: await detail(req, c.id), link: out.link, mail: out.mail });
});

export default router;
