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
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; };
const isDue = (c: { stage: string; nextFollowUpAt: Date | null }) => !!c.nextFollowUpAt && OPEN.includes(c.stage as CrmStage) && c.nextFollowUpAt <= endOfToday();

const contactBody = z.object({
  kind: z.enum(CRM_KINDS), company: str(160).min(1, 'Give the shop or publisher a name'),
  contactName: opt(120), role: opt(80), email: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().toLowerCase().email('That email address does not look right').max(200).nullable().optional()),
  phone: opt(40), website: opt(200), city: opt(100), region: opt(100), country: opt(60),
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
async function duplicateOf(kind: string, company: string, email: string | null | undefined, notId?: string) {
  const or: Prisma.CrmContactWhereInput[] = [{ kind, company: { equals: company, mode: 'insensitive' } }];
  if (email) or.push({ email: { equals: email, mode: 'insensitive' } });
  return prisma.crmContact.findFirst({ where: { OR: or, ...(notId ? { id: { not: notId } } : {}) }, select: { id: true, company: true, ownerId: true, stage: true } });
}

function present(req: Request, c: Contact & { _count?: { tasks: number } }, names: Map<string, string>) {
  const { inviteToken, ...rest } = c;
  return { ...rest, invited: !!inviteToken, ownerName: c.ownerId ? names.get(c.ownerId) ?? 'Former staff' : null, canEdit: canEdit(req, c), due: isDue(c), openTasks: c._count?.tasks ?? 0 };
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function listWhere(req: Request): Prisma.CrmContactWhereInput {
  const q = String(req.query.q ?? '').trim();
  const kind = String(req.query.kind ?? '');
  const owner = String(req.query.owner ?? '');
  const tag = String(req.query.tag ?? '').trim();
  const stage = String(req.query.stage ?? '');
  const where: Prisma.CrmContactWhereInput = {};
  if ((CRM_KINDS as readonly string[]).includes(kind)) where.kind = kind;
  if ((CRM_STAGES as readonly string[]).includes(stage)) where.stage = stage;
  if (owner === 'me') where.ownerId = req.session!.sub; else if (owner === 'none') where.ownerId = null; else if (owner && owner !== 'all') where.ownerId = owner;
  if (tag) where.tags = { has: tag };
  if (q) where.OR = ['company', 'contactName', 'email', 'phone', 'city', 'region', 'notes'].map((f) => ({ [f]: { contains: q, mode: 'insensitive' } }));
  return where;
}

router.get('/', async (req, res) => {
  const [rows, people] = await Promise.all([
    prisma.crmContact.findMany({ where: listWhere(req), orderBy: [{ updatedAt: 'desc' }], take: 2000, include: { _count: { select: { tasks: { where: { doneAt: null } } } } } }),
    crmPeople(),
  ]);
  const counts = new Map(rows.map((r) => [r.id, r._count]));
  const fresh = (await reconcile(rows)).map((c) => ({ ...c, _count: counts.get(c.id) }));
  const names = new Map(people.map((p) => [p.id, p.name]));
  // The filters' choices come from everything on file, not from the filtered page.
  const all = await prisma.crmContact.findMany({ select: { tags: true, stage: true, ownerId: true, nextFollowUpAt: true, kind: true, confirmedAt: true } });
  const me = req.session!.sub;
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const mine = all.filter((c) => c.ownerId === me);
  res.json({
    contacts: fresh.map((c) => present(req, c, names)),
    people, me, admin: isAdmin(req),
    stages: CRM_STAGES.map((key) => ({ key, label: STAGE_LABELS[key], manual: MANUAL_STAGES.has(key) })),
    tags: [...new Set(all.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b)),
    stats: {
      total: all.length, mine: mine.length,
      open: all.filter((c) => OPEN.includes(c.stage as CrmStage)).length,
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

const COLUMNS = ['Type', 'Company', 'Contact', 'Role', 'Email', 'Phone', 'Website', 'City', 'State', 'Country', 'Stage', 'Priority', 'Source', 'POS', 'Tags', 'Owner', 'Next follow-up', 'Last contacted', 'Notes'] as const;

router.get('/export.csv', async (req, res) => {
  const [rows, people] = await Promise.all([prisma.crmContact.findMany({ where: listWhere(req), orderBy: [{ kind: 'asc' }, { company: 'asc' }] }), crmPeople()]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
  const lines = [COLUMNS.join(','), ...rows.map((c) => [c.kind === 'shop' ? 'Comic shop' : 'Publisher', c.company, c.contactName, c.role, c.email, c.phone, c.website, c.city, c.region, c.country, STAGE_LABELS[c.stage as CrmStage] ?? c.stage, c.priority, c.source, c.posSystem, c.tags.join('; '), c.ownerId ? names.get(c.ownerId) ?? '' : '', day(c.nextFollowUpAt), day(c.lastContactedAt), c.notes].map(csvEscape).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="crm-contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join('\r\n')}\r\n`);
});

/** Bring in a spreadsheet of leads. Headings are matched loosely; rows already on file are skipped. */
router.post('/import', async (req, res) => {
  const body = z.object({ csv: z.string().min(1).max(2_000_000), kind: z.enum(CRM_KINDS).optional(), mine: z.boolean().optional() }).parse(req.body);
  const rows = parseCsv(body.csv).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2) throw new HttpError(400, 'That file needs a heading row and at least one contact.');
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ix = { kind: col('type', 'kind'), company: col('company', 'shop', 'store', 'storename', 'shopname', 'publisher', 'name', 'business'), contact: col('contact', 'contactname', 'owner', 'person'), role: col('role', 'title'), email: col('email', 'emailaddress'), phone: col('phone', 'telephone', 'phonenumber'), website: col('website', 'url', 'site'), city: col('city'), region: col('state', 'region', 'province'), country: col('country'), source: col('source'), pos: col('pos', 'possystem'), tags: col('tags'), notes: col('notes', 'note', 'comments'), priority: col('priority') };
  if (ix.company < 0) throw new HttpError(400, 'No column for the shop or publisher name was found. Name one "Company".');
  const me = await who(req);
  const cell = (r: string[], i: number, max: number) => (i >= 0 ? (r[i] ?? '').trim().slice(0, max) || null : null);
  let added = 0; const skipped: string[] = [];
  for (const r of rows.slice(1, 1001)) {
    const company = cell(r, ix.company, 160);
    if (!company) continue;
    const k = (cell(r, ix.kind, 40) ?? '').toLowerCase();
    const kind = k.includes('pub') ? 'publisher' : k.includes('shop') || k.includes('store') || k.includes('retail') ? 'shop' : body.kind ?? 'shop';
    const rawEmail = cell(r, ix.email, 200)?.toLowerCase() ?? null;
    const email = rawEmail && z.string().email().safeParse(rawEmail).success ? rawEmail : null;
    if (await duplicateOf(kind, company, email)) { skipped.push(company); continue; }
    const pr = (cell(r, ix.priority, 10) ?? '').toLowerCase();
    const c = await prisma.crmContact.create({ data: { kind, company, contactName: cell(r, ix.contact, 120), role: cell(r, ix.role, 80), email, phone: cell(r, ix.phone, 40), website: cell(r, ix.website, 200), city: cell(r, ix.city, 100), region: cell(r, ix.region, 100), country: cell(r, ix.country, 60), source: cell(r, ix.source, 80) ?? 'Imported list', posSystem: cell(r, ix.pos, 80), notes: cell(r, ix.notes, 8000), priority: pr === 'high' || pr === 'low' ? pr : 'normal', tags: (cell(r, ix.tags, 400) ?? '').split(/[;,]/).map((t) => t.trim().slice(0, 30)).filter(Boolean).slice(0, 12), ownerId: body.mine === false ? null : me.id, createdById: me.id } });
    await logActivity(c.id, 'stage', 'Added from an imported list', me);
    added++;
  }
  res.json({ added, skipped: skipped.length, skippedNames: skipped.slice(0, 20) });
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
  if (!force) {
    const dup = await duplicateOf(data.kind, data.company, data.email);
    if (dup) {
      const people = await crmPeople();
      return res.status(409).json({ error: `${dup.company} is already in the CRM${dup.ownerId ? `, with ${people.find((p) => p.id === dup.ownerId)?.name ?? 'another manager'}` : ''}.`, duplicate: dup });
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
  const c = await editable(req, String(req.params.id));
  const body = contactBody.partial().parse(req.body);
  const { stage, ownerId, ...data } = body;
  await checkOwner(req, ownerId, c.ownerId);
  const me = await who(req);
  const update: Prisma.CrmContactUpdateInput = { ...data };
  if (data.company || data.email !== undefined || data.kind) {
    const dup = await duplicateOf(data.kind ?? c.kind, data.company ?? c.company, data.email === undefined ? c.email : data.email, c.id);
    if (dup && (data.email ? true : data.company && data.company.toLowerCase() !== c.company.toLowerCase())) throw new HttpError(409, `${dup.company} is already in the CRM.`);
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
    // Working an unowned contact makes it yours.
    update.ownerId = me.id;
    notes.push(`${me.name} took this contact`);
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
  if (!c.ownerId) update.ownerId = me.id;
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
  if (!c.ownerId) await prisma.crmContact.update({ where: { id: c.id }, data: { ownerId: me.id } });
  const out = await inviteContact(c.id, me, { send: body.send, message: body.message ?? null });
  res.json({ contact: await detail(req, c.id), link: out.link, mail: out.mail });
});

export default router;
