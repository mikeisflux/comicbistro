/**
 * The managers' monthly payment (joint venture agreement, section 5.4): each
 * manager is paid the distribution charge collected from their comic shops,
 * monthly, within 15 days after the month ends.
 *
 * When a month ends it is closed: one statement per manager with what they
 * earned, due on the 15th. The manager is emailed their statement and the
 * owners are emailed the list to pay, then reminded three days before the
 * due date, on it, and every three days while anything is late. Paying a
 * statement records the payout and tells the manager. The site holds no bank
 * details and moves no money: a person sends the payment, then marks it paid.
 *
 * Months run on Central time, the business's own clock.
 */
import { prisma } from '../db.js';
import { getSetting, setSetting } from './settings.js';
import { sendEmail } from './sendgrid.js';
import { baseUrl, btn, esc, storeName, wrap } from './email-html.js';
import { getPodSettings } from './pod/settings.js';
import { commissionLines } from './accounting.js';

const ZONE = 'America/Chicago';
const DUE_DAY = 15;
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The wall-clock date in Central time. */
function zoned(d: Date): { y: number; m: number; day: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), day: Number(p.day) };
}
/** The instant a Central-time wall clock reads y-m-d h:00. */
function instant(y: number, m: number, day: number, h = 0): Date {
  const guess = Date.UTC(y, m - 1, day, h);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return new Date(guess - (shown - guess));
}

export interface Month { period: string; label: string; start: Date; end: Date; dueAt: Date }
export function monthOf(period: string): Month {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) throw new Error('A month looks like 2026-11');
  const y = Number(m[1]); const mo = Number(m[2]);
  if (mo < 1 || mo > 12) throw new Error('A month looks like 2026-11');
  const ny = mo === 12 ? y + 1 : y; const nm = mo === 12 ? 1 : mo + 1;
  const next = instant(ny, nm, 1);
  return {
    period, label: new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    start: instant(y, mo, 1), end: new Date(next.getTime() - 1),
    // The end of the 15th of the following month.
    dueAt: new Date(instant(ny, nm, DUE_DAY + 1).getTime() - 1),
  };
}
export function lastMonth(now = new Date()): string {
  const z = zoned(now);
  const y = z.m === 1 ? z.y - 1 : z.y; const m = z.m === 1 ? 12 : z.m - 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}
const dayLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: ZONE });
const personName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

/** Who hears that commission is due: the Distribution notice address and every active admin. */
async function payers(): Promise<string[]> {
  const s = await getPodSettings();
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', active: true }, select: { email: true } });
  const all = [s.notifyEmail || (await getSetting<string>('store.email', '')) || '', ...admins.map((a) => a.email)];
  return [...new Set(all.map((e) => e.trim().toLowerCase()).filter((e) => /.+@.+\..+/.test(e)))];
}
async function mail(to: string, subject: string, html: string, tag: string): Promise<boolean> {
  try { await sendEmail({ to: { email: to }, subject, html: wrap(html, await storeName()), tags: [tag], trackClicks: false }); return true; }
  catch (e: any) { console.warn(`[manager-statements] mail to ${to} failed: ${e?.message ?? e}`); return false; }
}

export interface CloseResult { period: string; label: string; created: number; updated: number; totalCents: number; statements: { id: string; manager: string; earnedCents: number; status: string }[] }

/**
 * Close a month: write (or refresh) one statement per manager who earned
 * anything in it. Safe to run again: an unpaid statement is brought up to
 * date, a paid one is left alone. `notify` emails the managers and the owners
 * about statements that are new.
 */
export async function closeMonth(period: string, opts: { notify?: boolean } = {}): Promise<CloseResult> {
  const mo = monthOf(period);
  if (mo.end.getTime() >= Date.now()) throw new Error(`${mo.label} has not ended yet.`);
  const lines = (await commissionLines({ paid: true, range: { from: mo.start, to: mo.end } })).filter((l) => l.managerId);
  const by = new Map<string, { earned: number; books: number; orders: number }>();
  for (const l of lines) {
    const t = by.get(l.managerId!) ?? { earned: 0, books: 0, orders: 0 };
    t.earned += l.commissionCents; t.books += l.booksCents; t.orders += 1;
    by.set(l.managerId!, t);
  }
  const existing = await prisma.managerStatement.findMany({ where: { period } });
  let created = 0; let updated = 0;
  const fresh: string[] = [];
  for (const [managerId, t] of by) {
    const have = existing.find((s) => s.managerId === managerId);
    if (!have) {
      if (t.earned <= 0) continue;
      if (!(await prisma.user.findUnique({ where: { id: managerId }, select: { id: true } }))) continue;
      const s = await prisma.managerStatement.create({ data: { managerId, period, periodStart: mo.start, periodEnd: mo.end, earnedCents: t.earned, booksCents: t.books, orderCount: t.orders, dueAt: mo.dueAt } });
      created++; fresh.push(s.id);
    } else if (have.status === 'DUE' && (have.earnedCents !== t.earned || have.orderCount !== t.orders)) {
      await prisma.managerStatement.update({ where: { id: have.id }, data: { earnedCents: t.earned, booksCents: t.books, orderCount: t.orders } });
      updated++;
    }
  }
  // An unpaid statement whose orders were all voided since: nothing is owed on it any more.
  for (const s of existing) if (s.status === 'DUE' && !by.has(s.managerId)) { await prisma.managerStatement.delete({ where: { id: s.id } }); updated++; }

  const all = await prisma.managerStatement.findMany({ where: { period }, include: { manager: { select: { firstName: true, lastName: true, email: true } } }, orderBy: { earnedCents: 'desc' } });
  if (opts.notify && fresh.length) {
    const base = await baseUrl();
    for (const s of all.filter((x) => fresh.includes(x.id))) {
      const ok = await mail(s.manager.email, `Your ${mo.label} commission statement: ${money(s.earnedCents)}`,
        `<h2 style="margin:0 0 .5rem">Your ${esc(mo.label)} statement</h2>
         <p>Your comic shops paid for ${esc(money(s.booksCents))} of books on ${s.orderCount} order${s.orderCount === 1 ? '' : 's'} in ${esc(mo.label)}. Your distribution charge on those is <strong>${esc(money(s.earnedCents))}</strong>.</p>
         <p>It will be paid on or before <strong>${esc(dayLabel(mo.dueAt))}</strong>. You will get another email when the payment has been sent.</p>
         ${btn(`${base}/admin/my-commission`, 'See the orders behind it')}`, 'manager-statement');
      if (ok) await prisma.managerStatement.update({ where: { id: s.id }, data: { sentToManager: new Date() } });
    }
    const rows = all.filter((x) => fresh.includes(x.id)).map((s) => `<tr><td style="padding:.3rem .8rem .3rem 0">${esc(personName(s.manager))}</td><td style="padding:.3rem 0;text-align:right"><strong>${esc(money(s.earnedCents))}</strong></td></tr>`).join('');
    const total = all.filter((x) => fresh.includes(x.id)).reduce((n, s) => n + s.earnedCents, 0);
    for (const to of await payers()) {
      await mail(to, `Manager commission for ${mo.label}: ${money(total)} to pay by ${dayLabel(mo.dueAt)}`,
        `<h2 style="margin:0 0 .5rem">${esc(mo.label)} is closed</h2>
         <p>These managers are owed their distribution charge for ${esc(mo.label)}. It is due on or before <strong>${esc(dayLabel(mo.dueAt))}</strong>.</p>
         <table style="border-collapse:collapse;margin:.5rem 0 1rem">${rows}<tr><td style="padding:.5rem .8rem 0 0;border-top:1px solid #ddd">Total</td><td style="padding:.5rem 0 0;border-top:1px solid #ddd;text-align:right"><strong>${esc(money(total))}</strong></td></tr></table>
         <p>Send each payment the way you normally do, then mark the statement paid so the manager is told and the books stay right.</p>
         ${btn(`${base}/admin/managers?tab=statements`, 'Open the statements')}`, 'manager-statement-staff');
    }
  }
  return { period, label: mo.label, created, updated, totalCents: all.reduce((n, s) => n + s.earnedCents, 0), statements: all.map((s) => ({ id: s.id, manager: personName(s.manager), earnedCents: s.earnedCents, status: s.status })) };
}

/** 0 nothing yet, 1 due within three days, 2 due today, 3 and up: late, one step every three days. */
function stageOf(dueAt: Date, now: Date): number {
  const DAY = 86_400_000;
  const left = dueAt.getTime() - now.getTime();
  if (left > 3 * DAY) return 0;
  if (left > DAY) return 1;
  if (left >= 0) return 2;
  return 3 + Math.floor(-left / (3 * DAY));
}

/** Email the owners about statements that have moved a step closer to (or past) their due date. One digest. */
export async function sendDueReminders(now = new Date()): Promise<number> {
  const due = await prisma.managerStatement.findMany({ where: { status: 'DUE' }, include: { manager: { select: { firstName: true, lastName: true, email: true } } }, orderBy: { dueAt: 'asc' } });
  const moved = due.filter((s) => stageOf(s.dueAt, now) > s.reminderStage);
  if (!moved.length) return 0;
  const late = due.filter((s) => s.dueAt < now);
  const total = due.reduce((n, s) => n + s.earnedCents, 0);
  const base = await baseUrl();
  const rows = due.map((s) => `<tr><td style="padding:.3rem .8rem .3rem 0">${esc(personName(s.manager))}</td><td style="padding:.3rem .8rem .3rem 0">${esc(monthOf(s.period).label)}</td><td style="padding:.3rem .8rem .3rem 0;${s.dueAt < now ? 'color:#b91c1c;font-weight:600' : ''}">${s.dueAt < now ? 'Late, was due' : 'Due'} ${esc(dayLabel(s.dueAt))}</td><td style="padding:.3rem 0;text-align:right"><strong>${esc(money(s.earnedCents))}</strong></td></tr>`).join('');
  const subject = late.length ? `Late: ${money(late.reduce((n, s) => n + s.earnedCents, 0))} of manager commission is past due` : `Manager commission due ${dayLabel(due[0]!.dueAt)}: ${money(total)}`;
  let sent = 0;
  for (const to of await payers()) {
    if (await mail(to, subject,
      `<h2 style="margin:0 0 .5rem">${late.length ? 'Manager commission is past due' : 'Manager commission is due soon'}</h2>
       <p>The agreement has each manager paid within 15 days after the month ends. Still to pay:</p>
       <table style="border-collapse:collapse;margin:.5rem 0 1rem">${rows}</table>
       <p>Send each payment, then mark the statement paid. These reminders stop once nothing is waiting.</p>
       ${btn(`${base}/admin/managers?tab=statements`, 'Open the statements')}`, 'manager-statement-reminder')) sent++;
  }
  // Only count the reminder as given if somebody received it.
  if (sent) for (const s of moved) await prisma.managerStatement.update({ where: { id: s.id }, data: { reminderStage: stageOf(s.dueAt, now) } });
  return sent ? moved.length : 0;
}

/** Record that a statement was paid: a payout for its amount, linked to it, and a note to the manager. */
export async function payStatement(id: string, args: { paidAt?: Date; method?: string | null; reference?: string | null; note?: string | null; by?: string | null }): Promise<{ statementId: string; payoutId: string; emailed: boolean }> {
  const s = await prisma.managerStatement.findUnique({ where: { id }, include: { manager: { select: { email: true } } } });
  if (!s) throw new Error('Statement not found');
  if (s.status === 'PAID') throw new Error('That statement is already marked paid.');
  const mo = monthOf(s.period);
  const paidAt = args.paidAt ?? new Date();
  const payout = await prisma.$transaction(async (tx) => {
    // Only one of two people clicking at once gets to pay it.
    const claimed = await tx.managerStatement.updateMany({ where: { id, status: 'DUE' }, data: { status: 'PAID', paidAt } });
    if (!claimed.count) throw new Error('That statement is already marked paid.');
    const p = await tx.managerPayout.create({ data: { managerId: s.managerId, amountCents: s.earnedCents, paidAt, method: args.method || null, reference: args.reference || null, note: args.note || `${mo.label} statement`, createdBy: args.by ?? null } });
    await tx.managerStatement.update({ where: { id }, data: { payoutId: p.id } });
    return p;
  });
  const emailed = await mail(s.manager.email, `Your ${mo.label} commission has been paid: ${money(s.earnedCents)}`,
    `<h2 style="margin:0 0 .5rem">Payment sent</h2>
     <p>Your ${esc(mo.label)} distribution charge of <strong>${esc(money(s.earnedCents))}</strong> was paid on ${esc(dayLabel(paidAt))}${args.method ? ` by ${esc(args.method)}` : ''}${args.reference ? ` (reference ${esc(args.reference)})` : ''}.</p>
     ${btn(`${await baseUrl()}/admin/my-commission`, 'See your statements')}`, 'manager-statement-paid');
  return { statementId: id, payoutId: payout.id, emailed };
}

/** A payout recorded by mistake was deleted: its statement is owed again. */
export async function reopenStatementOfPayout(payoutId: string): Promise<void> {
  await prisma.managerStatement.updateMany({ where: { payoutId }, data: { status: 'DUE', payoutId: null, paidAt: null } });
}

export interface StatementRow { id: string; managerId: string; manager: string; email: string; period: string; label: string; earnedCents: number; booksCents: number; orderCount: number; dueAt: Date; status: string; late: boolean; paidAt: Date | null; method: string | null; reference: string | null }
export async function listStatements(managerId?: string): Promise<StatementRow[]> {
  const now = new Date();
  const rows = await prisma.managerStatement.findMany({ where: managerId ? { managerId } : {}, include: { manager: { select: { firstName: true, lastName: true, email: true } }, payout: { select: { method: true, reference: true } } }, orderBy: [{ period: 'desc' }, { earnedCents: 'desc' }], take: 2000 });
  return rows.map((s) => ({ id: s.id, managerId: s.managerId, manager: personName(s.manager), email: s.manager.email, period: s.period, label: monthOf(s.period).label, earnedCents: s.earnedCents, booksCents: s.booksCents, orderCount: s.orderCount, dueAt: s.dueAt, status: s.status, late: s.status === 'DUE' && s.dueAt < now, paidAt: s.paidAt, method: s.payout?.method ?? null, reference: s.payout?.reference ?? null }));
}

/** What the Overview shows: money on statements that is waiting, and how much of it is late. */
export async function statementsDue(): Promise<{ dueCents: number; dueCount: number; lateCents: number; lateCount: number; nextDueAt: Date | null }> {
  const now = new Date();
  const due = await prisma.managerStatement.findMany({ where: { status: 'DUE' }, select: { earnedCents: true, dueAt: true }, orderBy: { dueAt: 'asc' } });
  const late = due.filter((s) => s.dueAt < now);
  return { dueCents: due.reduce((n, s) => n + s.earnedCents, 0), dueCount: due.length, lateCents: late.reduce((n, s) => n + s.earnedCents, 0), lateCount: late.length, nextDueAt: due.find((s) => s.dueAt >= now)?.dueAt ?? null };
}

/**
 * The hourly job. Closes last month the first time it runs in a new month,
 * keeps unpaid statements in step with voided orders, and sends reminders.
 */
export async function statementsTick(now = new Date()): Promise<void> {
  const period = lastMonth(now);
  const done = await getSetting<string>('accounting.lastClosedMonth');
  if (done !== period) {
    const r = await closeMonth(period, { notify: true });
    await setSetting('accounting.lastClosedMonth', period);
    console.log(`[manager-statements] closed ${period}: ${r.created} statement(s), ${money(r.totalCents)}`);
  } else {
    const open = await prisma.managerStatement.findMany({ where: { status: 'DUE' }, select: { period: true }, distinct: ['period'] });
    for (const o of open) await closeMonth(o.period);
  }
  await sendDueReminders(now);
}

let started = false;
export function startManagerStatements(intervalMs = 60 * 60 * 1000): void {
  if (started) return;
  started = true;
  const run = () => { void statementsTick().catch((e) => console.warn('[manager-statements] tick failed:', e?.message ?? e)); };
  // A little after boot, so a deploy does not race the database.
  setTimeout(run, 30_000).unref();
  setInterval(run, intervalMs).unref();
}
