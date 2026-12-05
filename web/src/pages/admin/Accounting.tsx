/**
 * /admin/accounting: the money. What shops paid in, what they still owe,
 * what is owed to publishers, and what each manager has earned on the comic
 * shops assigned to them. Reports come from /api/admin/accounting; the two
 * things set here are which manager a shop belongs to and the commission
 * actually paid out to a manager.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatMoney } from '../../api/client';
import { errorMessage, useConfirm, useToast } from '../../components/admin/ui';
import { BooksTab, MonthlyStatements, type StatementsDue } from './AccountingExtras';

type Tab = 'overview' | 'payments' | 'receivables' | 'publishers' | 'managers' | 'shops' | 'books';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['payments', 'Payments in'], ['receivables', 'Unpaid invoices'], ['publishers', 'Publisher payouts'], ['managers', 'Manager commission'], ['shops', 'Shops & managers'], ['books', 'Trades & hardcovers']];

interface Overview {
  receivedCents: number; receivedBySource: { source: string; label: string; cents: number }[]; paymentCount: number;
  receivableCents: number; receivableCount: number; receivableOver30Cents: number;
  owedPublishersCents: number; dueNowPublishersCents: number; paidPublishersCents: number;
  commissionPeriodCents: number; commissionOwedCents: number; commissionPendingCents: number;
}
interface Payment { id: string; receivedAt: string; orderNumber: string; source: string; sourceLabel: string; payer: string; method: string; reference: string | null; amountCents: number; booksCents: number; shippingCents: number; taxCents: number }
interface Receivable { orderId: string; orderNumber: string; retailer: string; cycle: string | null; status: string; totalCents: number; createdAt: string; ageDays: number }
interface Publisher { id: string; name: string; exempt: boolean; salesCents: number; commissionCents: number; printingCents: number; otherCents: number; paidCents: number; dueNowCents: number; accruedCents: number; owedCents: number }
interface Manager { id: string | null; name: string; email: string | null; isDefault: boolean; shops: number; periodBooksCents: number; periodCommissionCents: number; periodOrders: number; earnedCents: number; paidCents: number; balanceCents: number; pendingCents: number }
interface Person { id: string; firstName: string | null; lastName: string | null; email: string; role: string }
interface Shop { id: string; name: string; status: string; contactEmail: string; managerId: string | null; managerSource: string | null }
interface ManagerDetail {
  user: { id: string; firstName: string | null; lastName: string | null; email: string };
  lines: { orderId: string; orderNumber: string; retailer: string; paidAt: string; booksCents: number; exemptBooksCents: number; commissionCents: number }[];
  pending: { orderNumber: string; retailer: string; commissionCents: number }[];
  payouts: { id: string; amountCents: number; paidAt: string; method: string | null; reference: string | null; note: string | null; createdBy: string | null }[];
  shops: { id: string; name: string; status: string; viaDefault: boolean; orders: number; booksCents: number; commissionCents: number; pendingCents: number }[];
}

const day = (iso: string) => new Date(iso).toLocaleDateString();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nameOf = (p: { firstName: string | null; lastName: string | null; email: string }) => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email;

/** Date presets: this month, this quarter (a catalog cycle), this year, everything. */
function presets(): { key: string; label: string; from: string; to: string }[] {
  const now = new Date();
  const y = now.getUTCFullYear(); const m = now.getUTCMonth(); const q = Math.floor(m / 3) * 3;
  return [
    { key: 'month', label: 'This month', from: iso(new Date(Date.UTC(y, m, 1))), to: iso(now) },
    { key: 'lastm', label: 'Last month', from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) },
    { key: 'quarter', label: 'This quarter', from: iso(new Date(Date.UTC(y, q, 1))), to: iso(now) },
    { key: 'lastq', label: 'Last quarter', from: iso(new Date(Date.UTC(y, q - 3, 1))), to: iso(new Date(Date.UTC(y, q, 0))) },
    { key: 'year', label: 'This year', from: iso(new Date(Date.UTC(y, 0, 1))), to: iso(now) },
    { key: 'all', label: 'All time', from: '', to: '' },
  ];
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'warn' }) {
  return <div className="stat"><div className="label">{label}</div><div className="value" style={{ color: tone === 'warn' ? '#b45309' : tone === 'good' ? '#15803d' : 'inherit' }}>{value}</div>{sub && <div className="muted" style={{ fontSize: '.78rem', marginTop: '.2rem' }}>{sub}</div>}</div>;
}

export function AdminAccounting() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'overview') as Tab;
  const [from, setFrom] = useState(() => presets()[2]!.from);
  const [to, setTo] = useState(() => presets()[2]!.to);
  const qs = `${from ? `from=${from}` : ''}${from && to ? '&' : ''}${to ? `to=${to}` : ''}`;
  const go = (t: Tab, extra: Record<string, string> = {}) => setParams(t === 'overview' ? extra : { tab: t, ...extra });
  const usesDates = tab === 'overview' || tab === 'payments' || tab === 'managers' || tab === 'books';

  return (
    <div data-testid="accounting">
      <h1>Accounting</h1>
      <div className="admin-card" style={{ padding: 0, marginBottom: '1rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', padding: '0 .5rem' }}>
          {TABS.map(([k, label]) => <button key={k} onClick={() => go(k)} style={{ padding: '.85rem 1rem', background: 'transparent', border: 'none', borderBottom: tab === k ? '3px solid var(--brand)' : '3px solid transparent', color: tab === k ? 'var(--brand)' : 'var(--ink)', fontWeight: 600, cursor: 'pointer' }}>{label}</button>)}
        </div>
      </div>
      {usesDates && (
        <div className="admin-card row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
          <strong style={{ marginRight: '.25rem' }}>Period</strong>
          {presets().map((p) => <button key={p.key} className={`btn ${from === p.from && to === p.to ? '' : 'secondary'}`} onClick={() => { setFrom(p.from); setTo(p.to); }}>{p.label}</button>)}
          <input className="inp" type="date" style={{ width: 'auto' }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <span className="muted">to</span>
          <input className="inp" type="date" style={{ width: 'auto' }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </div>
      )}
      {tab === 'overview' && <OverviewTab qs={qs} go={go} />}
      {tab === 'payments' && <PaymentsTab qs={qs} />}
      {tab === 'receivables' && <ReceivablesTab />}
      {tab === 'publishers' && <PublishersTab />}
      {tab === 'managers' && <ManagersTab qs={qs} openId={params.get('manager')} open={(id) => go('managers', id ? { manager: id } : {})} />}
      {tab === 'shops' && <ShopsTab />}
      {tab === 'books' && <BooksTab qs={qs} />}
    </div>
  );
}

function useGet<T>(path: string): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => { try { setData(await api.get<T>(path)); setError(null); } catch (e) { setError(errorMessage(e)); } }, [path]);
  useEffect(() => { setData(null); void reload(); }, [reload]);
  return { data, error, reload };
}

function OverviewTab({ qs, go }: { qs: string; go: (t: Tab) => void }) {
  const { data, error } = useGet<{ overview: Overview; statements?: StatementsDue }>(`/admin/accounting/overview?${qs}`);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const o = data.overview;
  const st = data.statements;
  return (
    <>
      {st && st.dueCount > 0 && (
        <div data-testid="statements-due-banner" style={{ margin: '0 0 1rem', padding: '.7rem .9rem', borderRadius: 8, background: st.lateCount ? '#fef2f2' : '#fffbeb', color: st.lateCount ? '#991b1b' : '#92400e', display: 'flex', gap: '.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <span><strong>{formatMoney(st.dueCents)}</strong> of manager commission is waiting to be paid on {st.dueCount} monthly statement{st.dueCount === 1 ? '' : 's'}.{st.lateCount > 0 ? <> <strong>{formatMoney(st.lateCents)} is past the 15th and late.</strong></> : st.nextDueAt ? <> Due {new Date(st.nextDueAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/Chicago' })}.</> : null}</span>
          <button className="btn" onClick={() => go('managers')}>Pay the statements</button>
        </div>
      )}
      <h3>Money in</h3>
      <div className="stat-grid">
        <Stat label="Received in this period" value={formatMoney(o.receivedCents)} sub={`${o.paymentCount} payment${o.paymentCount === 1 ? '' : 's'}`} tone="good" />
        <Stat label="Unpaid shop invoices" value={formatMoney(o.receivableCents)} sub={`${o.receivableCount} invoice${o.receivableCount === 1 ? '' : 's'} open`} tone={o.receivableCents ? 'warn' : undefined} />
        <Stat label="Of that, over 30 days old" value={formatMoney(o.receivableOver30Cents)} tone={o.receivableOver30Cents ? 'warn' : undefined} />
      </div>
      {o.receivedBySource.length > 0 && <p className="muted" style={{ fontSize: '.88rem' }}>Received by type: {o.receivedBySource.map((s) => `${s.label} ${formatMoney(s.cents)}`).join(' · ')}</p>}
      <div className="row" style={{ gap: '.5rem', margin: '.5rem 0 1.5rem' }}><button className="btn secondary" onClick={() => go('payments')}>See every payment</button><button className="btn secondary" onClick={() => go('receivables')}>See unpaid invoices</button></div>

      <h3>Owed to publishers</h3>
      <div className="stat-grid">
        <Stat label="Total owed to publishers" value={formatMoney(o.owedPublishersCents)} tone={o.owedPublishersCents > 0 ? 'warn' : undefined} />
        <Stat label="Due now" value={formatMoney(o.dueNowPublishersCents)} sub="on statements issued and not yet paid" />
        <Stat label="Paid to publishers, all time" value={formatMoney(o.paidPublishersCents)} />
      </div>
      <div className="row" style={{ gap: '.5rem', margin: '.5rem 0 1.5rem' }}><button className="btn secondary" onClick={() => go('publishers')}>See each publisher</button><Link className="btn secondary" to="/admin/pod/payouts">Issue statements and pay</Link></div>

      <h3>Manager commission</h3>
      <div className="stat-grid">
        <Stat label="Earned in this period" value={formatMoney(o.commissionPeriodCents)} sub="on shop orders paid in the period" />
        <Stat label="Earned and not yet paid out" value={formatMoney(o.commissionOwedCents)} tone={o.commissionOwedCents > 0 ? 'warn' : undefined} />
        <Stat label="Still to come" value={formatMoney(o.commissionPendingCents)} sub="on invoices shops have not paid" />
      </div>
      <div className="row" style={{ gap: '.5rem', margin: '.5rem 0' }}><button className="btn secondary" onClick={() => go('managers')}>See each manager</button><button className="btn secondary" onClick={() => go('shops')}>Assign shops to managers</button></div>
    </>
  );
}

function PaymentsTab({ qs }: { qs: string }) {
  const [source, setSource] = useState('');
  const q = `${qs}${source ? `${qs ? '&' : ''}source=${source}` : ''}`;
  const { data, error } = useGet<{ payments: Payment[] }>(`/admin/accounting/payments?${q}`);
  const rows = data?.payments ?? [];
  const total = rows.reduce((n, p) => n + p.amountCents, 0);
  return (
    <div className="admin-card">
      <div className="spread" style={{ flexWrap: 'wrap', gap: '.5rem', marginBottom: '.75rem' }}>
        <div className="row" style={{ gap: '.5rem', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Payments received</h3>
          <select className="inp" style={{ width: 'auto' }} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Type"><option value="">All types</option><option value="retailer">Wholesale (comic shops)</option><option value="shop">Merch shop</option><option value="listing_fee">Listing fees</option></select>
        </div>
        <div className="row" style={{ gap: '.75rem', alignItems: 'center' }}><strong>{formatMoney(total)}</strong><a className="btn secondary" href={`/api/admin/accounting/payments.csv?${q}`}>Download spreadsheet</a></div>
      </div>
      {error && <div className="error">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">No payments in this period.</p> : (
        <table className="admin-table"><thead><tr><th>Date</th><th>Order</th><th>Type</th><th>Paid by</th><th>Method</th><th style={{ textAlign: 'right' }}>Books</th><th style={{ textAlign: 'right' }}>Shipping</th><th style={{ textAlign: 'right' }}>Tax</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
          {rows.map((p) => <tr key={p.id} data-testid="payment-row"><td>{day(p.receivedAt)}</td><td><code>{p.orderNumber}</code></td><td>{p.sourceLabel}</td><td>{p.payer}</td><td>{p.method}{p.reference ? <div className="muted" style={{ fontSize: '.75rem', wordBreak: 'break-all' }}>{p.reference}</div> : null}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.booksCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.shippingCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.taxCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(p.amountCents)}</strong></td></tr>)}
        </tbody></table>
      )}
    </div>
  );
}

function ReceivablesTab() {
  const { data, error } = useGet<{ receivables: Receivable[] }>('/admin/accounting/receivables');
  const rows = data?.receivables ?? [];
  return (
    <div className="admin-card">
      <div className="spread" style={{ marginBottom: '.75rem' }}><h3 style={{ margin: 0 }}>Wholesale invoices not paid yet</h3><strong>{formatMoney(rows.reduce((n, r) => n + r.totalCents, 0))}</strong></div>
      <p className="muted" style={{ fontSize: '.85rem' }}>Oldest first. Send the invoice again or mark one paid from <Link to="/admin/pod/orders?status=unpaid">Orders</Link>.</p>
      {error && <div className="error">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">Every shop invoice is paid.</p> : (
        <table className="admin-table"><thead><tr><th>Invoice</th><th>Comic shop</th><th>Catalog</th><th>Status</th><th>Opened</th><th>Age</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.orderId}><td><code>{r.orderNumber}</code></td><td>{r.retailer}</td><td>{r.cycle ?? ''}</td><td>{r.status.toLowerCase()}</td><td>{day(r.createdAt)}</td><td style={{ color: r.ageDays > 30 ? '#b91c1c' : 'inherit' }}>{r.ageDays} day{r.ageDays === 1 ? '' : 's'}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(r.totalCents)}</strong></td></tr>)}
        </tbody></table>
      )}
    </div>
  );
}

function CardFeeCard() {
  const { data, reload } = useGet<{ rate: { bps: number; fixedCents: number } }>('/admin/accounting/card-fee');
  const toast = useToast();
  const [pct, setPct] = useState(''); const [fixed, setFixed] = useState('');
  useEffect(() => { if (data) { setPct(String(data.rate.bps / 100)); setFixed((data.rate.fixedCents / 100).toFixed(2)); } }, [data]);
  const save = async () => { try { await api.put('/admin/accounting/card-fee', { percent: Number(pct), fixed: Number(fixed) }); toast.success('Card fee rate saved.'); await reload(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div className="admin-card" data-testid="card-fee-card">
      <h3 style={{ marginTop: 0 }}>Card fees on owners' titles</h3>
      <p className="muted" style={{ fontSize: '.85rem', maxWidth: 820 }}>Publishers marked as an owners' imprint pay no distribution charge, so they carry their own card fees. When a shop pays an order by card, the fee on the imprint's share of that payment is taken off the imprint's payout at this rate and shows on its statement as “Card processing fee at cost”. Enter what your card processor actually charges. Orders paid by check or transfer cost nothing.</p>
      <p className="muted" style={{ fontSize: '.85rem', maxWidth: 820 }}>The standard rate is <strong>2.9% + 30¢</strong> per successful card charge, which is what is set here unless you change it. The processor also charges extras the site cannot see and does not pass on by itself: <strong>+1.5%</strong> on international cards, <strong>+1%</strong> when a currency is converted, <strong>$15</strong> for each dispute, and it keeps the original fee when a payment is refunded. If one of those lands on an owners' title, take it off that imprint with an adjustment on its page under Payouts.</p>
      <div className="row" style={{ gap: '.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label>Percent of the payment<input className="inp" type="number" step="0.01" min="0" style={{ width: 120 }} value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Card fee percent" /></label>
        <label>Plus per payment ($)<input className="inp" type="number" step="0.01" min="0" style={{ width: 120 }} value={fixed} onChange={(e) => setFixed(e.target.value)} aria-label="Card fee fixed" /></label>
        <button className="btn secondary" onClick={() => void save()}>Save rate</button>
      </div>
      <p className="muted" style={{ fontSize: '.8rem', margin: '.5rem 0 0' }}>Mark a publisher as an owners' imprint on its page under <Link to="/admin/pod/publishers">Publishers</Link> → Edit.</p>
    </div>
  );
}

function PublishersTab() {
  const { data, error } = useGet<{ publishers: Publisher[] }>('/admin/accounting/publishers');
  const rows = data?.publishers ?? [];
  const sum = (k: keyof Publisher) => rows.reduce((n, r) => n + (r[k] as number), 0);
  return (
    <>
    <div className="admin-card">
      <div className="spread" style={{ flexWrap: 'wrap', gap: '.5rem', marginBottom: '.75rem' }}><h3 style={{ margin: 0 }}>What is owed to each publisher</h3><div className="row" style={{ gap: '.5rem' }}><a className="btn secondary" href="/api/admin/accounting/publishers.csv">Download spreadsheet</a><Link className="btn" to="/admin/pod/payouts">Issue statements and pay</Link></div></div>
      <p className="muted" style={{ fontSize: '.85rem', maxWidth: 820 }}>Sales post when a catalog locks. <strong>Due now</strong> is on statements you have issued and not yet paid. <strong>Not on a statement yet</strong> has been earned and is waiting for you to issue one. Commission and printing show as deductions.</p>
      {error && <div className="error">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">Nothing has been sold yet, so nothing is owed.</p> : (
        <table className="admin-table"><thead><tr><th>Publisher</th><th style={{ textAlign: 'right' }}>Wholesale sales</th><th style={{ textAlign: 'right' }}>Commission</th><th style={{ textAlign: 'right' }}>Printing</th><th style={{ textAlign: 'right' }}>Credits</th><th style={{ textAlign: 'right' }}>Paid out</th><th style={{ textAlign: 'right' }}>Due now</th><th style={{ textAlign: 'right' }}>Not on a statement yet</th><th style={{ textAlign: 'right' }}>Total owed</th></tr></thead><tbody>
          {rows.map((p) => <tr key={p.id} data-testid="publisher-row"><td><Link to={`/admin/pod/publishers/${p.id}`}>{p.name}</Link>{p.exempt && <div className="muted" style={{ fontSize: '.75rem' }}>no distribution charge (owners' imprint or exempt)</div>}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.salesCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.commissionCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.printingCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.otherCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.paidCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.dueNowCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(p.accruedCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(p.owedCents)}</strong></td></tr>)}
          <tr><td><strong>Total</strong></td><td style={{ textAlign: 'right' }}>{formatMoney(sum('salesCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('commissionCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('printingCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('otherCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('paidCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('dueNowCents'))}</td><td style={{ textAlign: 'right' }}>{formatMoney(sum('accruedCents'))}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(sum('owedCents'))}</strong></td></tr>
        </tbody></table>
      )}
    </div>
    <CardFeeCard />
    </>
  );
}

function ManagersTab({ qs, openId, open }: { qs: string; openId: string | null; open: (id: string | null) => void }) {
  const { data, error, reload } = useGet<{ managers: Manager[] }>(`/admin/accounting/managers?${qs}`);
  const rows = data?.managers ?? [];
  if (openId) return <ManagerPage id={openId} qs={qs} back={() => open(null)} changed={reload} />;
  return (
    <>
    <MonthlyStatements onChange={reload} />
    <div className="admin-card">
      <h3 style={{ marginTop: 0 }}>What each manager has earned</h3>
      <p className="muted" style={{ fontSize: '.85rem', maxWidth: 820 }}>A manager earns the distribution charge on wholesale orders from the comic shops assigned to them, once the shop has paid. It is figured on what the shop paid for books, after any discount and before shipping and tax. Books from publishers that are exempt from commission earn nothing.</p>
      {error && <div className="error">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">No managers yet. Assign shops under “Shops &amp; managers”.</p> : (
        <table className="admin-table"><thead><tr><th>Manager</th><th>Shops</th><th style={{ textAlign: 'right' }}>Books paid for, this period</th><th style={{ textAlign: 'right' }}>Earned, this period</th><th style={{ textAlign: 'right' }}>Earned, all time</th><th style={{ textAlign: 'right' }}>Paid out</th><th style={{ textAlign: 'right' }}>Owed to them</th><th style={{ textAlign: 'right' }}>Still to come</th><th></th></tr></thead><tbody>
          {rows.map((m) => <tr key={m.id ?? 'none'} data-testid="manager-row"><td><strong>{m.name}</strong>{m.isDefault && <span className="badge" style={{ marginLeft: '.4rem' }}>default</span>}{m.email && <div className="muted" style={{ fontSize: '.76rem' }}>{m.email}</div>}{!m.id && <div style={{ fontSize: '.78rem', color: '#b45309' }}>These shops have no manager. Assign them, or set a default manager.</div>}</td><td>{m.shops}</td><td style={{ textAlign: 'right' }}>{formatMoney(m.periodBooksCents)}<div className="muted" style={{ fontSize: '.75rem' }}>{m.periodOrders} order{m.periodOrders === 1 ? '' : 's'}</div></td><td style={{ textAlign: 'right' }}>{formatMoney(m.periodCommissionCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(m.earnedCents)}</td><td style={{ textAlign: 'right' }}>{formatMoney(m.paidCents)}</td><td style={{ textAlign: 'right' }}><strong style={{ color: m.balanceCents > 0 ? '#b45309' : 'inherit' }}>{formatMoney(m.balanceCents)}</strong></td><td style={{ textAlign: 'right' }}>{formatMoney(m.pendingCents)}</td><td>{m.id && <button className="btn secondary" onClick={() => open(m.id)}>Open</button>}</td></tr>)}
        </tbody></table>
      )}
    </div>
    </>
  );
}

function ManagerPage({ id, qs, back, changed }: { id: string; qs: string; back: () => void; changed: () => Promise<void> }) {
  const { data, error, reload } = useGet<ManagerDetail>(`/admin/accounting/managers/${id}?${qs}`);
  const all = useGet<ManagerDetail>(`/admin/accounting/managers/${id}`);
  const toast = useToast(); const confirm = useConfirm();
  const [f, setF] = useState({ amount: '', paidAt: iso(new Date()), method: '', reference: '', note: '' });
  const [busy, setBusy] = useState(false);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const earnedAll = (all.data?.lines ?? []).reduce((n, l) => n + l.commissionCents, 0);
  const paid = data.payouts.reduce((n, p) => n + p.amountCents, 0);
  const balance = earnedAll - paid;
  const refresh = async () => { await Promise.all([reload(), all.reload(), changed()]); };
  const pay = async () => {
    setBusy(true);
    try { await api.post(`/admin/accounting/managers/${id}/payouts`, { amount: Number(f.amount), paidAt: f.paidAt, method: f.method, reference: f.reference, note: f.note }); toast.success('Payout recorded.'); setF({ ...f, amount: '', reference: '', note: '' }); await refresh(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const undo = async (pid: string) => { if (!(await confirm({ title: 'Remove this payout record?', body: 'Use this only to correct a mistake. It does not move any money.', confirmLabel: 'Remove', danger: true }))) return; try { await api.del(`/admin/accounting/payouts/${pid}`); await refresh(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div data-testid="manager-page">
      <button className="btn secondary" onClick={back} style={{ marginBottom: '.75rem' }}>← All managers</button>
      <h2 style={{ margin: '0 0 .25rem' }}>{nameOf(data.user)}</h2>
      <div className="muted" style={{ marginBottom: '1rem' }}>{data.user.email}</div>
      <div className="stat-grid">
        <Stat label="Earned in this period" value={formatMoney(data.lines.reduce((n, l) => n + l.commissionCents, 0))} sub={`${data.lines.length} paid order${data.lines.length === 1 ? '' : 's'}`} />
        <Stat label="Earned, all time" value={formatMoney(earnedAll)} />
        <Stat label="Paid out" value={formatMoney(paid)} />
        <Stat label="Owed to them now" value={formatMoney(balance)} tone={balance > 0 ? 'warn' : 'good'} />
        <Stat label="Still to come" value={formatMoney(data.pending.reduce((n, l) => n + l.commissionCents, 0))} sub="on unpaid invoices" />
      </div>

      <div className="admin-card" style={{ marginTop: '1rem' }}>
        <h3 style={{ marginTop: 0 }}>Record a commission payout</h3>
        <p className="muted" style={{ fontSize: '.85rem' }}>This records money you have already paid them (check, transfer, Zelle). It does not send anything.</p>
        <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label>Amount ($)<input className="inp" type="number" min="0" step="0.01" style={{ width: 130 }} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} aria-label="Payout amount" /></label>
          <label>Paid on<input className="inp" type="date" style={{ width: 'auto' }} value={f.paidAt} onChange={(e) => setF({ ...f, paidAt: e.target.value })} /></label>
          <label>How<input className="inp" style={{ width: 140 }} placeholder="Check, Zelle…" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} /></label>
          <label>Reference<input className="inp" style={{ width: 150 }} placeholder="Check #, note" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
          {balance > 0 && <button className="btn secondary" type="button" onClick={() => setF({ ...f, amount: (balance / 100).toFixed(2) })}>Fill what is owed</button>}
          <button className="btn" disabled={busy || !(Number(f.amount) > 0)} onClick={() => void pay()} data-testid="record-payout">{busy ? 'Saving…' : 'Record payout'}</button>
        </div>
        {data.payouts.length > 0 && (
          <table className="admin-table" style={{ marginTop: '1rem' }}><thead><tr><th>Paid on</th><th>How</th><th>Reference</th><th>Recorded by</th><th style={{ textAlign: 'right' }}>Amount</th><th></th></tr></thead><tbody>
            {data.payouts.map((p) => <tr key={p.id} data-testid="payout-row"><td>{day(p.paidAt)}</td><td>{p.method ?? ''}</td><td>{p.reference ?? ''}</td><td className="muted">{p.createdBy ?? ''}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(p.amountCents)}</strong></td><td><button className="btn secondary" onClick={() => void undo(p.id)}>Remove</button></td></tr>)}
          </tbody></table>
        )}
      </div>

      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Their comic shops</h3>
        {data.shops.length === 0 ? <p className="muted">No shops assigned.</p> : (
          <table className="admin-table"><thead><tr><th>Comic shop</th><th>Paid orders, this period</th><th style={{ textAlign: 'right' }}>Books paid for</th><th style={{ textAlign: 'right' }}>Commission</th><th style={{ textAlign: 'right' }}>Still to come</th></tr></thead><tbody>
            {data.shops.map((s) => <tr key={s.id}><td><Link to={`/admin/pod/retailers/${s.id}`}>{s.name}</Link>{s.viaDefault && <span className="muted" style={{ fontSize: '.76rem' }}> · theirs as the default manager</span>}{s.status !== 'ACTIVE' && <span className="muted" style={{ fontSize: '.76rem' }}> · {s.status.toLowerCase()}</span>}</td><td>{s.orders}</td><td style={{ textAlign: 'right' }}>{formatMoney(s.booksCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(s.commissionCents)}</strong></td><td style={{ textAlign: 'right' }}>{formatMoney(s.pendingCents)}</td></tr>)}
          </tbody></table>
        )}
      </div>

      <div className="admin-card">
        <div className="spread" style={{ marginBottom: '.5rem' }}><h3 style={{ margin: 0 }}>The orders behind the figure</h3><a className="btn secondary" href={`/api/admin/accounting/managers/${id}/commission.csv?${qs}`}>Download spreadsheet</a></div>
        {data.lines.length === 0 ? <p className="muted">No paid orders from their shops in this period.</p> : (
          <table className="admin-table"><thead><tr><th>Paid on</th><th>Order</th><th>Comic shop</th><th style={{ textAlign: 'right' }}>Books</th><th style={{ textAlign: 'right' }}>Exempt books</th><th style={{ textAlign: 'right' }}>Commission</th></tr></thead><tbody>
            {data.lines.map((l) => <tr key={l.orderId} data-testid="commission-line"><td>{day(l.paidAt)}</td><td><code>{l.orderNumber}</code></td><td>{l.retailer}</td><td style={{ textAlign: 'right' }}>{formatMoney(l.booksCents)}</td><td style={{ textAlign: 'right' }} className="muted">{l.exemptBooksCents ? formatMoney(l.exemptBooksCents) : ''}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(l.commissionCents)}</strong></td></tr>)}
          </tbody></table>
        )}
      </div>
    </div>
  );
}

function ShopsTab() {
  const { data, error, reload } = useGet<{ shops: Shop[]; defaultManagerId: string | null; rotation: string[]; next: string | null }>('/admin/accounting/shops');
  const people = useGet<{ people: Person[] }>('/admin/accounting/people');
  const toast = useToast();
  const [q, setQ] = useState('');
  const list = people.data?.people ?? [];
  const assign = async (shop: Shop, managerId: string) => { try { await api.put(`/admin/accounting/shops/${shop.id}/manager`, { managerId: managerId || null }); toast.success(`${shop.name} ${managerId ? 'assigned' : 'set to the default manager'}.`); await reload(); } catch (e) { toast.error(errorMessage(e)); } };
  const setDefault = async (managerId: string) => { try { await api.put('/admin/accounting/default-manager', { managerId: managerId || null }); toast.success('Default manager saved.'); await reload(); } catch (e) { toast.error(errorMessage(e)); } };
  const rotation = data?.rotation ?? [];
  const saveRotation = async (ids: string[]) => { try { await api.put('/admin/accounting/rotation', { managerIds: ids }); await reload(); } catch (e) { toast.error(errorMessage(e)); } };
  const move = (i: number, by: number) => { const next = [...rotation]; const j = i + by; if (j < 0 || j >= next.length) return; [next[i], next[j]] = [next[j]!, next[i]!]; void saveRotation(next); };
  const who = (id: string) => { const p = list.find((x) => x.id === id); return p ? nameOf(p) : 'Unknown account'; };
  const confirm = useConfirm();
  const [nm, setNm] = useState({ firstName: '', lastName: '', email: '' });
  const [adding, setAdding] = useState(false);
  const addManager = async () => {
    setAdding(true);
    try {
      const r = await api.post<{ manager: { email: string }; created: boolean; invited: boolean; inviteError: string | null }>('/admin/accounting/managers', nm);
      toast.success(r.created ? (r.invited ? `${r.manager.email} is now a manager. An email to set their password is on its way.` : `${r.manager.email} is now a manager, but the invitation email failed (${r.inviteError}). Use "Resend activation link" on their account.`) : `${r.manager.email} added to the rotation.`);
      setNm({ firstName: '', lastName: '', email: '' });
      await Promise.all([reload(), people.reload()]);
    } catch (e) { toast.error(errorMessage(e)); } finally { setAdding(false); }
  };
  const handOff = async (id: string) => {
    const others = rotation.filter((x) => x !== id);
    if (others.length === 0) { toast.error('There is no other manager to give the shops to. Add one first.'); return; }
    if (!(await confirm({ title: `Hand off ${who(id)}'s shops?`, body: `Use this when a manager leaves. ${who(id)} comes out of the rotation and every shop they have is given to the remaining managers in turn. What ${who(id)} already earned on paid orders stays theirs and stays on their page until you pay it.`, confirmLabel: 'Hand off their shops', danger: true }))) return;
    try { const r = await api.post<{ moved: number }>(`/admin/accounting/managers/${id}/reassign`); toast.success(`${r.moved} shop${r.moved === 1 ? '' : 's'} handed to the other managers.`); await reload(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const shops = (data?.shops ?? []).filter((s) => !q || `${s.name} ${s.contactEmail}`.toLowerCase().includes(q.toLowerCase()));
  const defName = list.find((p) => p.id === data?.defaultManagerId);
  return (
    <>
      <div className="admin-card" data-testid="rotation-card">
        <h3 style={{ marginTop: 0 }}>Managers</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 800 }}>A comic shop that signs up on its own is given to the managers in turn, in the order below, when you approve it: the first shop to the first manager, the next shop to the next, and round again. A shop a manager brings in themselves is assigned to that manager by hand in the table further down. Managers are staff or admin accounts; create one under <Link to="/admin/users">Users &amp; access</Link>.</p>
        {rotation.length === 0 ? <p style={{ color: '#b45309' }}>No managers in the rotation yet. Until you add some, shops that sign up on their own go to the default manager.</p> : (
          <ol style={{ margin: '.5rem 0 1rem', paddingLeft: '1.25rem', display: 'grid', gap: '.4rem' }}>
            {rotation.map((id, i) => (
              <li key={id} data-testid="rotation-row">
                <span className="row" style={{ gap: '.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <strong>{who(id)}</strong>
                  {data?.next === id && <span className="badge" data-testid="rotation-next">gets the next shop</span>}
                  <button className="btn secondary" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${who(id)} up`}>↑</button>
                  <button className="btn secondary" disabled={i === rotation.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${who(id)} down`}>↓</button>
                  <button className="btn secondary" onClick={() => void saveRotation(rotation.filter((x) => x !== id))}>Remove</button>
                  <button className="btn secondary" onClick={() => void handOff(id)} data-testid="hand-off">Leaving: hand off their shops</button>
                </span>
              </li>
            ))}
          </ol>
        )}
        <select className="inp" style={{ maxWidth: 360 }} value="" onChange={(e) => { if (e.target.value) void saveRotation([...rotation, e.target.value]); }} aria-label="Add a manager to the rotation" data-testid="rotation-add">
          <option value="">Add a manager to the rotation…</option>
          {list.filter((p) => !rotation.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{nameOf(p)} ({p.email})</option>)}
        </select>
        <p className="muted" style={{ fontSize: '.8rem', margin: '.5rem 0 1rem' }}>“Remove” stops new shops going to them; the shops they already have stay theirs. “Leaving” also gives their shops to the others.</p>
        <h4 style={{ margin: '0 0 .4rem' }}>Add a new manager</h4>
        <p className="muted" style={{ fontSize: '.85rem', margin: '0 0 .5rem' }}>Creates their staff account, emails them a link to set a password, and puts them at the end of the rotation. They can see Distribution and their own commission, nothing else, until you give them more under Users &amp; access.</p>
        <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label>First name<input className="inp" style={{ width: 150 }} value={nm.firstName} onChange={(e) => setNm({ ...nm, firstName: e.target.value })} /></label>
          <label>Last name<input className="inp" style={{ width: 150 }} value={nm.lastName} onChange={(e) => setNm({ ...nm, lastName: e.target.value })} /></label>
          <label>Email<input className="inp" type="email" style={{ width: 240 }} value={nm.email} onChange={(e) => setNm({ ...nm, email: e.target.value })} aria-label="New manager email" /></label>
          <button className="btn" disabled={adding || !/.+@.+\..+/.test(nm.email)} onClick={() => void addManager()} data-testid="add-manager">{adding ? 'Adding…' : 'Add manager'}</button>
        </div>
      </div>
      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Default manager</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 780 }}>Earns the commission on any shop that has no manager: shops that were approved before a rotation was set up, or while it was empty.</p>
        <select className="inp" style={{ maxWidth: 360 }} value={data?.defaultManagerId ?? ''} onChange={(e) => void setDefault(e.target.value)} aria-label="Default manager" data-testid="default-manager">
          <option value="">Nobody (unassigned shops earn no one commission)</option>
          {list.map((p) => <option key={p.id} value={p.id}>{nameOf(p)} ({p.email})</option>)}
        </select>
      </div>
      <div className="admin-card">
        <div className="spread" style={{ flexWrap: 'wrap', gap: '.5rem', marginBottom: '.75rem' }}><h3 style={{ margin: 0 }}>Which manager each comic shop belongs to</h3><input className="inp" style={{ maxWidth: 260 }} placeholder="Find a shop" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <p className="muted" style={{ fontSize: '.85rem' }}>Changing a shop's manager changes who earns on that shop's future payments. Commission on orders already paid stays with the manager who had the shop at the time.</p>
        {error && <div className="error">{error}</div>}
        {!data ? <p className="muted">Loading…</p> : shops.length === 0 ? <p className="muted">No comic shops yet.</p> : (
          <table className="admin-table"><thead><tr><th>Comic shop</th><th>Status</th><th>Manager</th></tr></thead><tbody>
            {shops.map((s) => <tr key={s.id} data-testid="shop-row"><td><Link to={`/admin/pod/retailers/${s.id}`}>{s.name}</Link><div className="muted" style={{ fontSize: '.76rem' }}>{s.contactEmail}</div></td><td>{s.status.toLowerCase()}</td><td>
              {s.managerSource === 'rotation' && <div className="muted" style={{ fontSize: '.75rem' }}>assigned by rotation</div>}
              <select className="inp" style={{ maxWidth: 340 }} value={s.managerId ?? ''} onChange={(e) => void assign(s, e.target.value)} aria-label={`Manager for ${s.name}`}>
                <option value="">Default manager{defName ? ` (${nameOf(defName)})` : ' (none set)'}</option>
                {list.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
              </select>
            </td></tr>)}
          </tbody></table>
        )}
      </div>
    </>
  );
}
