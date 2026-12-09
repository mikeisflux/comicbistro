import { MailboxGate } from './admin/MailboxGate';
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

function Item({ to, end, badge, tip, badgeTip, children }: { to: string; end?: boolean; badge?: number; tip?: string; badgeTip?: string; children: string }) {
  return (
    <NavLink to={to} end={end} data-tip={tip}>
      <span>{children}</span>
      {badge ? <span className="nav-badge" title={badgeTip ?? `${badge} waiting`}>{badge}</span> : null}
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
            <MailboxGate />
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
        {show('pod') && <Item to="/admin/pod" tip="The Distribution home page: what needs attention today and the key counts." badgeTip="Listings waiting for review plus shop applications waiting for approval." end badge={waiting.pod}>Overview</Item>}
        {show('pod') && <Item to="/admin/pod/listings" tip="Every book publishers have submitted. Review, approve and schedule them here.">Listings</Item>}
        {show('pod') && <Item to="/admin/pod/publishers" tip="Publisher accounts and publisher applications.">Publishers</Item>}
        {show('pod') && <Item to="/admin/pod/cycles" tip="The quarterly catalogs: build one, publish it, and lock it at the final order cutoff.">Catalog cycles</Item>}
        {show('pod') && <Item to="/admin/pod/catalog-export" tip="Turns a catalog into a print-ready order catalog PDF, with your own cover art.">Catalog export</Item>}
        {show('pod') && <Item to="/admin/pod/retailers" tip="Comic shop accounts and shop applications.">Retailers</Item>}
        {show('pod') && <Item to="/admin/pod/orders" tip="Wholesale orders from shops: view, record payment, cancel or void.">Orders</Item>}
        {show('pod') && <Item to="/admin/pod/fulfillment" tip="Pack and ship the lines we send ourselves, and buy shipping labels.">Fulfillment</Item>}
        {show('pod') && <Item to="/admin/pod/production" tip="Print runs raised when a catalog locks, for the books we print.">Production</Item>}
        {show('pod') && <Item to="/admin/pod/purchase-orders" tip="Orders sent to publishers who ship their own books.">Purchase orders</Item>}
        {show('pod') && <Item to="/admin/pod/returns" tip="Claims from shops for damaged, misprinted, wrong or short copies.">Returns</Item>}
        {show('pod') && <Item to="/admin/pod/payouts" tip="Statements of what each publisher is owed, and marking them paid.">Payouts</Item>}
        {show('pod') && <Item to="/admin/pod/files" tip="Files publishers have uploaded for their listings.">Files</Item>}
        {show('pod') && <Item to="/admin/pod/barcodes" tip="The barcode pool: load codes, reserve them for a publisher, and see which are on titles.">Barcodes</Item>}
        {(show('pod') || show('preflight')) && <Item to="/admin/pod/preflight" tip="The file desk: check print PDFs against the press specs. No prices are shown here.">Preflight</Item>}
        {show('pod') && <Item to="/admin/pod/analytics" tip="Sales and order figures for Distribution.">Analytics</Item>}
        {show('pod') && <Item to="/admin/pod/activity" tip="A running log of what has happened in Distribution.">Activity</Item>}
        {show('pod') && <Item to="/admin/pod/settings" tip="Program rules for Distribution: rates, fees, print costs and notices.">Distribution settings</Item>}

        {show('pod') && <div className="nav-group">Sales</div>}
        {show('pod') && <Item to="/admin/crm" tip="Track the shops and publishers being courted, from first lead to confirmed account." badgeTip="Your follow-ups and tasks that are due today or overdue." badge={waiting.crm}>CRM</Item>}

        {show('shop') && <div className="nav-group">Merch</div>}
        {show('shop') && <Item to="/admin/shop" tip="The merch shop: products, stock, orders and shop settings.">Shop</Item>}

        {(show('accounting') || waiting.manager) && <div className="nav-group">Money</div>}
        {show('accounting') && <Item to="/admin/accounting" tip="Payments received, unpaid invoices, publisher balances and commission.">Accounting</Item>}
        {show('accounting') && !(waiting.manager && user?.role !== 'ADMIN') && <Item to="/admin/managers" tip="Sales managers: the directory, monthly statements, and which shops each one holds.">Managers</Item>}
        {waiting.manager && <Item to="/admin/my-commission" tip="Your own commission, monthly statements and payout details.">My commission</Item>}

        {(show('email') || show('marketing') || show('products') || show('pod')) && <div className="nav-group">Communication</div>}
        {show('email') && <Item to="/admin/email" tip="The shared inbox, email campaigns, templates and subscribers." badgeTip="Open conversations with unread mail." badge={waiting.inbox}>Email</Item>}
        {show('marketing') && <Item to="/admin/coupons" tip="Create and manage discount codes.">Discount codes</Item>}
        {(show('marketing') || show('pod')) && <Item to="/admin/marketing-graphics" tip="The graphics kit: logos, the bee, badges, banners and backgrounds to download for flyers, emails and posters.">Marketing graphics</Item>}
        {show('products') && <Item to="/admin/media" tip="The library of uploaded images and files used around the site.">Media</Item>}

        {(show('users') || show('settings')) && <div className="nav-group">Site</div>}
        {show('users') && <Item to="/admin/users" tip="Every account on the site, staff roles, and what each staff member may open.">Users &amp; access</Item>}
        {show('settings') && <Item to="/admin/settings" tip="Site-wide settings: brand, email, payments, shipping and spam protection.">Settings</Item>}
        {show('settings') && <Item to="/admin/security" tip="Addresses blocked by the bot blocker, and recent suspicious activity.">Security</Item>}
        {show('settings') && <Item to="/admin/sentinel" tip="The built-in bug catcher: errors recorded on the server and in browsers." badgeTip="Bugs that are still open." badge={waiting.bugs}>Sentinel</Item>}
      </nav>
      <div style={{ padding: '.5rem 1.5rem' }}>
        <a href="/" style={{ color: '#ddd', fontSize: '.85rem' }} data-tip="Opens the public site. You stay signed in.">← View the site</a>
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
