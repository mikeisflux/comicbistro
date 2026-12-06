import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorMessage, useToast } from '../../components/admin/ui';

interface Blocked { id: string; ipAddress: string; reason: string; violationCount: number; blockedAt: string; expiresAt: string; lastPath: string | null; lastUserAgent: string | null }
interface Flag { id: string; ipAddress: string; reason: string; path: string | null; userAgent: string | null; createdAt: string }

/** The bot blocker: who is blocked right now, what it flagged lately, and unblock / block by hand. */
function BotBlocker() {
  const [data, setData] = useState<{ blocked: Blocked[]; activity: Flag[]; flagged24h: number } | null>(null);
  const [ip, setIp] = useState('');
  const [days, setDays] = useState('7');
  const toast = useToast();
  const load = useCallback(() => api.get<{ blocked: Blocked[]; activity: Flag[]; flagged24h: number }>('/admin/security/bots').then(setData).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  const unblock = async (addr: string) => { try { await api.post('/admin/security/bots/unblock', { ip: addr }); toast.success(`${addr} unblocked`); await load(); } catch (e) { toast.error(errorMessage(e)); } };
  const block = async () => { try { await api.post('/admin/security/bots/block', { ip: ip.trim(), days: Number(days) || 7 }); toast.success(`${ip.trim()} blocked`); setIp(''); await load(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div className="admin-card" style={{ marginTop: '1rem' }} data-testid="bot-blocker">
      <h3>Bot blocker</h3>
      <p className="muted" style={{ fontSize: '.85rem', maxWidth: 780 }}>Addresses that probe for things only an attacker asks for (<code>/.env</code>, <code>/wp-login.php</code>), announce an attack tool, or flood the site are blocked automatically: a week for scanners, an hour for flooding. Search engines, link-preview crawlers and signed-in staff are never blocked.</p>
      <div className="stat-grid" style={{ marginBottom: '.75rem' }}>
        <div className="stat" data-tip="Addresses currently refused by the site. Each block lifts by itself at its Until time."><div className="label">Blocked right now</div><div className="value" data-testid="blocked-count">{data?.blocked.length ?? '…'}</div></div>
        <div className="stat" data-tip="Suspicious requests the bot blocker noted in the last day. Not every flag leads to a block."><div className="label">Flagged in the last 24 hours</div><div className="value">{data?.flagged24h ?? '…'}</div></div>
      </div>
      <div className="row" style={{ gap: '.5rem', marginBottom: '.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="inp" style={{ maxWidth: 220 }} placeholder="IP address" value={ip} onChange={(e) => setIp(e.target.value)} aria-label="IP address to block" />
        <span className="muted">for</span><input className="inp" type="number" min={1} max={365} style={{ width: 80 }} value={days} onChange={(e) => setDays(e.target.value)} aria-label="Days" /><span className="muted">days</span>
        <button className="btn secondary" disabled={!ip.trim()} onClick={() => void block()} data-tip={ip.trim() ? 'Refuses every request from this address for the number of days given.' : 'Disabled: type an IP address first.'}>Block this address</button>
      </div>
      {!data ? <p className="muted">Loading…</p> : data.blocked.length === 0 ? <p className="muted">Nobody is blocked right now.</p> : (
        <table className="admin-table"><thead><tr><th>Address</th><th data-tip="What triggered the block, with the browser or tool the address announced.">Why</th><th data-tip="How many times this address has been blocked.">Times</th><th>Blocked</th><th data-tip="When the block lifts by itself.">Until</th><th></th></tr></thead><tbody>
          {data.blocked.map((b) => <tr key={b.id} data-testid="blocked-row"><td><code>{b.ipAddress}</code></td><td style={{ maxWidth: 380, wordBreak: 'break-word' }}>{b.reason}{b.lastUserAgent && <div className="muted" style={{ fontSize: '.76rem' }}>{b.lastUserAgent.slice(0, 90)}</div>}</td><td>{b.violationCount}</td><td>{new Date(b.blockedAt).toLocaleString()}</td><td>{new Date(b.expiresAt).toLocaleString()}</td><td><button className="btn secondary" onClick={() => void unblock(b.ipAddress)} data-tip="Lift the block now, for example when a real customer was caught by mistake.">Unblock</button></td></tr>)}
        </tbody></table>
      )}
      {data && data.activity.length > 0 && (
        <details style={{ marginTop: '.75rem' }}><summary>What it flagged recently ({data.activity.length})</summary>
          <table className="admin-table" style={{ marginTop: '.5rem' }}><thead><tr><th>When</th><th>Address</th><th>What</th><th>Path</th></tr></thead><tbody>
            {data.activity.map((a) => <tr key={a.id}><td>{new Date(a.createdAt).toLocaleString()}</td><td><code>{a.ipAddress}</code></td><td>{a.reason}</td><td className="muted" style={{ wordBreak: 'break-all' }}>{a.path}</td></tr>)}
          </tbody></table>
        </details>
      )}
    </div>
  );
}

interface Stats { activeUsers: number; staff: number; logins24h: number; failedLogins24h: number }
interface Event { id: string; action: string; ip?: string | null; details?: Record<string, unknown> | null; createdAt: string; user: { email: string; role: string } }

export function AdminSecurity() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  useEffect(() => {
    void api.get<Stats>('/admin/security/stats').then(setStats);
    void api.get<{ events: Event[] }>('/admin/security/recent').then((r) => setEvents(r.events));
  }, []);
  return (
    <div>
      <h1>Security</h1>
      {stats && (
        <div className="stat-grid">
          <div className="stat" data-tip="Accounts of every kind that are not disabled."><div className="label">Active accounts</div><div className="value">{stats.activeUsers}</div></div>
          <div className="stat" data-tip="Active accounts that can open the admin."><div className="label">Staff &amp; admins</div><div className="value">{stats.staff}</div></div>
          <div className="stat"><div className="label">Sign-ins (24h)</div><div className="value">{stats.logins24h}</div></div>
          <div className="stat" data-tip="Wrong-password attempts in the last 24 hours. A sudden jump can mean someone is guessing passwords."><div className="label">Failed sign-ins (24h)</div><div className="value" style={{ color: stats.failedLogins24h > 0 ? '#b91c1c' : 'inherit' }}>{stats.failedLogins24h}</div></div>
        </div>
      )}
      <BotBlocker />
      <div className="admin-card" style={{ marginTop: '1rem' }}>
        <h3>Recent account activity</h3>
        <p className="muted" style={{ fontSize: '.85rem' }}>Sign-ins, failed attempts, password changes and permission changes, newest first. Disable an account or sign it out everywhere from Users &amp; access.</p>
        {events.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <table className="admin-table"><thead><tr><th>When</th><th>Account</th><th>What</th><th>IP</th></tr></thead><tbody>
            {events.map((e) => <tr key={e.id}><td>{new Date(e.createdAt).toLocaleString()}</td><td>{e.user.email} <span className="muted">({e.user.role.toLowerCase()})</span></td><td>{e.action.replace(/_/g, ' ')}</td><td className="muted">{e.ip ?? ''}</td></tr>)}
          </tbody></table>
        )}
      </div>
    </div>
  );
}
