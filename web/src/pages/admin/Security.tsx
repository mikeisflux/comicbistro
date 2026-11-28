import { useEffect, useState } from 'react';
import { api } from '../../api/client';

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
          <div className="stat"><div className="label">Active accounts</div><div className="value">{stats.activeUsers}</div></div>
          <div className="stat"><div className="label">Staff &amp; admins</div><div className="value">{stats.staff}</div></div>
          <div className="stat"><div className="label">Sign-ins (24h)</div><div className="value">{stats.logins24h}</div></div>
          <div className="stat"><div className="label">Failed sign-ins (24h)</div><div className="value" style={{ color: stats.failedLogins24h > 0 ? '#b91c1c' : 'inherit' }}>{stats.failedLogins24h}</div></div>
        </div>
      )}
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
