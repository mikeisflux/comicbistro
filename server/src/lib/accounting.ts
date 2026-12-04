/**
 * Accounting for Admin → Accounting: the money that came in from shops, what
 * is still owed by them, what is owed to publishers, and what each manager
 * has earned in distribution charge.
 *
 * Manager commission follows the SHOP. A comic shop belongs to one manager
 * (`Retailer.managerId`): the one who signed it up, chosen by staff, or, for a
 * shop that signed up on its own, the next manager in the rotation
 * (`accounting.rotation`, dealt out in alternating order when the shop is
 * approved). A shop with no manager falls to the default manager
 * (`accounting.defaultManagerId`). The manager
 * earns the distribution charge on that shop's wholesale orders once they are
 * paid: the publisher's rate (15%, or its own rate) on what the shop paid for
 * books, after the order's discount and before shipping and tax. Titles from
 * a publisher excused from commission (the owners' own imprints, see
 * lib/exemptions.ts) earn nothing. Refunded and cancelled orders earn nothing.
 *
 * Earned is worked out from orders each time it is asked for, so correcting a
 * shop's manager or a publisher's rate corrects the figures. What has actually
 * been paid to a manager is the `ManagerPayout` rows.
 */
import { prisma } from '../db.js';
import { getSetting, setSetting } from './settings.js';
import { getPodSettings } from './pod/settings.js';
import { exemptPartnerIds } from './exemptions.js';

export interface Range { from: Date | null; to: Date | null }
const inRange = (d: Date, r: Range) => (!r.from || d >= r.from) && (!r.to || d <= r.to);
const dateWhere = (r: Range) => (r.from || r.to ? { ...(r.from ? { gte: r.from } : {}), ...(r.to ? { lte: r.to } : {}) } : undefined);

export const SOURCE_LABEL: Record<string, string> = { retailer: 'Wholesale (comic shop)', shop: 'Merch shop', listing_fee: 'Listing fee', admin: 'Staff order' };

export async function getDefaultManagerId(): Promise<string | null> {
  const id = await getSetting<string>('accounting.defaultManagerId');
  if (!id) return null;
  const u = await prisma.user.findUnique({ where: { id: String(id) }, select: { id: true } });
  return u?.id ?? null;
}
export async function setDefaultManagerId(id: string | null): Promise<void> { await setSetting('accounting.defaultManagerId', id ?? ''); }

// ---------------------------------------------------------------------------
// The rotation: shops that sign up on their own are dealt to the managers in turn
// ---------------------------------------------------------------------------

/** The managers, in the order they take turns. Only active staff and admin accounts count. */
export async function getRotation(): Promise<string[]> {
  const raw = await getSetting<unknown>('accounting.rotation');
  const ids = Array.isArray(raw) ? raw.map(String) : [];
  if (!ids.length) return [];
  const ok = await prisma.user.findMany({ where: { id: { in: ids }, active: true, role: { in: ['ADMIN', 'STAFF'] } }, select: { id: true } });
  const live = new Set(ok.map((u) => u.id));
  return ids.filter((id, i) => live.has(id) && ids.indexOf(id) === i);
}
export async function setRotation(ids: string[]): Promise<void> { await setSetting('accounting.rotation', [...new Set(ids)]); }

/** Who gets the next shop that signs up on its own: the manager after the one who got the last. */
export async function nextInRotation(): Promise<string | null> {
  const list = await getRotation();
  if (!list.length) return null;
  const last = String((await getSetting<string>('accounting.rotationLast')) ?? '');
  const i = list.indexOf(last);
  return list[(i + 1) % list.length]!;
}

/**
 * Give a shop that signed up on its own to the next manager in turn. Does
 * nothing if the shop already has a manager or no rotation is set (the shop
 * then falls to the default manager). Returns the manager it went to.
 */
export async function assignByRotation(retailerId: string): Promise<string | null> {
  const shop = await prisma.retailer.findUnique({ where: { id: retailerId }, select: { managerId: true } });
  if (!shop || shop.managerId) return shop?.managerId ?? null;
  const next = await nextInRotation();
  if (!next) return null;
  // Only claim the turn if the shop is still unassigned, so two approvals at once cannot both take it.
  const claimed = await prisma.retailer.updateMany({ where: { id: retailerId, managerId: null }, data: { managerId: next, managerSource: 'rotation' } });
  if (claimed.count === 0) return null;
  await setSetting('accounting.rotationLast', next);
  return next;
}

const personName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

// ---------------------------------------------------------------------------
// Money in
// ---------------------------------------------------------------------------

export interface PaymentRow { id: string; receivedAt: Date; orderId: string; orderNumber: string; source: string; sourceLabel: string; payer: string; method: string; reference: string | null; amountCents: number; booksCents: number; shippingCents: number; taxCents: number }

/** Every payment received in the period, newest first. */
export async function paymentsReceived(range: Range, source?: string | null): Promise<PaymentRow[]> {
  const rows = await prisma.payment.findMany({
    where: { status: 'CAPTURED', createdAt: dateWhere(range), ...(source ? { order: { source } } : {}) },
    orderBy: { createdAt: 'desc' }, take: 5000,
    include: { order: { select: { id: true, number: true, source: true, email: true, subtotalCents: true, discountCents: true, shippingCents: true, taxCents: true, totalCents: true, retailer: { select: { name: true } }, listingFee: { select: { partner: { select: { name: true } } } } } } },
  });
  return rows.map((p) => {
    const o = p.order;
    // A payment normally covers the whole order; split it the way the order total splits.
    const share = o.totalCents > 0 ? Math.min(1, p.amountCents / o.totalCents) : 0;
    const src = o.source ?? 'admin';
    return {
      id: p.id, receivedAt: p.createdAt, orderId: o.id, orderNumber: o.number, source: src, sourceLabel: SOURCE_LABEL[src] ?? src,
      payer: o.retailer?.name ?? o.listingFee?.partner.name ?? o.email, method: p.provider, reference: p.providerRef, amountCents: p.amountCents,
      booksCents: Math.round((o.subtotalCents - o.discountCents) * share), shippingCents: Math.round(o.shippingCents * share), taxCents: Math.round(o.taxCents * share),
    };
  });
}

export interface ReceivableRow { orderId: string; orderNumber: string; retailerId: string | null; retailer: string; cycle: string | null; status: string; totalCents: number; createdAt: Date; ageDays: number }

/** Wholesale invoices not yet paid. */
export async function receivables(): Promise<ReceivableRow[]> {
  const rows = await prisma.order.findMany({
    where: { source: 'retailer', paymentStatus: 'PENDING', status: { notIn: ['CANCELLED', 'REFUNDED'] }, totalCents: { gt: 0 } },
    orderBy: { createdAt: 'asc' }, take: 2000,
    select: { id: true, number: true, status: true, totalCents: true, createdAt: true, retailerId: true, retailer: { select: { name: true } }, cycle: { select: { name: true } } },
  });
  const now = Date.now();
  return rows.map((o) => ({ orderId: o.id, orderNumber: o.number, retailerId: o.retailerId, retailer: o.retailer?.name ?? 'Unknown shop', cycle: o.cycle?.name ?? null, status: o.status, totalCents: o.totalCents, createdAt: o.createdAt, ageDays: Math.floor((now - o.createdAt.getTime()) / 86_400_000) }));
}

// ---------------------------------------------------------------------------
// Owed to publishers
// ---------------------------------------------------------------------------

export interface PublisherRow { id: string; name: string; exempt: boolean; salesCents: number; commissionCents: number; printingCents: number; otherCents: number; paidCents: number; dueNowCents: number; accruedCents: number; owedCents: number }

/** Each publisher's ledger: sales, what came off, what has been paid, and what is still owed. */
export async function publisherBalances(): Promise<PublisherRow[]> {
  const [partners, sums, unassigned, issued, exempt] = await Promise.all([
    prisma.partner.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.partnerLedgerEntry.groupBy({ by: ['partnerId', 'kind'], _sum: { amountCents: true } }),
    prisma.partnerLedgerEntry.groupBy({ by: ['partnerId'], where: { statementId: null, kind: { not: 'PAYOUT' } }, _sum: { amountCents: true } }),
    prisma.payoutStatement.groupBy({ by: ['partnerId'], where: { status: 'ISSUED' }, _sum: { netCents: true } }),
    exemptPartnerIds('commission'),
  ]);
  const of = (id: string, kind: string) => sums.find((s) => s.partnerId === id && s.kind === kind)?._sum.amountCents ?? 0;
  return partners.map((p) => {
    const accruedCents = unassigned.find((u) => u.partnerId === p.id)?._sum.amountCents ?? 0;
    const dueNowCents = issued.find((u) => u.partnerId === p.id)?._sum.netCents ?? 0;
    return {
      id: p.id, name: p.name, exempt: exempt.has(p.id),
      salesCents: of(p.id, 'SALE'), commissionCents: of(p.id, 'COMMISSION'), printingCents: of(p.id, 'PRINTING'), otherCents: of(p.id, 'RETURN_CREDIT') + of(p.id, 'ADJUSTMENT'),
      paidCents: -of(p.id, 'PAYOUT'), dueNowCents, accruedCents, owedCents: dueNowCents + accruedCents,
    };
  }).filter((r) => r.salesCents !== 0 || r.owedCents !== 0 || r.paidCents !== 0);
}

// ---------------------------------------------------------------------------
// Manager commission
// ---------------------------------------------------------------------------

export interface CommissionLine { orderId: string; orderNumber: string; retailerId: string; retailer: string; managerId: string | null; paidAt: Date; booksCents: number; exemptBooksCents: number; commissionCents: number }

/**
 * The distribution charge on every paid wholesale order, with the manager it
 * belongs to. `paid: false` gives the same for orders invoiced but not paid yet.
 */
export async function commissionLines(opts: { paid: boolean; range?: Range }): Promise<CommissionLine[]> {
  const [settings, exempt, fallback] = await Promise.all([getPodSettings(), exemptPartnerIds('commission'), getDefaultManagerId()]);
  const orders = await prisma.order.findMany({
    where: { source: 'retailer', retailerId: { not: null }, status: { notIn: ['CANCELLED', 'REFUNDED'] }, paymentStatus: opts.paid ? 'CAPTURED' : 'PENDING' },
    select: {
      id: true, number: true, subtotalCents: true, discountCents: true, createdAt: true, retailerId: true,
      retailer: { select: { name: true, managerId: true } },
      payments: { where: { status: 'CAPTURED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      items: { select: { totalCents: true, listing: { select: { partnerId: true, partner: { select: { commissionBps: true } } } } } },
    },
    take: 20000,
  });
  const out: CommissionLine[] = [];
  for (const o of orders) {
    const paidAt = o.payments[0]?.createdAt ?? o.createdAt;
    if (opts.range && !inRange(paidAt, opts.range)) continue;
    // The order's discount (store credit, a code) comes off every line in proportion.
    const factor = o.subtotalCents > 0 ? Math.max(0, Math.min(1, (o.subtotalCents - o.discountCents) / o.subtotalCents)) : 0;
    let books = 0; let exemptBooks = 0; let commission = 0;
    for (const it of o.items) {
      const base = it.totalCents * factor;
      const pid = it.listing?.partnerId;
      if (pid && exempt.has(pid)) { exemptBooks += base; continue; }
      books += base;
      commission += (base * (it.listing?.partner.commissionBps ?? settings.commissionBps)) / 10_000;
    }
    out.push({ orderId: o.id, orderNumber: o.number, retailerId: o.retailerId!, retailer: o.retailer?.name ?? 'Unknown shop', managerId: o.retailer?.managerId ?? fallback, paidAt, booksCents: Math.round(books), exemptBooksCents: Math.round(exemptBooks), commissionCents: Math.round(commission) });
  }
  return out.sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime());
}

export interface ManagerRow {
  id: string | null; name: string; email: string | null; isDefault: boolean; shops: number;
  /** In the chosen period. */
  periodBooksCents: number; periodCommissionCents: number; periodOrders: number;
  /** All time. */
  earnedCents: number; paidCents: number; balanceCents: number;
  /** On invoices the shops have not paid yet. */
  pendingCents: number;
}

/** One row per manager, plus an "Unassigned" row when shops have no manager and no default is set. */
export async function managerSummary(range: Range): Promise<ManagerRow[]> {
  const [all, pending, payouts, shops, fallback] = await Promise.all([
    commissionLines({ paid: true }),
    commissionLines({ paid: false }),
    prisma.managerPayout.groupBy({ by: ['managerId'], _sum: { amountCents: true } }),
    prisma.retailer.findMany({ where: { status: { not: 'ARCHIVED' } }, select: { managerId: true } }),
    getDefaultManagerId(),
  ]);
  const ids = new Set<string | null>();
  for (const l of [...all, ...pending]) ids.add(l.managerId);
  for (const s of shops) ids.add(s.managerId ?? fallback);
  for (const p of payouts) ids.add(p.managerId);
  if (fallback) ids.add(fallback);
  const users = await prisma.user.findMany({ where: { id: { in: [...ids].filter((x): x is string => !!x) } }, select: { id: true, firstName: true, lastName: true, email: true } });
  const rows: ManagerRow[] = [...ids].map((id) => {
    const u = id ? users.find((x) => x.id === id) : null;
    const mine = all.filter((l) => l.managerId === id);
    const inPeriod = mine.filter((l) => inRange(l.paidAt, range));
    const earnedCents = mine.reduce((n, l) => n + l.commissionCents, 0);
    const paidCents = id ? payouts.find((p) => p.managerId === id)?._sum.amountCents ?? 0 : 0;
    return {
      id, name: u ? personName(u) : id ? 'Deleted account' : 'Unassigned shops', email: u?.email ?? null, isDefault: !!id && id === fallback,
      shops: shops.filter((s) => (s.managerId ?? fallback) === id).length,
      periodBooksCents: inPeriod.reduce((n, l) => n + l.booksCents, 0), periodCommissionCents: inPeriod.reduce((n, l) => n + l.commissionCents, 0), periodOrders: inPeriod.length,
      earnedCents, paidCents, balanceCents: earnedCents - paidCents,
      pendingCents: pending.filter((l) => l.managerId === id).reduce((n, l) => n + l.commissionCents, 0),
    };
  });
  return rows.filter((r) => r.id !== null || r.shops > 0 || r.earnedCents > 0 || r.pendingCents > 0).sort((a, b) => b.earnedCents - a.earnedCents || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// The top of the page
// ---------------------------------------------------------------------------

export async function overview(range: Range) {
  const [payments, open, publishers, managers] = await Promise.all([paymentsReceived(range), receivables(), publisherBalances(), managerSummary(range)]);
  const bySource: Record<string, number> = {};
  for (const p of payments) bySource[p.source] = (bySource[p.source] ?? 0) + p.amountCents;
  return {
    receivedCents: payments.reduce((n, p) => n + p.amountCents, 0),
    receivedBySource: Object.entries(bySource).map(([source, cents]) => ({ source, label: SOURCE_LABEL[source] ?? source, cents })),
    paymentCount: payments.length,
    receivableCents: open.reduce((n, o) => n + o.totalCents, 0), receivableCount: open.length,
    receivableOver30Cents: open.filter((o) => o.ageDays > 30).reduce((n, o) => n + o.totalCents, 0),
    owedPublishersCents: publishers.reduce((n, p) => n + p.owedCents, 0), dueNowPublishersCents: publishers.reduce((n, p) => n + p.dueNowCents, 0),
    paidPublishersCents: publishers.reduce((n, p) => n + p.paidCents, 0),
    commissionPeriodCents: managers.reduce((n, m) => n + m.periodCommissionCents, 0),
    commissionOwedCents: managers.reduce((n, m) => n + m.balanceCents, 0),
    commissionPendingCents: managers.reduce((n, m) => n + m.pendingCents, 0),
  };
}
