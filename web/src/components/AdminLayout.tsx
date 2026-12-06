import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type CurrentUser } from '../store/auth';
import { api } from '../api/client';
import { DialogProvider, ToastProvider } from './admin/ui';
import { GENERAL_KEYS, PERMISSIONS, can, canPath, permissionForPath, podOnly } from '../lib/permissions';

/** Counts that mean "someone is waiting on you", shown as badges in the nav. */
interface Waiting { inbox: number; pod: number; bugs: number; manager: boolean; crm: number }

function useWaiting(user: CurrentUser): Waiting {
  const [w, setW] = useState<Waiting>({ inbox: 0, pod: 0, bugs: 0, manager: false, crm: 0 });
  const settings = can(user, 'settings');
  const email = can(user, 'email');
  const pod = can(user, 'pod');
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const [e, p, b, mc, crm] = await Promise.all([
          email ? api.get<{ unread?: number }>('/admin/email/inbox/unread').catch(() => null) : null,
          pod ? api.get<{ counts: { toReview: number; retailersPending: number } }>('/admin/pod/overview').catch(() => null) : null,
          settings ? api.get<{ counts: { open: number } }>('/admin/sentinel?state=open').catch(() => null) : null,
          api.get<{ isManager: boolean }>('/admin/my-commission?from=2999-01-01').catch(() => null),
          pod ? api.get<{ due: number }>('/admin/crm/summary').catch(() => null) : null,
        ]);
        if (alive) setW({ inbox: e?.unread ?? 0, pod: (p?.counts.toReview ?? 0) + (p?.counts.retailersPending ?? 0), bugs: b?.counts.open ?? 0, manager: Boolean(mc?.isManager), crm: crm?.due ?? 0 });
      } catch { /* badges are a convenience; never block the admin on them */ }
    };
    void tick();
    const t = window.setInterval(tick, 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [email, pod, settings, user]);
  return w;
}

function Item({ to, end, badge, children }: { to: string; end?: boolean; badge?: number; children: string }) {
  return (
    <NavLink to={to} end={end}>
      <span>{children}</span>
      {badge ? <span className="nav-badge" title={`${badge} waiting`}>{badge}</span> : null}
    </NavLink>
  );
}

export function AdminLayout() {
  const { user, loaded, load, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  useEffect(() => {
    if (!loaded) return;
    if (!user) {
      navigate('/login?redirect=/admin');
    } else if (user.role !== 'ADMIN' && user.role !== 'STAFF') {
      navigate('/');
    }
  }, [loaded, user, navigate]);

  if (!loaded || !user) {
    return <div style={{ padding: 40 }}>Loading…</div>;
  }

  // A seeded or invited account signs in with a starter password and must
  // choose its own before it sees anything here.
  if (user.hasPassword === false) return <Navigate to={`/account/setup?next=${encodeURIComponent(pathname)}`} replace />;
  // A Distribution admin has no store dashboard: the section is their home.
  if (podOnly(user) && (pathname === '/admin' || pathname === '/admin/')) return <Navigate to={can(user, 'pod') ? '/admin/pod' : '/admin/pod/preflight'} replace />;

  return (
    <ToastProvider>
      <DialogProvider>
        <div className="admin-shell">
          <Sidebar user={user} onLogout={async () => { await logout(); navigate('/login'); }} />
          <main className="admin-main">
            <AreaGuard user={user}><Outlet /></AreaGuard>
          </main>
        </div>
      </DialogProvider>
    </ToastProvider>
  );
}

/** A staff account only sees the areas it was granted; the rest say so instead of erroring. */
function AreaGuard({ user, children }: { user: CurrentUser; children: ReactNode }) {
  const { pathname } = useLocation();
  if (canPath(user, pathname)) return <>{children}</>;
  const needed = permissionForPath(pathname) ?? 'orders';
  const label = PERMISSIONS.find((p) => p.key === needed)?.label ?? needed;
  return (
    <div className="admin-card" style={{ maxWidth: 560 }} data-testid="no-access">
      <h2 style={{ marginTop: 0 }}>No access to {label}</h2>
      <p className="muted">Your account does not have the {label} area. An admin can grant it under Users &amp; access.</p>
    </div>
  );
}

function Sidebar({ user, onLogout }: { user: CurrentUser; onLogout: () => void }) {
  const waiting = useWaiting(user);
  const show = (key: Parameters<typeof can>[1]) => can(user, key);
  const onlyPod = podOnly(user);
  return (
    <aside className="admin-side">
      <div className="brand">Comic Bistro</div>
      <nav>
        {(show('pod') || show('preflight')) && <div className="nav-group">Distribution</div>}
        {show('pod') && <Item to="/admin/pod" end badge={waiting.pod}>Overview</Item>}
        {show('pod') && <Item to="/admin/pod/listings">Listings</Item>}
        {show('pod') && <Item to="/admin/pod/publishers">Publishers</Item>}
        {show('pod') && <Item to="/admin/pod/cycles">Catalog cycles</Item>}
        {show('pod') && <Item to="/admin/pod/retailers">Retailers</Item>}
        {show('pod') && <Item to="/admin/pod/orders">Orders</Item>}
        {show('pod') && <Item to="/admin/pod/fulfillment">Fulfillment</Item>}
        {show('pod') && <Item to="/admin/pod/production">Production</Item>}
        {show('pod') && <Item to="/admin/pod/purchase-orders">Purchase orders</Item>}
        {show('pod') && <Item to="/admin/pod/returns">Returns</Item>}
        {show('pod') && <Item to="/admin/pod/payouts">Payouts</Item>}
        {show('pod') && <Item to="/admin/pod/files">Files</Item>}
        {show('pod') && <Item to="/admin/pod/barcodes">Barcodes</Item>}
        {(show('pod') || show('preflight')) && <Item to="/admin/pod/preflight">Preflight</Item>}
        {show('pod') && <Item to="/admin/pod/analytics">Analytics</Item>}
        {show('pod') && <Item to="/admin/pod/activity">Activity</Item>}
        {show('pod') && <Item to="/admin/pod/settings">Distribution settings</Item>}

        {show('pod') && <div className="nav-group">Sales</div>}
        {show('pod') && <Item to="/admin/crm" badge={waiting.crm}>CRM</Item>}

        {show('shop') && <div className="nav-group">Merch</div>}
        {show('shop') && <Item to="/admin/shop">Shop</Item>}

        {(show('accounting') || waiting.manager) && <div className="nav-group">Money</div>}
        {show('accounting') && <Item to="/admin/accounting">Accounting</Item>}
        {show('accounting') && !(waiting.manager && user?.role !== 'ADMIN') && <Item to="/admin/managers">Managers</Item>}
        {waiting.manager && <Item to="/admin/my-commission">My commission</Item>}

        {(show('email') || show('marketing') || show('products')) && <div className="nav-group">Communication</div>}
        {show('email') && <Item to="/admin/email" badge={waiting.inbox}>Email</Item>}
        {show('marketing') && <Item to="/admin/coupons">Discount codes</Item>}
        {show('products') && <Item to="/admin/media">Media</Item>}

        {(show('users') || show('settings')) && <div className="nav-group">Site</div>}
        {show('users') && <Item to="/admin/users">Users &amp; access</Item>}
        {show('settings') && <Item to="/admin/settings">Settings</Item>}
        {show('settings') && <Item to="/admin/security">Security</Item>}
        {show('settings') && <Item to="/admin/sentinel" badge={waiting.bugs}>Sentinel</Item>}
      </nav>
      <div style={{ padding: '.5rem 1.5rem' }}>
        <a href="/" style={{ color: '#ddd', fontSize: '.85rem' }}>← View the site</a>
      </div>
      <div style={{ marginTop: 'auto', padding: '1rem 1.5rem', borderTop: '1px solid #333' }}>
        <div style={{ fontSize: '.8rem', color: '#aaa', overflowWrap: 'anywhere' }}>{user.email}<div style={{ fontSize: '.7rem', textTransform: 'uppercase', letterSpacing: '.05em' }}>{user.role === 'ADMIN' ? 'Admin' : onlyPod ? 'Distribution admin' : 'Staff'}</div></div>
        <button
          className="btn secondary sm"
          style={{ marginTop: '.5rem', width: '100%', color: '#fff', borderColor: '#fff' }}
          onClick={onLogout}
        >
          Log out
        </button>
      </div>
    </aside>
  );
}
