import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { useSeo } from '../lib/seo';

const STATUS_COLORS: Record<string, string> = {
  PENDING: '#a16207',
  PAID: '#1e74fc',
  IN_PRODUCTION: '#7b2cbf',
  SHIPPED: '#059669',
  DELIVERED: '#166534',
  CANCELLED: '#6b7280',
  REFUNDED: '#6b7280',
  AUTHORIZED: '#a16207',
  CAPTURED: '#166534',
  FAILED: '#b91c1c',
};

export function StatusBadge({ status }: { status: string }) {
  const color = STATUS_COLORS[status] ?? '#6b7280';
  return (
    <span
      style={{
        display: 'inline-block',
        background: `${color}15`,
        color,
        border: `1px solid ${color}40`,
        padding: '.15rem .5rem',
        fontSize: '.75rem',
        fontWeight: 600,
        borderRadius: 999,
      }}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}


/** Shown until the account's address is confirmed, with a way to send the link again. */
function ConfirmEmailNote({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [err, setErr] = useState('');
  const resend = async () => {
    setState('sending');
    try { await api.post('/auth/resend-verification'); setState('sent'); } catch (e: any) { setErr(e?.message ?? 'Could not send'); setState('error'); }
  };
  return (
    <div className="admin-card" style={{ background: '#fff3cd', border: '1px solid #f0d58c', marginTop: 0 }} data-testid="confirm-email-note">
      <strong>Confirm your email address.</strong> We sent a link to <strong>{email}</strong>. Open it to confirm the address is yours (check spam too).
      <div style={{ marginTop: '.5rem' }}>
        {state === 'sent' ? <span>Sent. It can take a minute to arrive.</span> : <button className="btn secondary" disabled={state === 'sending'} onClick={() => void resend()}>{state === 'sending' ? 'Sending…' : 'Send the link again'}</button>}
        {state === 'error' && <span className="error" style={{ marginLeft: '.5rem' }}>{err}</span>}
      </div>
    </div>
  );
}

function VerifiedNote() {
  const [params] = useSearchParams();
  if (!params.get('verified')) return null;
  return <div className="admin-card" style={{ background: '#d4f5dc', border: '1px solid #166534', marginTop: 0 }} data-testid="verified-note">Your email address is confirmed. Thank you.</div>;
}

export function AccountLayout() {
  useSeo({ title: 'Your account', noindex: true });
  const { user, loaded, load } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);
  useEffect(() => { if (loaded && !user) navigate('/login?redirect=/account'); }, [loaded, user, navigate]);
  useEffect(() => {
    if (user?.hasPassword === false) navigate(`/account/setup?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
  }, [user, navigate, location.pathname, location.search]);
  if (!user || user.hasPassword === false) return null;
  const tabStyle = ({ isActive }: { isActive: boolean }) => ({ display: 'block', padding: '.6rem 1rem', borderRadius: 6, textDecoration: 'none', color: isActive ? '#fff' : 'var(--ink)', background: isActive ? 'var(--brand)' : 'transparent', fontWeight: isActive ? 600 : 500 });
  return (
    <div className="container account-layout">
      <aside>
        <div style={{ marginBottom: '1rem' }}>
          <div style={{ fontSize: '.75rem', color: 'var(--ink-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Signed in as</div>
          <div style={{ fontWeight: 600 }}>{[user.firstName, user.lastName].filter(Boolean).join(' ') || 'Your account'}</div>
          <div className="muted" style={{ fontSize: '.85rem' }}>{user.email}</div>
        </div>
        <nav style={{ display: 'flex', flexDirection: 'column', gap: '.25rem' }}>
          <NavLink to="/account" end style={tabStyle}>Profile</NavLink>
          <NavLink to="/account/password" style={tabStyle}>Password</NavLink>
          {user.partner && <Link to="/publisher" style={{ display: 'block', padding: '.6rem 1rem' }}>Publisher portal →</Link>}
          {user.retailer && <Link to="/retailer" style={{ display: 'block', padding: '.6rem 1rem' }}>Wholesale portal →</Link>}
          {(user.role === 'ADMIN' || user.role === 'STAFF') && <Link to="/admin" style={{ display: 'block', padding: '.6rem 1rem' }}>Admin →</Link>}
        </nav>
      </aside>
      <div><VerifiedNote />{user.emailVerified === false && <ConfirmEmailNote email={user.email} />}<Outlet /></div>
    </div>
  );
}

export function AccountProfile() {
  const { user, load } = useAuth();
  const [firstName, setFirstName] = useState(user?.firstName ?? '');
  const [lastName, setLastName] = useState(user?.lastName ?? '');
  const [phone, setPhone] = useState((user as any)?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setFirstName(user?.firstName ?? '');
    setLastName(user?.lastName ?? '');
    setPhone((user as any)?.phone ?? '');
  }, [user]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await api.put('/account/profile', {
        firstName: firstName || undefined,
        lastName: lastName || undefined,
        phone: phone || undefined,
      });
      await load();
      setMessage('Saved.');
    } catch (e: any) {
      setMessage(e.message ?? 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 style={{ marginTop: 0 }}>Profile</h1>
      <div className="admin-card">
        <label htmlFor="acct-1">Email</label>
        <input id="acct-1" value={user?.email ?? ''} disabled />
        <div className="grid-2">
          <div>
            <label htmlFor="acct-2">First name</label>
            <input id="acct-2" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="acct-3">Last name</label>
            <input id="acct-3" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </div>
        </div>
        <label htmlFor="acct-4">Phone</label>
        <input id="acct-4" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <div className="row" style={{ marginTop: '1rem', alignItems: 'center' }}>
          <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          {message && <span className="muted">{message}</span>}
        </div>
      </div>
    </form>
  );
}

export function AccountPassword() {
  const { user, load } = useAuth();
  const firstPassword = user?.hasPassword === false;
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword !== confirm) { setError('New passwords do not match'); return; }
    setSaving(true);
    try {
      await api.post('/account/password', { currentPassword: firstPassword ? undefined : currentPassword, newPassword });
      setCurrent(''); setNew(''); setConfirm('');
      setMessage(firstPassword ? 'Password set. You can now sign in with your email and this password.' : 'Password updated.');
      if (firstPassword) void load();
    } catch (e: any) {
      setError(e.message ?? 'Update failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 style={{ marginTop: 0 }}>{firstPassword ? 'Set a password' : 'Change password'}</h1>
      {firstPassword && (
        <p className="muted">Your account was created from an invitation, so it has no password yet. Choose one to sign in any time without an email link.</p>
      )}
      <div className="admin-card">
        {!firstPassword && (
          <>
            <label htmlFor="acct-5">Current password</label>
            <input id="acct-5" type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required />
          </>
        )}
        <label htmlFor="acct-6">New password</label>
        <input id="acct-6" type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} required minLength={8} />
        <label htmlFor="acct-7">Confirm new password</label>
        <input id="acct-7" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
        {error && <div className="error">{error}</div>}
        <div className="row" style={{ marginTop: '1rem', alignItems: 'center' }}>
          <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Update password'}</button>
          {message && <span className="muted">{message}</span>}
        </div>
      </div>
    </form>
  );
}

