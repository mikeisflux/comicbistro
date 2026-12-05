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
 * An order's commission is fixed to the manager the shop belonged to when the
 * order was paid (`Order.commissionManagerId`, stamped by `stampCommissionManager`
 * from `settlePaidOrder`), so moving a shop to another manager changes who
 * earns on its future payments and never takes back what someone already
 * earned. The amount is worked out from the order each time it is asked for. What has actually
 * been paid to a manager is the `ManagerPayout` rows.
 */
import { prisma } from '../db.js';
import { getSetting, setSetting } from './settings.js';
import { getPodSettings } from './pod/settings.js';
import { exemptPartnerIds } from './exemptions.js';
import { chargeRates, getBookSchedule } from './book-terms.js';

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

export interface CommissionLine { orderId: string; orderNumber: string; retailerId: string; retailer: string; managerId: string | null; paidAt: Date; booksCents: number; exemptBooksCents: number; commissionCents: number; /** Trades and hardcovers on the order, and what Critical Blast earns on them (agreement 6.2). */ tradeBooksCents: number; criticalBlastCents: number }

/**
 * The distribution charge on every paid wholesale order, with the manager it
 * belongs to. `paid: false` gives the same for orders invoiced but not paid yet.
 */
export async function commissionLines(opts: { paid: boolean; range?: Range }): Promise<CommissionLine[]> {
  const [settings, exempt, fallback, schedule] = await Promise.all([getPodSettings(), exemptPartnerIds('commission'), getDefaultManagerId(), getBookSchedule()]);
  const orders = await prisma.order.findMany({
    where: { source: 'retailer', retailerId: { not: null }, status: { notIn: ['CANCELLED', 'REFUNDED'] }, paymentStatus: opts.paid ? 'CAPTURED' : 'PENDING' },
    select: {
      id: true, number: true, subtotalCents: true, discountCents: true, createdAt: true, retailerId: true, commissionManagerId: true,
      retailer: { select: { name: true, managerId: true } },
      payments: { where: { status: 'CAPTURED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      items: { select: { totalCents: true, listing: { select: { partnerId: true, format: true, partner: { select: { commissionBps: true } } } } } },
    },
    take: 20000,
  });
  const out: CommissionLine[] = [];
  for (const o of orders) {
    const paidAt = o.payments[0]?.createdAt ?? o.createdAt;
    if (opts.range && !inRange(paidAt, opts.range)) continue;
    // The order's discount (store credit, a code) comes off every line in proportion.
    const factor = o.subtotalCents > 0 ? Math.max(0, Math.min(1, (o.subtotalCents - o.discountCents) / o.subtotalCents)) : 0;
    let books = 0; let exemptBooks = 0; let commission = 0; let tradeBooks = 0; let criticalBlast = 0;
    for (const it of o.items) {
      const base = it.totalCents * factor;
      const pid = it.listing?.partnerId;
      if (pid && exempt.has(pid)) { exemptBooks += base; continue; }
      books += base;
      const rates = chargeRates(schedule, { format: it.listing?.format, standardBps: it.listing?.partner.commissionBps ?? settings.commissionBps, exempt: false });
      commission += (base * rates.commissionBps) / 10_000;
      if (rates.criticalBlastBps > 0) { tradeBooks += base; criticalBlast += (base * rates.criticalBlastBps) / 10_000; }
    }
    out.push({ orderId: o.id, orderNumber: o.number, retailerId: o.retailerId!, retailer: o.retailer?.name ?? 'Unknown shop', managerId: o.commissionManagerId ?? o.retailer?.managerId ?? fallback, paidAt, booksCents: Math.round(books), exemptBooksCents: Math.round(exemptBooks), commissionCents: Math.round(commission), tradeBooksCents: Math.round(tradeBooks), criticalBlastCents: Math.round(criticalBlast) });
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

export interface ManagerProfile { taxFormOnFile: boolean; startedOn: string; phone: string; notes: string }
export function readManagerProfile(raw: unknown): ManagerProfile {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return { taxFormOnFile: r.taxFormOnFile === true, startedOn: /^\d{4}-\d{2}-\d{2}$/.test(String(r.startedOn ?? '')) ? String(r.startedOn) : '', phone: s(r.phone, 40), notes: s(r.notes, 2000) };
}

/**
 * Everyone who is a manager: marked as one, in the rotation, the default
 * manager, or holding shops. Accounts that qualified before the mark existed
 * are marked here, so the Managers page is the one list.
 */
export async function managerIds(): Promise<Set<string>> {
  const [rotation, fallback, holders, marked] = await Promise.all([
    getRotation(), getDefaultManagerId(),
    prisma.retailer.findMany({ where: { managerId: { not: null }, status: { not: 'ARCHIVED' } }, select: { managerId: true }, distinct: ['managerId'] }),
    prisma.user.findMany({ where: { isManager: true }, select: { id: true } }),
  ]);
  const have = new Set(marked.map((u) => u.id));
  const implied = [...rotation, ...(fallback ? [fallback] : []), ...holders.map((h) => h.managerId!)].filter((id) => !have.has(id));
  if (implied.length) {
    await prisma.user.updateMany({ where: { id: { in: implied }, role: { not: 'CUSTOMER' } }, data: { isManager: true } });
    for (const id of implied) have.add(id);
  }
  return have;
}

/** One row per manager, plus an "Unassigned" row when shops have no manager and no default is set. */
export async function managerSummary(range: Range): Promise<ManagerRow[]> {
  const [all, pending, payouts, shops, fallback, marked] = await Promise.all([
    commissionLines({ paid: true }),
    commissionLines({ paid: false }),
    prisma.managerPayout.groupBy({ by: ['managerId'], _sum: { amountCents: true } }),
    prisma.retailer.findMany({ where: { status: { not: 'ARCHIVED' } }, select: { managerId: true } }),
    getDefaultManagerId(),
    managerIds(),
  ]);
  const ids = new Set<string | null>();
  for (const l of [...all, ...pending]) ids.add(l.managerId);
  for (const s of shops) ids.add(s.managerId ?? fallback);
  for (const p of payouts) ids.add(p.managerId);
  if (fallback) ids.add(fallback);
  for (const id of marked) ids.add(id);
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

// ---------------------------------------------------------------------------
// Card fees on owners' titles (agreement 4.5)
// ---------------------------------------------------------------------------

export interface CardFeeRate { bps: number; fixedCents: number }
/** What the card processor charges us per payment: a percentage plus a fixed amount. Set under Admin > Accounting. */
export async function getCardFeeRate(): Promise<CardFeeRate> {
  const raw = ((await getSetting<unknown>('accounting.cardFee')) ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number, max: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.min(max, Math.round(x)) : d; };
  return { bps: n(raw.bps, 290, 2000), fixedCents: n(raw.fixedCents, 30, 1000) };
}
export async function setCardFeeRate(r: CardFeeRate): Promise<void> { await setSetting('accounting.cardFee', { bps: Math.round(r.bps), fixedCents: Math.round(r.fixedCents) }); }

/**
 * When a shop pays a wholesale order by card, the processor's fee on the
 * owners' imprints' share of that payment is charged to those imprints, at
 * cost: they pay no distribution charge, so they carry their own card fees.
 * Posted once per order and publisher as a ledger adjustment (ref
 * `cardfee:<order>:<publisher>`). Orders paid by check or transfer cost nothing.
 */
export async function chargeOwnerCardFees(orderId: string): Promise<number> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true, number: true, source: true, cycleId: true, subtotalCents: true, discountCents: true, totalCents: true,
      payments: { where: { status: 'CAPTURED' }, select: { provider: true, amountCents: true } },
      items: { select: { totalCents: true, listing: { select: { partnerId: true, partner: { select: { ownerImprint: true } } } } } },
    },
  });
  if (!order || order.source !== 'retailer' || order.totalCents <= 0) return 0;
  const card = order.payments.filter((p) => p.provider === 'divinity');
  if (!card.length) return 0;
  const rate = await getCardFeeRate();
  const paid = card.reduce((n, p) => n + p.amountCents, 0);
  const fee = Math.round((paid * rate.bps) / 10_000) + rate.fixedCents * card.length;
  if (fee <= 0) return 0;
  const factor = order.subtotalCents > 0 ? Math.max(0, Math.min(1, (order.subtotalCents - order.discountCents) / order.subtotalCents)) : 0;
  const byPartner = new Map<string, number>();
  for (const it of order.items) if (it.listing?.partner.ownerImprint) byPartner.set(it.listing.partnerId, (byPartner.get(it.listing.partnerId) ?? 0) + it.totalCents * factor);
  let posted = 0;
  for (const [partnerId, books] of byPartner) {
    // The imprint's share of the fee is its share of what was paid.
    const share = Math.round((fee * books) / order.totalCents);
    if (share <= 0) continue;
    const ref = `cardfee:${order.id}:${partnerId}`;
    if (await prisma.partnerLedgerEntry.findFirst({ where: { ref }, select: { id: true } })) continue;
    await prisma.partnerLedgerEntry.create({ data: { partnerId, kind: 'ADJUSTMENT', amountCents: -share, description: `Card processing fee at cost, order ${order.number}`, cycleId: order.cycleId, orderId: order.id, ref, actorName: 'Accounting' } });
    posted += share;
  }
  return posted;
}

// ---------------------------------------------------------------------------
// A manager leaves: their shops go to the others in turn (agreement 5.12)
// ---------------------------------------------------------------------------

export async function reassignShopsOf(managerId: string): Promise<{ moved: number; to: Record<string, number> }> {
  const rotation = (await getRotation()).filter((id) => id !== managerId);
  if (!rotation.length) return { moved: 0, to: {} };
  await setRotation(rotation);
  const shops = await prisma.retailer.findMany({ where: { managerId, status: { not: 'ARCHIVED' } }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  const to: Record<string, number> = {};
  for (const s of shops) {
    await prisma.retailer.update({ where: { id: s.id }, data: { managerId: null, managerSource: null } });
    const next = await assignByRotation(s.id);
    if (next) to[next] = (to[next] ?? 0) + 1;
  }
  return { moved: shops.length, to };
}

/** Fix a just-paid wholesale order's commission to the shop's manager of that moment. Does nothing if already stamped. */
export async function stampCommissionManager(orderId: string): Promise<void> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { source: true, commissionManagerId: true, retailer: { select: { managerId: true } } } });
  if (!o || o.source !== 'retailer' || o.commissionManagerId) return;
  const managerId = o.retailer?.managerId ?? (await getDefaultManagerId());
  if (managerId) await prisma.order.updateMany({ where: { id: orderId, commissionManagerId: null }, data: { commissionManagerId: managerId } });
}
