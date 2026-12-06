/**
 * /admin/pod — the Distribution section shell: a dark "deck" with the
 * section tabs and live counts, then the page. Styled by styles/pod.css
 * (.pod.pod-admin) so it reads as its own product inside the admin.
 */
import { NavLink, Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { Printer, BookOpen, Calendar, Store, Factory, FileText, HandCoins, ScanLine, Settings, Users, Receipt, Truck, Boxes, RefreshCw, FolderOpen, Barcode, BarChart3, History } from 'lucide-react';
import { useAuth } from '../../../store/auth';
import { can } from '../../../lib/permissions';
import { useLoad } from '../../../components/pod/ui';
import type { Cycle, PodEvent } from '../../../lib/pod';

export interface Overview {
  counts: { toReview: number; changes: number; live: number; retailersPending: number; retailersActive: number; productionOpen: number; purchaseOrdersOpen: number; statementsDraft: number; publishers: number; owedCents: number; retailerOrders30: number; retailerSales30Cents: number; publisherApplications: number; unpaidOrders: number; toShip: number; returnsOpen: number; filesToReview: number };
  cycles: (Cycle & { listingCount: number; orderCount: number })[];
  recentEvents: PodEvent[];
}

export function PodLayout() {
  const { user } = useAuth();
  const full = can(user, 'pod');
  const { data, reload } = useLoad<Overview>(full ? '/admin/pod/overview' : null);
  const c = data?.counts;
  return (
    <div className="pod pod-admin">
      <header className="deck">
        <div className="deck-top">
          <div>
            <h1><Printer size={22} style={{ color: 'var(--p-cyan)' }} /> Distribution</h1>
            <div className="deck-sub">Publisher listings · quarterly catalogs · wholesale to comic shops · production and payouts</div>
          </div>
          <a data-tip="Opens the public site in a new tab." href="/" target="_blank" rel="noreferrer" className="pbtn ghost sm" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.3)' }}>Public page ↗</a>
        </div>
        <GroupedNav full={full} c={c} />
      </header>
      <div className="body"><Outlet context={{ overview: data, reloadOverview: reload }} /></div>
    </div>
  );
}

export function useOverview() { return useOutletContext<{ overview: Overview | null; reloadOverview: () => Promise<void> }>(); }

/**
 * The section has eighteen pages; one row of tabs does not fit. Pages are
 * grouped: the first row picks a group (its badge is the sum of its pages'
 * badges), the second row lists that group's pages.
 */
type Counts = Overview['counts'] | undefined;
interface Page { to: string; icon: React.ReactNode; label: string; n?: number; end?: boolean; preflightOnly?: boolean; tip?: string }
interface Group { key: string; label: string; icon: React.ReactNode; pages: Page[]; tip?: string }

function groupsFor(c: Counts): Group[] {
  return [
    { key: 'overview', label: 'Overview', icon: <Printer size={15} />, tip: 'What needs attention now, the catalog cycles and the latest activity.', pages: [{ to: '/admin/pod', icon: <Printer size={15} />, label: 'Overview', end: true }] },
    { key: 'catalog', label: 'Catalog', icon: <BookOpen size={15} />, tip: 'Listings, publishers, catalog cycles, files and barcodes. The number is what is waiting for review.', pages: [
      { to: '/admin/pod/listings', icon: <BookOpen size={15} />, label: 'Listings', n: c?.toReview, tip: 'Every title a publisher has listed. The number is listings waiting for review.' },
      { to: '/admin/pod/publishers', icon: <Users size={15} />, label: 'Publishers', n: c?.publisherApplications, tip: 'The publisher directory and applications. The number is applications waiting for a decision.' },
      { to: '/admin/pod/cycles', icon: <Calendar size={15} />, label: 'Catalog cycles', tip: 'Each catalog: its dates, publishing it to shops and locking it at the final order cutoff.' },
      { to: '/admin/pod/files', icon: <FolderOpen size={15} />, label: 'Files', n: c?.filesToReview, tip: 'Every file uploaded to a listing. The number is print PDFs not yet approved or rejected.' },
      { to: '/admin/pod/barcodes', icon: <Barcode size={15} />, label: 'Barcodes', tip: 'The barcode numbers we own: load blocks, hold some for a publisher, put one on a title.' },
    ] },
    { key: 'sales', label: 'Sales', icon: <Store size={15} />, tip: 'Comic shops, their orders, shipping and claims. The number adds up what is waiting on each page.', pages: [
      { to: '/admin/pod/retailers', icon: <Store size={15} />, label: 'Retailers', n: c?.retailersPending, tip: 'Comic shop accounts. The number is shop applications waiting for approval.' },
      { to: '/admin/pod/orders', icon: <Receipt size={15} />, label: 'Orders', n: c?.unpaidOrders, tip: 'Wholesale orders from shops. The number is orders not yet paid.' },
      { to: '/admin/pod/fulfillment', icon: <Truck size={15} />, label: 'Fulfillment', n: c?.toShip, tip: 'Orders ready to pack and ship. The number is paid orders not yet shipped.' },
      { to: '/admin/pod/returns', icon: <RefreshCw size={15} />, label: 'Returns', n: c?.returnsOpen, tip: 'Damage and return claims from shops. The number is claims still open.' },
    ] },
    { key: 'production', label: 'Production', icon: <Factory size={15} />, tip: 'Print runs, the file desk and purchase orders. The number adds up what is still open.', pages: [
      { to: '/admin/pod/production', icon: <Factory size={15} />, label: 'Production runs', n: c?.productionOpen, tip: 'Print runs for titles we print. The number is runs not yet done.' },
      { to: '/admin/pod/preflight', icon: <ScanLine size={15} />, label: 'Preflight', preflightOnly: true, tip: 'The file desk: check and approve the print PDFs for each run. Shows no prices.' },
      { to: '/admin/pod/purchase-orders', icon: <FileText size={15} />, label: 'Purchase orders', n: c?.purchaseOrdersOpen, tip: 'What publishers ship themselves after a catalog locks. The number is draft or sent orders.' },
      { to: '/admin/pod/inventory', icon: <Boxes size={15} />, label: 'Inventory', tip: 'Copies publishers have consigned to us and we hold in stock.' },
    ] },
    { key: 'money', label: 'Money', icon: <HandCoins size={15} />, tip: 'Publisher payouts and sales analytics. The number is draft statements.', pages: [
      { to: '/admin/pod/payouts', icon: <HandCoins size={15} />, label: 'Payouts', n: c?.statementsDraft, tip: 'What each publisher is owed, their ledger and statements. The number is draft statements.' },
      { to: '/admin/pod/analytics', icon: <BarChart3 size={15} />, label: 'Analytics', tip: 'Wholesale sales by day, catalog, title, publisher and shop.' },
    ] },
    { key: 'system', label: 'System', icon: <Settings size={15} />, tip: 'The activity log and the program settings.', pages: [
      { to: '/admin/pod/activity', icon: <History size={15} />, label: 'Activity log', tip: 'Every action taken in Distribution, who did it and when.' },
      { to: '/admin/pod/settings', icon: <Settings size={15} />, label: 'Settings', tip: 'Program rules: shop discount tiers, commission, shipping, fees and public wording.' },
    ] },
  ];
}

function GroupedNav({ full, c }: { full: boolean; c: Counts }) {
  const { pathname } = useLocation();
  const groups = groupsFor(c).map((g) => ({ ...g, pages: g.pages.filter((p) => full || p.preflightOnly) })).filter((g) => g.pages.length);
  const active = groups.find((g) => g.pages.some((p) => (p.end ? pathname === p.to || pathname === `${p.to}/` : pathname.startsWith(p.to)))) ?? groups[0]!;
  const sum = (g: Group) => g.pages.reduce((s, p) => s + (p.n ?? 0), 0);
  return (
    <>
      <nav className="tabs groups" aria-label="Distribution areas">
        {groups.map((g) => <NavLink key={g.key} to={g.pages[0]!.to} end={g.pages[0]!.end} className={active.key === g.key ? 'active' : ''} data-tip={g.tip}>{g.icon}{g.label}{sum(g) ? <span className="n">{sum(g)}</span> : null}</NavLink>)}
      </nav>
      {active.pages.length > 1 && (
        <nav className="subtabs" aria-label={`${active.label} pages`}>
          {active.pages.map((p) => <NavLink key={p.to} to={p.to} end={p.end} data-tip={p.tip}>{p.icon}{p.label}{p.n ? <span className="n">{p.n}</span> : null}</NavLink>)}
        </nav>
      )}
    </>
  );
}
