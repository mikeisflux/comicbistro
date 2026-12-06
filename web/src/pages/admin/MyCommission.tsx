/**
 * /admin/my-commission: what a manager sees about their own money. Their
 * comic shops, the paid orders their commission comes from, what they have
 * been paid and what they are still owed. Read-only, and only ever their own
 * figures; the full books are Admin → Accounting.
 */
import { useEffect, useState } from 'react';
import { api, formatMoney } from '../../api/client';
import { StatementStatus, type Statement } from './AccountingExtras';
import { PayoutAccountCard } from '../../components/PayoutAccountCard';
import { Help } from '../../components/Tips';

interface Mine {
  isManager: boolean;
  earnedAllCents?: number;
  lines?: { orderId: string; orderNumber: string; retailer: string; paidAt: string; booksCents: number; exemptBooksCents: number; commissionCents: number }[];
  pending?: { orderNumber: string; retailer: string; commissionCents: number }[];
  payouts?: { id: string; amountCents: number; paidAt: string; method: string | null; reference: string | null }[];
  statements?: Statement[];
  shops?: { id: string; name: string; status: string; orders: number; booksCents: number; commissionCents: number; pendingCents: number }[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(s).toLocaleDateString();

export function MyCommission() {
  const now = new Date();
  const y = now.getUTCFullYear(); const m = now.getUTCMonth();
  const presets = [
    { label: 'This month', from: iso(new Date(Date.UTC(y, m, 1))), to: iso(now) },
    { label: 'Last month', from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) },
    { label: 'This year', from: iso(new Date(Date.UTC(y, 0, 1))), to: iso(now) },
    { label: 'All time', from: '', to: '' },
  ];
  const [range, setRange] = useState(presets[0]!);
  const [data, setData] = useState<Mine | null>(null);
  useEffect(() => {
    setData(null);
    const qs = `${range.from ? `from=${range.from}` : ''}${range.from && range.to ? '&' : ''}${range.to ? `to=${range.to}` : ''}`;
    api.get<Mine>(`/admin/my-commission?${qs}`).then(setData).catch(() => setData({ isManager: false }));
  }, [range]);

  if (!data) return <p className="muted">Loading…</p>;
  if (!data.isManager) return <div><h1>My commission</h1><p className="muted">You have no comic shops assigned to you, so there is no commission to show.</p></div>;
  const lines = data.lines ?? []; const payouts = data.payouts ?? []; const shops = data.shops ?? []; const pending = data.pending ?? [];
  const period = lines.reduce((n, l) => n + l.commissionCents, 0);
  const paid = payouts.reduce((n, p) => n + p.amountCents, 0);
  const owed = (data.earnedAllCents ?? 0) - paid;
  return (
    <div data-testid="my-commission">
      <h1>My commission</h1>
      <p className="muted" style={{ maxWidth: 780 }}>You earn the distribution charge on wholesale orders from your comic shops, once the shop has paid. It is figured on what the shop paid for books, after any discount and before shipping and tax. Books from the owners' own imprints earn nothing.</p>
      <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', margin: '0 0 1rem' }} data-tip="Sets the dates for the first figure, your shops table and the paid orders list.">{presets.map((p) => <button key={p.label} className={`btn ${range.label === p.label ? '' : 'secondary'}`} onClick={() => setRange(p)}>{p.label}</button>)}</div>
      <div className="stat-grid">
        <div className="stat"><div className="label">Earned, {range.label.toLowerCase()} <Help tip="Your commission on orders your shops paid within the period picked above." /></div><div className="value">{formatMoney(period)}</div></div>
        <div className="stat"><div className="label">Earned, all time <Help tip="Your commission on every paid order from your shops since you started." /></div><div className="value">{formatMoney(data.earnedAllCents ?? 0)}</div></div>
        <div className="stat"><div className="label">Paid to you <Help tip="The payments recorded to you, listed at the bottom of this page." /></div><div className="value">{formatMoney(paid)}</div></div>
        <div className="stat"><div className="label">Owed to you now <Help tip="Earned, all time, less paid to you." /></div><div className="value" style={{ color: owed > 0 ? '#15803d' : 'inherit' }}>{formatMoney(owed)}</div></div>
        <div className="stat"><div className="label">Still to come <Help tip="Commission you will earn when your shops pay the invoices still open. Nothing is earned until an order is paid." /></div><div className="value">{formatMoney(pending.reduce((n, l) => n + l.commissionCents, 0))}</div><div className="muted" style={{ fontSize: '.78rem' }}>on invoices your shops have not paid</div></div>
      </div>
      <div style={{ margin: '1rem 0' }}><PayoutAccountCard path="/admin/my-payout-account" who="you" /></div>
      <div className="admin-card" data-testid="my-statements">
        <h3 style={{ marginTop: 0 }}>Your monthly statements</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 760 }}>Each month is closed when it ends and paid on or before the 15th of the next month. You are emailed the statement, and again when the payment is sent.</p>
        {(data.statements ?? []).length === 0 ? <p className="muted">No statements yet. Your first one arrives after the first month with paid orders.</p> : (
          <table className="admin-table"><thead><tr><th>Month</th><th data-tip="Orders from your shops that were paid in that month.">Paid orders</th><th style={{ textAlign: 'right' }} data-tip="What your shops paid for books, after any discount, before shipping and tax.">Books paid for</th><th style={{ textAlign: 'right' }} data-tip="The amount you are paid for that month.">Your commission</th><th data-tip="Due with its date, late, or paid with the date and how it was paid.">Status</th></tr></thead><tbody>
            {(data.statements ?? []).map((s) => <tr key={s.id}><td><strong>{s.label}</strong></td><td>{s.orderCount}</td><td style={{ textAlign: 'right' }}>{formatMoney(s.booksCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(s.earnedCents)}</strong></td><td><StatementStatus s={s} /></td></tr>)}
          </tbody></table>
        )}
      </div>
      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Your comic shops ({shops.length})</h3>
        {shops.length === 0 ? <p className="muted">None yet. New shops are shared out between the managers in turn.</p> : (
          <table className="admin-table"><thead><tr><th>Comic shop</th><th data-tip="Orders this shop paid in the period picked above.">Paid orders</th><th style={{ textAlign: 'right' }} data-tip="What the shop paid for books in the period, after any discount, before shipping and tax.">Books paid for</th><th style={{ textAlign: 'right' }}>Your commission</th><th style={{ textAlign: 'right' }} data-tip="Commission on this shop's invoices that are not paid yet.">Still to come</th></tr></thead><tbody>
            {shops.map((s) => <tr key={s.id}><td>{s.name}{s.status !== 'ACTIVE' && <span className="muted" style={{ fontSize: '.76rem' }}> · {s.status.toLowerCase()}</span>}</td><td>{s.orders}</td><td style={{ textAlign: 'right' }}>{formatMoney(s.booksCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(s.commissionCents)}</strong></td><td style={{ textAlign: 'right' }}>{formatMoney(s.pendingCents)}</td></tr>)}
          </tbody></table>
        )}
      </div>
      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Paid orders, {range.label.toLowerCase()}</h3>
        {lines.length === 0 ? <p className="muted">No paid orders from your shops in this period.</p> : (
          <table className="admin-table"><thead><tr><th data-tip="The day the shop paid. Commission counts from this day.">Paid on</th><th>Order</th><th>Comic shop</th><th style={{ textAlign: 'right' }} data-tip="What the shop paid for books on this order, after any discount, before shipping and tax.">Books</th><th style={{ textAlign: 'right' }}>Commission</th></tr></thead><tbody>
            {lines.map((l) => <tr key={l.orderId}><td>{day(l.paidAt)}</td><td><code>{l.orderNumber}</code></td><td>{l.retailer}</td><td style={{ textAlign: 'right' }}>{formatMoney(l.booksCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(l.commissionCents)}</strong></td></tr>)}
          </tbody></table>
        )}
      </div>
      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Payments to you</h3>
        {payouts.length === 0 ? <p className="muted">Nothing has been paid out yet.</p> : (
          <table className="admin-table"><thead><tr><th>Paid on</th><th data-tip="How the payment was sent to you.">How</th><th data-tip="A check number or confirmation code, when one was recorded.">Reference</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
            {payouts.map((p) => <tr key={p.id}><td>{day(p.paidAt)}</td><td>{p.method ?? ''}</td><td>{p.reference ?? ''}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(p.amountCents)}</strong></td></tr>)}
          </tbody></table>
        )}
      </div>
    </div>
  );
}
