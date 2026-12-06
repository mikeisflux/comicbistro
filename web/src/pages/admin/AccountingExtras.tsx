/**
 * Two parts of Accounting that follow the joint venture agreement:
 * the managers' monthly statements (section 5.4: paid within 15 days after
 * each month ends) and the trade paperback and hardcover terms for Critical
 * Blast (section 6.2).
 */
import { useCallback, useEffect, useState } from 'react';
import { api, formatMoney } from '../../api/client';
import { errorMessage, useToast } from '../../components/admin/ui';
import { Help } from '../../components/Tips';

export interface Statement { id: string; managerId: string; manager: string; email: string; period: string; label: string; earnedCents: number; booksCents: number; orderCount: number; dueAt: string; status: string; late: boolean; paidAt: string | null; method: string | null; reference: string | null }
export interface StatementsDue { dueCents: number; dueCount: number; lateCents: number; lateCount: number; nextDueAt: string | null }

const day = (s: string) => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });
const today = () => new Date().toISOString().slice(0, 10);

export function StatementStatus({ s }: { s: Pick<Statement, 'status' | 'late' | 'dueAt' | 'paidAt' | 'method' | 'reference'> }) {
  if (s.status === 'PAID') return <span style={{ color: '#15803d' }} data-tip="The payment was recorded on this date, with how it was paid and the reference.">Paid {s.paidAt ? day(s.paidAt) : ''}{s.method ? ` · ${s.method}` : ''}{s.reference ? ` · ${s.reference}` : ''}</span>;
  if (s.late) return <strong style={{ color: '#b91c1c' }} data-tip="The due date has passed and no payment is recorded. Reminders go out every three days.">Late: was due {day(s.dueAt)}</strong>;
  return <span style={{ color: '#b45309' }} data-tip="Closed and waiting to be paid by this date, the 15th of the month after.">Due {day(s.dueAt)}</span>;
}

/** The statements the site has closed, with a way to pay each one. `managerId` narrows to one manager. */
export function MonthlyStatements({ managerId, onChange }: { managerId?: string; onChange?: () => void | Promise<void> }) {
  const toast = useToast();
  const [data, setData] = useState<{ statements: Statement[]; due: StatementsDue; lastMonth: string } | null>(null);
  const [paying, setPaying] = useState<Statement | null>(null);
  const [form, setForm] = useState({ paidAt: today(), method: '', reference: '' });
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState('');
  const load = useCallback(async () => { try { setData(await api.get(`/admin/accounting/statements${managerId ? `?managerId=${managerId}` : ''}`)); } catch (e) { toast.error(errorMessage(e)); } }, [managerId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (data && !month) setMonth(data.lastMonth); }, [data, month]);

  const close = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ result: { label: string; created: number; updated: number; totalCents: number } }>('/admin/accounting/statements/close', { period: month });
      toast.success(r.result.created ? `${r.result.label} closed: ${r.result.created} new statement${r.result.created === 1 ? '' : 's'}, emailed to the managers.` : r.result.updated ? `${r.result.label} brought up to date.` : `${r.result.label}: nothing new. Every manager who earned commission already has a statement.`);
      await load(); await onChange?.();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const pay = async () => {
    if (!paying) return;
    setBusy(true);
    try {
      const r = await api.post<{ emailed: boolean }>(`/admin/accounting/statements/${paying.id}/pay`, { paidAt: form.paidAt, method: form.method, reference: form.reference });
      toast.success(`${paying.label} marked paid for ${paying.manager}.${r.emailed ? ' They have been emailed.' : ' The email to them did not send; check the email settings.'}`);
      setPaying(null); setForm({ paidAt: today(), method: '', reference: '' });
      await load(); await onChange?.();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  const rows = data?.statements ?? [];
  const due = data?.due;
  return (
    <div className="admin-card" data-testid="monthly-statements">
      <div className="spread" style={{ flexWrap: 'wrap', gap: '.5rem', alignItems: 'flex-start' }}>
        <div>
          <h3 style={{ margin: 0 }}>Monthly statements</h3>
          <p className="muted" style={{ fontSize: '.85rem', maxWidth: 760, margin: '.35rem 0 0' }}>Each manager is paid within 15 days after the month ends. When a month ends the site closes it on its own: every manager gets a statement by email, and you get the list to pay, then a reminder three days before the 15th, on the 15th, and every three days while anything is late. The site does not send money. Send each payment the way you normally do, then mark it paid here and the manager is told.</p>
        </div>
        {!managerId && (
          <div className="row" style={{ gap: '.4rem', alignItems: 'flex-end' }}>
            <label style={{ fontSize: '.8rem' }}>Month <Help tip="The month to close by hand. It starts on last month." /><input className="inp" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month to close" style={{ width: 160 }} /></label>
            <button className="btn secondary" disabled={busy || !month} data-tip="Writes that month's statements now and emails new ones to the managers. Safe to repeat: it only adds or updates." onClick={() => void close()} data-testid="close-month">Close this month now</button>
          </div>
        )}
      </div>
      {due && due.dueCount > 0 && !managerId && (
        <p data-testid="statements-due-line" style={{ margin: '.75rem 0 0', padding: '.55rem .75rem', borderRadius: 6, background: due.lateCount ? '#fef2f2' : '#fffbeb', color: due.lateCount ? '#991b1b' : '#92400e', fontSize: '.9rem' }}>
          <strong>{formatMoney(due.dueCents)}</strong> to pay on {due.dueCount} statement{due.dueCount === 1 ? '' : 's'}.{due.lateCount > 0 && <> <strong>{formatMoney(due.lateCents)} is late.</strong></>}{due.nextDueAt && <> Next due {day(due.nextDueAt)}.</>}
        </p>
      )}
      {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted" style={{ marginTop: '.75rem' }}>No statements yet. The first one is written when a month ends with paid orders in it.</p> : (
        <table className="admin-table" style={{ marginTop: '.75rem' }}><thead><tr><th>Month</th>{!managerId && <th>Manager</th>}<th data-tip="Orders from the manager's shops that were paid in that month.">Paid orders</th><th style={{ textAlign: 'right' }} data-tip="What those shops paid for books, after discount, before shipping and tax.">Books paid for</th><th style={{ textAlign: 'right' }} data-tip="The amount to pay the manager for the month.">Commission</th><th>Status</th><th></th></tr></thead><tbody>
          {rows.map((s) => (
            <tr key={s.id} data-testid="statement-row">
              <td><strong>{s.label}</strong></td>
              {!managerId && <td>{s.manager}<div className="muted" style={{ fontSize: '.76rem' }}>{s.email}</div></td>}
              <td>{s.orderCount}</td>
              <td style={{ textAlign: 'right' }}>{formatMoney(s.booksCents)}</td>
              <td style={{ textAlign: 'right' }}><strong>{formatMoney(s.earnedCents)}</strong></td>
              <td><StatementStatus s={s} /></td>
              <td style={{ textAlign: 'right' }}>{s.status === 'DUE' && <button className="btn" data-tip="Opens a short form to record a payment you have already sent. The site sends no money." onClick={() => { setPaying(s); setForm({ paidAt: today(), method: '', reference: '' }); }} data-testid="pay-statement">Mark paid</button>}</td>
            </tr>
          ))}
        </tbody></table>
      )}
      {paying && (
        <div data-testid="pay-statement-form" style={{ marginTop: '.75rem', padding: '.9rem', border: '1px solid var(--line, #e5e0d5)', borderRadius: 8 }}>
          <strong>Mark {paying.label} paid: {formatMoney(paying.earnedCents)} to {paying.manager}</strong>
          <p className="muted" style={{ fontSize: '.83rem', margin: '.25rem 0 .6rem' }}>Do this after you have sent the money. It records the payment and emails {paying.manager}.</p>
          <div className="row" style={{ gap: '.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label>Paid on<input className="inp" type="date" value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} aria-label="Statement paid on" /></label>
            <label>How <Help tip="Optional: how you paid. The manager sees it on the statement." /><input className="inp" placeholder="Check, bank transfer…" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} aria-label="Statement payment method" /></label>
            <label>Reference <Help tip="Optional: a check number or confirmation code. The manager sees it on the statement." /><input className="inp" placeholder="Check number, confirmation…" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} aria-label="Statement payment reference" /></label>
            <button className="btn" disabled={busy} data-tip="Marks the statement paid, records the payout and emails the manager." onClick={() => void pay()} data-testid="confirm-pay-statement">Record payment</button>
            <button className="btn secondary" onClick={() => setPaying(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

interface BookData {
  schedule: { active: boolean; criticalBlastBps: number; distributionCharge: boolean; note: string; updatedAt: string | null; updatedBy: string | null };
  lines: { orderId: string; orderNumber: string; retailer: string; paidAt: string; tradeBooksCents: number; criticalBlastCents: number }[];
  earnedCents: number; booksCents: number; pendingCents: number;
}

/** Trades and hardcovers through Critical Blast: the schedule's two terms, and what Critical Blast has earned. */
export function BooksTab({ qs }: { qs: string }) {
  const toast = useToast();
  const [data, setData] = useState<BookData | null>(null);
  const [f, setF] = useState({ active: false, percent: '0', distributionCharge: true, note: '' });
  const load = useCallback(async () => { try { setData(await api.get<BookData>(`/admin/accounting/book-schedule?${qs}`)); } catch (e) { toast.error(errorMessage(e)); } }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (data) setF({ active: data.schedule.active, percent: String(data.schedule.criticalBlastBps / 100), distributionCharge: data.schedule.distributionCharge, note: data.schedule.note }); }, [data?.schedule.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    try { await api.put('/admin/accounting/book-schedule', { active: f.active, criticalBlastPercent: Number(f.percent) || 0, distributionCharge: f.distributionCharge, note: f.note }); toast.success(f.active ? 'Trade and hardcover terms saved and switched on.' : 'Saved. The terms are off, so trades and hardcovers are charged like any other title.'); await load(); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  if (!data) return <p className="muted">Loading…</p>;
  const pct = Number(f.percent) || 0;
  return (
    <>
      <div className="admin-card" data-testid="book-schedule-card">
        <h3 style={{ marginTop: 0 }}>Trade paperbacks and hardcovers</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 820 }}>The agreement makes Critical Blast the only channel for trade paperbacks and hardcovers, on terms the two Managing Owners set in a signed schedule. Enter those terms here once the schedule is signed. They apply to every listing whose format is Graphic novel, Trade paperback or Hardcover, except the owners' own imprints, which are never charged. While this is off, those books are charged the same as a comic.</p>
        <div style={{ display: 'grid', gap: '.75rem', maxWidth: 640 }}>
          <label className="row" style={{ gap: '.5rem', alignItems: 'center' }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} data-testid="book-active" /> <span><strong>The schedule is signed: use these terms</strong> <Help tip="Off: trades and hardcovers are charged like any comic. On: the percent and the choice below apply to them." /></span></label>
          <label>What Critical Blast earns (percent of the wholesale total) <Help tip="Charged to the publisher on each trade or hardcover sale. Example: 5 means $5.00 on $100.00 at wholesale." /><input className="inp" type="number" min="0" max="99" step="0.01" style={{ width: 140, display: 'block' }} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} aria-label="Critical Blast percent" /></label>
          <label className="row" style={{ gap: '.5rem', alignItems: 'center' }}><input type="checkbox" checked={f.distributionCharge} onChange={(e) => setF({ ...f, distributionCharge: e.target.checked })} data-testid="book-charge" /> <span>The managers' distribution charge is taken on these books as well <Help tip="Ticked: the shop's manager also earns the usual charge on these books. Unticked: the manager earns nothing on them." /></span></label>
          <label>Note (the schedule's date, where the signed copy is kept)<input className="inp" style={{ display: 'block', width: '100%' }} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} aria-label="Schedule note" /></label>
        </div>
        <p style={{ fontSize: '.88rem', margin: '.85rem 0', padding: '.55rem .75rem', background: '#faf6ec', borderRadius: 6, maxWidth: 820 }} data-testid="book-example">
          {f.active
            ? <>On $100.00 of trades or hardcovers at wholesale, the publisher is charged <strong>${pct.toFixed(2)}</strong> for Critical Blast{f.distributionCharge ? <> and the usual distribution charge for the shop's manager</> : <> and <strong>no</strong> distribution charge, so the shop's manager earns nothing on those books</>}.</>
            : <>Off. A trade or hardcover is charged the usual distribution charge and nothing goes to Critical Blast.</>}
        </p>
        <div className="row" style={{ gap: '.75rem', alignItems: 'center' }}><button className="btn" data-tip="Only an admin can change these terms." onClick={() => void save()} data-testid="save-book-schedule">Save terms</button>{data.schedule.updatedAt && <span className="muted" style={{ fontSize: '.8rem' }}>Last changed {day(data.schedule.updatedAt)}{data.schedule.updatedBy ? ` by ${data.schedule.updatedBy}` : ''}</span>}</div>
        <p className="muted" style={{ fontSize: '.8rem', margin: '.6rem 0 0', maxWidth: 820 }}>Change these between catalogs, not while one is locking: a catalog that has already locked keeps the charges it was locked with unless its orders change.</p>
      </div>
      <div className="admin-card">
        <div className="spread" style={{ flexWrap: 'wrap', gap: '.5rem' }}><h3 style={{ margin: 0 }}>What Critical Blast has earned</h3><a data-tip="Downloads the orders below as a CSV file for a spreadsheet." className="btn secondary" href={`/api/admin/accounting/book-schedule.csv?${qs}`}>Download spreadsheet</a></div>
        <div className="stat-grid" style={{ marginTop: '.75rem' }}>
          <div className="stat"><div className="label">Trades and hardcovers paid for, this period <Help tip="What shops paid for books under these terms, on orders paid in the period." /></div><div className="value">{formatMoney(data.booksCents)}</div></div>
          <div className="stat"><div className="label">Critical Blast's share, this period <Help tip="The set percent of those books, on orders paid in the period." /></div><div className="value" data-testid="cb-earned">{formatMoney(data.earnedCents)}</div></div>
          <div className="stat"><div className="label">Still to come <Help tip="The share on orders shops have placed and not yet paid." /></div><div className="value">{formatMoney(data.pendingCents)}</div><div className="muted" style={{ fontSize: '.78rem' }}>on invoices shops have not paid</div></div>
        </div>
        {data.lines.length === 0 ? <p className="muted">No paid orders with trades or hardcovers under these terms in this period.</p> : (
          <table className="admin-table"><thead><tr><th>Paid on</th><th>Order</th><th>Comic shop</th><th style={{ textAlign: 'right' }} data-tip="What the shop paid for the trades and hardcovers on this order.">Trades and hardcovers</th><th style={{ textAlign: 'right' }} data-tip="The set percent of that amount.">Critical Blast's share</th></tr></thead><tbody>
            {data.lines.map((l) => <tr key={l.orderId}><td>{day(l.paidAt)}</td><td><code>{l.orderNumber}</code></td><td>{l.retailer}</td><td style={{ textAlign: 'right' }}>{formatMoney(l.tradeBooksCents)}</td><td style={{ textAlign: 'right' }}><strong>{formatMoney(l.criticalBlastCents)}</strong></td></tr>)}
          </tbody></table>
        )}
      </div>
    </>
  );
}
