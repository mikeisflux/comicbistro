/**
 * /admin/sentinel: every bug the site caught by itself. Server failures and
 * browser crashes are grouped so one bug is one row with a count; open a row
 * for where it happened and the stack trace, resolve it once it is fixed. A
 * resolved bug that happens again reopens by itself.
 */
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorMessage, useConfirm, useToast } from '../../components/admin/ui';

interface Report {
  id: string; source: 'server' | 'browser'; kind: string; message: string; stack: string | null; url: string | null; method: string | null; status: number | null;
  userEmail: string | null; userAgent: string | null; release: string | null; count: number; firstSeenAt: string; lastSeenAt: string; resolvedAt: string | null; resolvedBy: string | null; note: string | null;
}
type State = 'open' | 'resolved' | 'all';

const KIND: Record<string, string> = { error: 'Error', crash: 'Page crash', rejection: 'Unhandled', api: 'API' };
const ago = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

export function AdminSentinel() {
  const [state, setState] = useState<State>('open');
  const [reports, setReports] = useState<Report[] | null>(null);
  const [counts, setCounts] = useState({ open: 0, resolved: 0, today: 0 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try { const r = await api.get<{ reports: Report[]; counts: typeof counts }>(`/admin/sentinel?state=${state}`); setReports(r.reports); setCounts(r.counts); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [state]);
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 30_000); return () => window.clearInterval(t); }, [load]);

  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); } catch (e) { toast.error(errorMessage(e)); } };
  const clear = async () => { if (await confirm({ title: 'Delete every resolved report?', body: 'Open reports stay. A deleted bug that happens again is recorded as new.', confirmLabel: 'Delete resolved', danger: true })) await act(() => api.post('/admin/sentinel/clear'), 'Resolved reports deleted'); };

  return (
    <div>
      <h1>Sentinel</h1>
      <p className="muted" style={{ maxWidth: 760 }}>The site watches itself. Server failures and crashes in visitors' browsers are recorded here automatically, grouped so one bug is one row. Resolve a report once it is fixed; if it happens again it comes back.</p>
      <div className="stat-grid">
        <div className="stat" data-tip="Distinct bugs nobody has marked resolved. This is the number on the Sentinel menu item."><div className="label">Open bugs</div><div className="value" style={{ color: counts.open ? '#b91c1c' : '#15803d' }} data-testid="sentinel-open">{counts.open}</div></div>
        <div className="stat" data-tip="Bugs that happened at least once in the last day."><div className="label">Active in the last 24 hours</div><div className="value">{counts.today}</div></div>
        <div className="stat"><div className="label">Resolved</div><div className="value">{counts.resolved}</div></div>
      </div>
      <div className="admin-card" style={{ marginTop: '1rem' }}>
        <div className="spread" style={{ marginBottom: '.75rem', flexWrap: 'wrap', gap: '.5rem' }}>
          <div className="row" style={{ gap: '.4rem' }}>
            {(['open', 'resolved', 'all'] as State[]).map((s) => <button key={s} className={`btn ${state === s ? '' : 'secondary'}`} onClick={() => { setState(s); setReports(null); }} data-tip={s === 'open' ? 'Bugs still waiting to be fixed.' : s === 'resolved' ? 'Bugs marked fixed. One that happens again moves back to Open by itself.' : 'Open and resolved together.'}>{s === 'open' ? `Open (${counts.open})` : s === 'resolved' ? `Resolved (${counts.resolved})` : 'All'}</button>)}
          </div>
          <div className="row" style={{ gap: '.4rem' }}><button className="btn secondary" onClick={() => void load()} data-tip="Load the latest reports now. The list also refreshes by itself every 30 seconds.">Refresh</button>{counts.resolved > 0 && <button className="btn secondary" onClick={() => void clear()} data-tip="Removes every resolved report for good after you confirm. Open reports stay.">Delete resolved</button>}</div>
        </div>
        {error && <div className="error">{error}</div>}
        {!reports ? <p className="muted">Loading…</p> : reports.length === 0 ? <p className="muted" data-testid="sentinel-empty">{state === 'open' ? 'No open bugs. Nothing has gone wrong that is still waiting on you.' : 'Nothing here.'}</p> : (
          <table className="admin-table">
            <thead><tr><th data-tip="Where it was caught (server or a visitor browser), the kind of failure, and the error message. Click a row for details.">What went wrong</th><th data-tip="The page or API address where it happened.">Where</th><th data-tip="How many times this same bug has been recorded.">Times</th><th>Last seen</th><th></th></tr></thead>
            <tbody>
              {reports.map((r) => (
                <Fragment key={r.id}>
                  <tr onClick={() => setOpenId(openId === r.id ? null : r.id)} style={{ cursor: 'pointer', opacity: r.resolvedAt ? 0.6 : 1 }} data-testid="sentinel-row">
                    <td style={{ maxWidth: 460 }}><span className="badge" style={{ marginRight: '.4rem' }}>{r.source === 'server' ? 'Server' : 'Browser'} · {KIND[r.kind] ?? r.kind}</span><strong style={{ wordBreak: 'break-word' }}>{r.message.slice(0, 200)}</strong></td>
                    <td className="muted" style={{ wordBreak: 'break-all', maxWidth: 260 }}>{r.method ? `${r.method} ` : ''}{r.url ?? ''}</td>
                    <td>{r.count}</td>
                    <td className="muted" title={new Date(r.lastSeenAt).toLocaleString()}>{ago(r.lastSeenAt)}</td>
                    <td style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      {r.resolvedAt ? <button className="btn secondary" onClick={() => void act(() => api.post(`/admin/sentinel/${r.id}/reopen`), 'Reopened')} data-tip="Move this bug back to Open.">Reopen</button> : <button className="btn" onClick={() => void act(() => api.post(`/admin/sentinel/${r.id}/resolve`), 'Marked resolved')} data-tip="Mark it fixed. If the same bug happens again it reopens by itself.">Resolve</button>}
                    </td>
                  </tr>
                  {openId === r.id && (
                    <tr><td colSpan={5} style={{ background: 'rgba(0,0,0,.03)' }}>
                      <div style={{ display: 'grid', gap: '.35rem', fontSize: '.88rem' }}>
                        <div><strong>First seen</strong> {new Date(r.firstSeenAt).toLocaleString()} · <strong>last</strong> {new Date(r.lastSeenAt).toLocaleString()} · <strong>{r.count}</strong> time{r.count === 1 ? '' : 's'}</div>
                        {r.userEmail && <div><strong>Signed in as</strong> {r.userEmail} (the last person it happened to)</div>}
                        {r.userAgent && <div className="muted">{r.userAgent}</div>}
                        {r.resolvedAt && <div><strong>Resolved</strong> {new Date(r.resolvedAt).toLocaleString()} by {r.resolvedBy}</div>}
                        {r.stack ? <pre style={{ margin: '.4rem 0 0', padding: '.75rem', background: '#1f1410', color: '#f6ecda', borderRadius: 8, overflowX: 'auto', fontSize: '.78rem', maxHeight: 320 }}>{r.stack}</pre> : <div className="muted">No stack trace was captured.</div>}
                        <div className="row" style={{ gap: '.4rem', marginTop: '.35rem' }}>
                          <button className="btn secondary" onClick={() => { void navigator.clipboard?.writeText(`${r.source} ${r.kind}: ${r.message}\n${r.method ?? ''} ${r.url ?? ''}\nseen ${r.count}x, last ${r.lastSeenAt}\n\n${r.stack ?? ''}`); toast.success('Copied'); }} data-tip="Copies the message, address, count and stack trace to paste into a bug report.">Copy for a developer</button>
                          <button className="btn secondary" onClick={() => void act(() => api.del(`/admin/sentinel/${r.id}`), 'Deleted')} data-tip="Removes this report for good. If the bug happens again it is recorded as new.">Delete</button>
                        </div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
