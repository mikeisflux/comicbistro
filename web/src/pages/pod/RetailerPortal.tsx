/**
 * /retailer — the comic-shop portal: the current catalog at wholesale with a
 * live basket and tier meter, CSV download/upload, and past orders.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { LayoutDashboard, ShoppingCart, Receipt, ArrowLeft, Store, RefreshCw, FolderDown, Building2, Truck, CreditCard, Plug, Download } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { getViewAs, isPodStaff, onViewAsChange, withViewAs } from '../../lib/view-as';
import { ViewAsBanner, ViewAsPicker } from '../../components/pod/view-as';
import { useSeo } from '../../lib/seo';
import { statusWord, money, dateShort, FORMAT_LABELS, type PublicSettings } from '../../lib/pod';
import { priceBasket } from '../../lib/wholesale';
import { Help } from '../../components/Tips';
import { Avatar, Countdown, CoverCard, CycleTimeline, Empty, Kpi, Pill, TierLadder, errText, useFlash, useLoad } from '../../components/pod/ui';

interface Me {
  retailer: { id: string; name: string; contactName: string | null; contactEmail: string; phone: string | null; website: string | null; address: Record<string, string> | null; tierOverride: number | null; resaleCertStatus: string; resaleCertNumber: string | null; resaleCertState: string | null; resaleCertExpires: string | null; taxExempt: boolean; creditCents: number; taxId: string | null; followedPartnerIds: string[] };
  openCycles: { id: string; slug: string; name: string; catalogDate: string; focDate: string; inStoreDate: string }[];
  fromFollowed: { id: string; catalogKey: string; title: string; issueNumber: string | null; msrpCents: number; coverImageUrl: string | null; partner: { name: string } }[];
  recentOrders: { id: string; number: string; status: string; paymentStatus: string; subtotalCents: number; createdAt: string; cycle: { name: string } | null }[];
  viewingAs?: boolean;
  settings: PublicSettings; cycle: { id: string; slug: string; name: string; catalogDate: string; focDate: string; inStoreDate: string; orderingOpen: boolean } | null;
  totals: { orders: number; wholesaleCents: number }; openOrder: { id: string; number: string; subtotalCents: number; wholesale: { tierName: string }; items: { listingId: string; quantity: number }[] } | null;
}
interface Snapshot { listingId: string; catalogKey: string; title: string; seriesName: string | null; issueNumber: string | null; coverDescription: string | null; upc: string | null; format: string; pageCount: number | null; interiorColor: string | null; msrpCents: number; writer: string | null; artist: string | null; synopsis: string | null; description: string | null; incentiveRatio: string | null; partner: { id: string; name: string }; coverImageUrl: string | null; baseWholesaleCents: number }

export function RetailerLayout() {
  const { user, loaded, load } = useAuth();
  const navigate = useNavigate();
  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);
  useEffect(() => { if (loaded && !user) navigate('/login?redirect=/retailer'); }, [loaded, user, navigate]);
  // Staff who are not a shop themselves step in as one (lib/view-as).
  const staff = isPodStaff(user) && !user?.retailer;
  const [viewAs, setViewAsState] = useState(() => getViewAs('retailer'));
  useEffect(() => onViewAsChange(() => setViewAsState(getViewAs('retailer'))), []);
  const needPick = staff && !viewAs;
  const { data, error, reload, errorDetails } = useLoad<Me>(loaded && user && !needPick ? '/pod/retailer/me' : null, [viewAs?.id]);
  useSeo({ title: 'Wholesale ordering', description: 'Order the Comic Bistro catalog at wholesale.' });
  if (!loaded || !user) return <div className="pod container" style={{ padding: '3rem' }}><p className="dim">Loading…</p></div>;
  if (needPick || (error && staff)) return <ViewAsPicker kind="retailer" notice={error} />;
  if (error) {
    const pending = Boolean((errorDetails as { pending?: boolean } | null)?.pending);
    return <div className="pod container" style={{ padding: '3rem 1.25rem' }}><Empty title={pending ? 'Your application is in review' : 'This account is not a retailer account'} body={error} action={<div className="row" style={{ justifyContent: 'center' }}>{!pending && <Link to="/apply?as=retailer" className="pbtn hot">Open a wholesale account</Link>}<Link to="/catalog" className="pbtn ghost">Browse the catalog</Link></div>} /></div>;
  }
  return (
    <div className="pod">
      <div className="portal">
        <aside className="pside">
          <div className="who"><Avatar name={data?.retailer.name ?? '…'} /><div><b>{data?.retailer.name ?? '…'}</b><small data-tip={data?.viewingAs ? 'You are staff looking at this shop\'s portal as the shop sees it.' : undefined}>{data?.viewingAs ? 'Staff view' : 'Wholesale'}</small></div></div>
          <nav>
            <NavLink to="/retailer" end><span className="row" style={{ gap: '.5rem' }}><LayoutDashboard size={16} /> Overview</span></NavLink>
            <NavLink to="/retailer/catalog"><span className="row" style={{ gap: '.5rem' }}><ShoppingCart size={16} /> Order the catalog</span>{data?.cycle?.orderingOpen && <span className="n" style={{ background: 'var(--p-green)' }} data-tip="A catalog is open for ordering right now.">open</span>}</NavLink>
            <NavLink to="/retailer/orders" data-tip="Every order you have placed, with invoices for your point of sale and a pay link once billed."><span className="row" style={{ gap: '.5rem' }}><Receipt size={16} /> My orders</span></NavLink>
            <NavLink to="/retailer/shipments" data-tip="Every box sent to you, with carrier and tracking."><span className="row" style={{ gap: '.5rem' }}><Truck size={16} /> Shipments</span></NavLink>
            <NavLink to="/retailer/returns" data-tip="Claim damaged, misprinted, wrong or missing copies for store credit."><span className="row" style={{ gap: '.5rem' }}><RefreshCw size={16} /> Returns & damages</span></NavLink>
            <NavLink to="/retailer/downloads" data-tip="Catalog PDFs and order sheets you can fill in and upload as your order."><span className="row" style={{ gap: '.5rem' }}><FolderDown size={16} /> Downloads</span></NavLink>
            <NavLink to="/retailer/integrations" data-tip="Import files, an integration key, a webhook and live connections for your point of sale."><span className="row" style={{ gap: '.5rem' }}><Plug size={16} /> POS &amp; integrations</span></NavLink>
            <NavLink to="/retailer/profile" data-tip="Your contact details, ship-to address and resale certificate."><span className="row" style={{ gap: '.5rem' }}><Building2 size={16} /> Store information</span></NavLink>
          </nav>
          <div style={{ marginTop: '1.5rem', padding: '.5rem .85rem', fontSize: '.78rem', color: 'var(--p-text-inv-dim)' }}>
            <Link to="/catalog" style={{ color: 'inherit' }} data-tip="The catalog as the public sees it, at cover price. Order from Order the catalog instead.">Public catalog →</Link><br /><Link to="/account/password" style={{ color: 'inherit' }}>Change password →</Link>
          </div>
        </aside>
        <main className="pmain">{data?.viewingAs && viewAs && <ViewAsBanner kind="retailer" name={data.retailer.name} />}<Outlet key={viewAs?.id ?? 'own'} context={{ me: data, reload }} /></main>
      </div>
    </div>
  );
}
function useMe() { return useOutletContext<{ me: Me | null; reload: () => Promise<void> }>(); }

export function RetailerDashboard() {
  const { me } = useMe();
  if (!me) return <p className="dim">Loading…</p>;
  const c = me.cycle;
  return (
    <>
      <div className="ptop"><div><div className="eyebrow">Overview</div><h1>{me.retailer.name}</h1><div className="sub">{c ? (c.orderingOpen ? <>The <b>{c.name}</b> catalog is open. Final order cutoff {dateShort(c.focDate)}; books land {dateShort(c.inStoreDate)}.</> : <>The <b>{c.name}</b> catalog has passed FOC.</>) : 'No catalog is open for ordering right now.'}</div></div>
        {c?.orderingOpen && <Link to="/retailer/catalog" className="pbtn hot" data-tip="Opens the catalog with your quantities. You can change the order until the final order cutoff."><ShoppingCart size={16} /> {me.openOrder ? 'Edit my order' : 'Start my order'}</Link>}</div>
      <div className="grid cols-4" style={{ marginBottom: '1.25rem' }}>
        <Kpi label={<>This cycle<Help tip="Your order for the open catalog at wholesale, before shipping. Below: order number, tier and copies." /></>} value={me.openOrder ? money(me.openOrder.subtotalCents) : '—'} sub={me.openOrder ? `${me.openOrder.number} · ${me.openOrder.wholesale.tierName} · ${me.openOrder.items.reduce((s, i) => s + i.quantity, 0)} copies` : c?.orderingOpen ? 'No order placed yet' : ''} to="/retailer/catalog" tone="hot" />
        <Kpi label={<>Orders placed<Help tip="Count of your orders and their combined wholesale subtotal, before shipping." /></>} value={me.totals.orders} sub={`${money(me.totals.wholesaleCents)} at wholesale`} to="/retailer/orders" />
        <Kpi label={<>Store credit<Help tip="Credit from approved claims. It comes off your next order automatically." /></>} value={money(me.retailer.creditCents)} sub={me.retailer.resaleCertStatus === 'approved' ? 'Resale certificate on file' : me.retailer.resaleCertStatus === 'submitted' ? 'Certificate in review' : 'No resale certificate yet'} to="/retailer/profile" />
        <Kpi label={<>Your tier<Help tip="Your discount off cover price. It follows each order's total at cover price unless your account has a fixed tier." /></>} value={me.retailer.tierOverride ? me.settings.tiers[me.retailer.tierOverride - 1]?.name ?? 'Set' : 'By order size'} sub={me.retailer.tierOverride ? 'Fixed for your account' : `${me.settings.tiers.map((t) => `${Math.round(t.discountBps / 100)}%`).join(' · ')}`} dark />
      </div>
      {me.fromFollowed.length > 0 && <div className="panel" style={{ marginBottom: '1.25rem' }}><div className="panel-head"><h3>New from publishers you follow<Help tip="Titles in the open catalog from publishers you follow. Follow one from a title's detail panel in the catalog." /></h3><Link to="/retailer/catalog" className="pbtn ghost xs" data-tip="Opens the catalog so you can add these titles to your order.">Order</Link></div><div className="cover-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>{me.fromFollowed.map((l) => <CoverCard key={l.id} to="/retailer/catalog" url={l.coverImageUrl} title={`${l.title}${l.issueNumber ? ` #${l.issueNumber}` : ''}`} sub={l.partner.name} price={money(l.msrpCents)} />)}</div></div>}
      <div className="split">
        <div className="panel">
          {c ? <>
            <div className="between"><h3>{c.name}</h3>{c.orderingOpen ? <Pill tone="green" live title="You can place or change your order until the final order cutoff.">Ordering open</Pill> : <Pill tone="amber" title="The final order cutoff (FOC) has passed. Orders for this catalog are locked.">FOC passed</Pill>}</div>
            <div style={{ margin: '1rem 0 1.25rem' }}><CycleTimeline catalogDate={c.catalogDate} focDate={c.focDate} inStoreDate={c.inStoreDate} /></div>
            {c.orderingOpen && <div className="hero-dark" style={{ borderRadius: 14, padding: '1rem 1.25rem' }}><div className="grain" /><Countdown to={c.focDate} label="Final order cutoff in" /></div>}
          </> : <Empty title="Between catalogs" body="You'll get an email when the next one opens." />}
        </div>
        <div className="stack">
          <div className="panel accent"><h3>Discount tiers<Help tip="When an order reaches a tier's minimum at cover price, every copy on it gets that tier's discount." /></h3><p className="dim tight" style={{ fontSize: '.86rem', margin: '.25rem 0 .75rem' }}>Set by the order's total at cover price.</p><TierLadder tiers={me.settings.tiers} activeIndex={me.retailer.tierOverride ? me.retailer.tierOverride - 1 : undefined} /></div>
          <div className="panel"><div className="panel-head"><h3>Recent orders</h3><Link to="/retailer/orders" className="pbtn ghost xs" data-tip="Opens the full list of your orders.">All</Link></div>{me.recentOrders.length === 0 ? <p className="dim tight" style={{ fontSize: '.88rem' }}>No orders yet.</p> : me.recentOrders.map((o) => <div key={o.id} className="between" style={{ fontSize: '.86rem', padding: '.35rem 0', borderBottom: '1px dashed var(--p-line)' }}><Link to={`/retailer/orders/${o.number}`}><b>{o.number}</b></Link><span className="dim">{o.cycle?.name}</span><b className="mono">{money(o.subtotalCents)}</b></div>)}</div>
          <div className="panel"><h3>Ship to<Help tip="New orders ship here. Orders already placed keep the address they were placed with." /></h3><p className="tight" style={{ fontSize: '.9rem' }}>{me.retailer.address ? [me.retailer.address.line1, me.retailer.address.line2, [me.retailer.address.city, me.retailer.address.region, me.retailer.address.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(' · ') : 'No address on file'}</p><p className="dim" style={{ fontSize: '.82rem', margin: '.5rem 0 0' }}>{me.settings.retailerShipping.mode === 'flat' ? `Shipping: ${money(me.settings.retailerShipping.flatCents)} per order.` : 'Shipping is billed at cost when the order ships.'} Change it under <Link to="/retailer/store">Store info</Link>.</p></div>
        </div>
      </div>
    </>
  );
}

interface OrderRow { id: string; number: string; status: string; paymentStatus: string; subtotalCents: number; shippingCents: number; totalCents: number; createdAt: string; wholesale: { tierName: string; discountBps: number; msrpSubtotalCents: number; poNumber: string | null } | null; cycle: { id: string; name: string; focDate: string; inStoreDate: string; status: string } | null; _count: { items: number }; shipments: { trackingCode: string | null; carrier: string | null }[] }

export function RetailerOrders() {
  const navigate = useNavigate();
  const { number } = useParams();
  const { data } = useLoad<{ orders: OrderRow[] }>('/pod/retailer/orders');
  const { data: one, reload } = useLoad<{ order: OrderRow & { items: { id: string; name: string; quantity: number; unitPriceCents: number; totalCents: number; wholesale: { msrpCents: number } | null; options: { catalogKey?: string; publisher?: string } | null }[]; shippingAddress: Record<string, string>; events: { id: string; kind: string; message: string | null; createdAt: string }[] }; payLink?: string | null; editable: boolean }>(number ? `/pod/retailer/orders/${number}` : null, [number]);
  const { show, node } = useFlash();
  const [, setParams] = useSearchParams();
  void setParams;
  const [posFormat, setPosFormat] = useState('diamond');
  const statusTip = (s: string) => ({ PENDING: 'Placed and not yet paid. It can be changed only until the final order cutoff.', PAID: 'Paid. Waiting to be printed or shipped.', IN_PRODUCTION: 'Your books are being printed.', SHIPPED: 'Every line has shipped. Tracking is on the order and the Shipments page.', DELIVERED: 'The carrier reported the shipment delivered.', CANCELLED: 'This order was canceled and will not ship.', REFUNDED: 'This order was refunded.' } as Record<string, string>)[s];
  const tone = (s: string) => ({ PENDING: 'amber', PAID: 'teal', IN_PRODUCTION: 'violet', SHIPPED: 'green', DELIVERED: 'green', CANCELLED: 'slate', REFUNDED: 'slate' } as Record<string, string>)[s] ?? 'slate';
  if (number) {
    const o = one?.order;
    return (
      <>
        {node}
        <div className="ptop"><div><Link to="/retailer/orders" className="pbtn ghost xs" style={{ marginBottom: '.5rem' }}><ArrowLeft size={14} /> Orders</Link><h1>{o?.number ?? '…'}</h1>{o && <div className="row" style={{ marginTop: '.4rem' }}><Pill tone={tone(o.status)} title={statusTip(o.status)}>{statusWord(o.status)}</Pill>{o.cycle && <span className="dim">{o.cycle.name} · in store {dateShort(o.cycle.inStoreDate)}</span>}{o.wholesale && <Pill tone="violet" title="The discount tier this order is priced at.">{o.wholesale.tierName}</Pill>}</div>}</div>
          {one?.payLink && <a href={one.payLink} className="pbtn hot" data-testid="retailer-pay-now" data-tip="Opens the secure card checkout for this order's current total."><CreditCard size={16} /> Pay now · {money(o!.totalCents)}</a>}
          {o && <span className="row" title="The invoice in the layout your point of sale imports; pick your system under POS & integrations"><select className="inp" style={{ width: 'auto' }} value={posFormat} onChange={(e) => setPosFormat(e.target.value)}><option value="diamond">Diamond layout (Manage Comics, ComicHub, CSA)</option><option value="generic">All columns</option><option value="shopify">Shopify import</option><option value="lightspeed">Lightspeed import</option><option value="rmh">RMH item import</option><option value="rmh_receive">RMH PO receive</option></select><a className="pbtn soft" href={withViewAs(`/api/pod/retailer/orders/${encodeURIComponent(o.number)}/invoice.csv?format=${posFormat}`, 'retailer')}><Download size={16} /> Invoice for POS</a><button className="pbtn ghost" title="Push this order into your connected point of sale again" onClick={async () => { try { const r = await api.post<{ results: { ok: boolean; summary: string }[] }>(`/pod/retailer/integration/pos/sync/${encodeURIComponent(o.number)}`); show(r.results.map((x) => x.summary).join(' · ') || 'Nothing to push'); } catch (e) { show(errText(e), true); } }}>Push to POS</button></span>}
          {one?.editable && <div className="row"><Link to={`/retailer/catalog${o?.cycle ? `?cycle=${o.cycle.id}` : ''}`} className="pbtn soft" data-tip="Opens the catalog with this order loaded. Saving there replaces this order.">Edit the order</Link><button className="pbtn danger" data-tip="Cancels the whole order. Possible only while it is unpaid and before the final order cutoff." onClick={async () => { if (!confirm('Cancel this order?')) return; try { await api.post(`/pod/retailer/orders/${number}/cancel`); show('Order canceled'); await reload(); } catch (x) { show(errText(x), true); } }}>Cancel</button></div>}</div>
        {o && (
          <div className="split">
            <div className="panel flush"><table className="ptable"><thead><tr><th>Title</th><th className="num" data-tip="Cover price per copy.">Cover</th><th className="num" data-tip="Your price per copy after the order's tier discount.">Wholesale</th><th className="num">Qty</th><th className="num">Total</th></tr></thead><tbody>
              {o.items.map((it) => <tr key={it.id}><td><b>{it.name}</b><div className="dim" style={{ fontSize: '.78rem' }}>{it.options?.publisher} · <span className="key">{it.options?.catalogKey}</span></div></td><td className="num mono dim">{it.wholesale ? money(it.wholesale.msrpCents) : ''}</td><td className="num mono">{money(it.unitPriceCents)}</td><td className="num mono">{it.quantity}</td><td className="num mono"><b>{money(it.totalCents)}</b></td></tr>)}
            </tbody></table></div>
            <aside className="stack sticky">
              <div className="panel"><h3>Totals</h3><div className="money-row"><span>Wholesale subtotal</span><b className="mono">{money(o.subtotalCents)}</b></div><div className="money-row"><span data-tip="Shipping is added when the order is packed, so it may not show yet.">Shipping</span><b className="mono">{o.shippingCents ? money(o.shippingCents) : 'billed at cost'}</b></div><div className="money-row total"><span>Total</span><b className="mono">{money(o.totalCents)}</b></div>{o.wholesale?.poNumber && <p className="dim" style={{ fontSize: '.84rem' }} data-tip="The purchase order number you entered when placing the order.">Your PO: {o.wholesale.poNumber}</p>}</div>
              <div className="panel"><h3>Ship to</h3><p className="tight" style={{ fontSize: '.9rem' }}>{[o.shippingAddress.company, o.shippingAddress.line1, o.shippingAddress.line2, [o.shippingAddress.city, o.shippingAddress.region, o.shippingAddress.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</p>{o.shipments.length > 0 && <div style={{ marginTop: '.5rem' }}>{o.shipments.map((s, i) => <div key={i} className="row" style={{ fontSize: '.86rem' }}><Store size={14} /> {s.carrier} {s.trackingCode}</div>)}</div>}</div>
              <div className="panel"><h3>History<Help tip="A dated log of what has happened to this order." /></h3><ul className="events" style={{ marginTop: '.5rem' }}>{o.events.map((e) => <li key={e.id}>{e.message ?? e.kind}<span className="when">{new Date(e.createdAt).toLocaleString()}</span></li>)}</ul></div>
            </aside>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <div className="ptop"><div><div className="eyebrow">Orders</div><h1>My orders</h1><div className="sub">One order per catalog. Editable until FOC, then invoiced, printed and shipped for the in-store date.</div></div><Link to="/retailer/catalog" className="pbtn hot"><ShoppingCart size={16} /> Order the catalog</Link></div>
      <div className="panel flush">
        {!data ? <p className="dim" style={{ padding: '1.5rem' }}>Loading…</p> : data.orders.length === 0 ? <div style={{ padding: '1.5rem' }}><Empty title="No orders yet" body="Open the catalog and rack some indie books." action={<Link to="/retailer/catalog" className="pbtn primary sm">Order the catalog</Link>} /></div> : (
          <table className="ptable"><thead><tr><th>Order</th><th>Catalog</th><th data-tip="The discount tier the order is priced at.">Tier</th><th className="num" data-tip="How many different titles are on the order, not copies.">Titles</th><th className="num" data-tip="Order subtotal at your wholesale price, before shipping.">Wholesale</th><th>Status</th><th>Placed</th></tr></thead><tbody>
            {data.orders.map((o) => <tr key={o.id} className="click" onClick={() => navigate(`/retailer/orders/${o.number}`)}><td><b>{o.number}</b></td><td>{o.cycle?.name ?? '—'}</td><td>{o.wholesale?.tierName ?? '—'}</td><td className="num mono">{o._count.items}</td><td className="num mono">{money(o.subtotalCents)}</td><td><Pill tone={tone(o.status)} title={statusTip(o.status)}>{statusWord(o.status)}</Pill></td><td className="dim">{dateShort(o.createdAt)}</td></tr>)}
          </tbody></table>
        )}
      </div>
    </>
  );
}
