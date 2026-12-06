/**
 * /admin/shop: every control for the merch shop on one page.
 *   Products  what is for sale: name, price, pictures, options, stock, on/off
 *   Orders    what has been bought: ship it, cancel it, record a refund
 *   Settings  open or closed, shipping, sales tax, the shop's intro line
 */
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, formatMoney } from '../../api/client';
import { MediaPicker } from '../../components/MediaPicker';
import { LabelMaker } from '../../components/admin/LabelMaker';
import { Help } from '../../components/Tips';
import { PageHeader, errorMessage, useConfirm, usePrompt, useToast } from '../../components/admin/ui';

interface Variant { id?: string; name: string; sku: string | null; priceCents: number | null; stock: number | null; active: boolean }
interface Product { id: string; slug: string; name: string; description: string | null; priceCents: number; images: string[]; category: string | null; weightOz: number | null; active: boolean; sortOrder: number; variants: Variant[] }
interface Settings { enabled: boolean; intro: string; shippingFlatCents: number; freeShippingOverCents: number; taxRateBps: number; taxState: string }
interface Overview { products: number; live: number; toShip: number; unpaid: number; lowStock: number; paidOrders: number; salesCents: number; settings: Settings }
interface Order {
  id: string; number: string; email: string; status: string; paymentStatus: string; totalCents: number; subtotalCents: number; shippingCents: number; taxCents: number; createdAt: string; trackingNumber: string | null; shippingMethod: string | null;
  shippingAddress: { firstName?: string; lastName?: string; line1?: string; line2?: string; city?: string; region?: string; postalCode?: string; phone?: string };
  items: { id: string; name: string; quantity: number; totalCents: number }[];
  payments: { provider: string; providerRef: string | null; status: string }[];
}

type Tab = 'products' | 'orders' | 'settings';
const dollars = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2));
const cents = (s: string) => (s.trim() === '' ? null : Math.round((parseFloat(s) || 0) * 100));

export function AdminShop() {
  const [tab, setTab] = useState<Tab>('products');
  const [overview, setOverview] = useState<Overview | null>(null);
  const refresh = useCallback(() => { void api.get<Overview>('/admin/shop/overview').then(setOverview).catch(() => undefined); }, []);
  useEffect(refresh, [refresh]);
  const open = overview?.settings.enabled;
  return (
    <div data-testid="admin-shop">
      <PageHeader
        title="Shop"
        subtitle={overview ? (open ? <>The shop is <strong>open</strong> at <a href="/shop" target="_blank" rel="noreferrer">/shop</a>.</> : <>The shop is <strong>closed</strong>. Open it under Settings when your products are ready.</>) : 'Merch sold on the site.'}
      />
      <div className="stat-grid">
        <div className="stat" data-tip="Paid shop orders that have not been marked shipped yet."><div className="label">To ship</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{overview?.toShip ?? '—'}</div></div>
        <div className="stat" data-tip="Orders placed but not paid. Nothing ships until the card payment goes through."><div className="label">Awaiting payment</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{overview?.unpaid ?? '—'}</div></div>
        <div className="stat" data-tip="Products shown in the shop, out of all products."><div className="label">Products live</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{overview ? `${overview.live} of ${overview.products}` : '—'}</div></div>
        <div className="stat" data-tip="Options on live products with a counted stock of 3 or fewer. Options whose stock is not counted are left out."><div className="label">Low stock (3 or fewer)</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{overview?.lowStock ?? '—'}</div></div>
        <div className="stat" data-tip="The totals of every paid shop order added up, shipping and tax included."><div className="label">Sales, all time</div><div style={{ fontSize: '1.6rem', fontWeight: 700 }}>{overview ? formatMoney(overview.salesCents) : '—'}</div><div className="muted" style={{ fontSize: '.8rem' }}>{overview?.paidOrders ?? 0} paid orders</div></div>
      </div>
      <div className="row" style={{ gap: '.5rem', marginBottom: '1rem' }} role="tablist">
        {(['products', 'orders', 'settings'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`btn sm${tab === t ? '' : ' secondary'}`} onClick={() => setTab(t)} data-tip={t === 'products' ? 'What is for sale: prices, pictures, options and stock.' : t === 'orders' ? 'What has been bought: ship, cancel or record a refund.' : 'Open or close the shop, and set shipping and sales tax.'}>{t === 'products' ? 'Products' : t === 'orders' ? 'Orders' : 'Settings'}</button>
        ))}
      </div>
      {tab === 'products' && <Products onChange={refresh} />}
      {tab === 'orders' && <Orders onChange={refresh} />}
      {tab === 'settings' && <ShopSettings onChange={refresh} />}
    </div>
  );
}

/* ---------------------------------------------------------------- Products */

interface Draft { id: string | null; name: string; slug: string; description: string; price: string; images: string[]; category: string; weight: string; active: boolean; sortOrder: string; variants: { id?: string; name: string; sku: string; price: string; stock: string; active: boolean }[] }
const blank: Draft = { id: null, name: '', slug: '', description: '', price: '', images: [], category: '', weight: '', active: false, sortOrder: '0', variants: [{ name: 'One size', sku: '', price: '', stock: '', active: true }] };
const toDraft = (p: Product): Draft => ({
  id: p.id, name: p.name, slug: p.slug, description: p.description ?? '', price: dollars(p.priceCents), images: p.images, category: p.category ?? '', weight: p.weightOz ? String(p.weightOz) : '', active: p.active, sortOrder: String(p.sortOrder),
  variants: p.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku ?? '', price: dollars(v.priceCents), stock: v.stock == null ? '' : String(v.stock), active: v.active })),
});

function Products({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => api.get<{ products: Product[] }>('/admin/shop/products').then((r) => setProducts(r.products)).catch((e) => toast.error(errorMessage(e))), [toast]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const body = {
        name: draft.name, slug: draft.slug || undefined, description: draft.description || null, priceCents: cents(draft.price) ?? 0, images: draft.images, category: draft.category || null, weightOz: draft.weight.trim() ? Math.max(0, Number(draft.weight) || 0) : null, active: draft.active, sortOrder: Math.max(0, Math.floor(Number(draft.sortOrder) || 0)),
        variants: draft.variants.map((v) => ({ id: v.id, name: v.name.trim() || 'One size', sku: v.sku || null, priceCents: cents(v.price), stock: v.stock.trim() === '' ? null : Math.max(0, Math.floor(Number(v.stock) || 0)), active: v.active })),
      };
      if (draft.id) await api.put(`/admin/shop/products/${draft.id}`, body); else await api.post('/admin/shop/products', body);
      toast.success('Saved'); setDraft(null); await load(); onChange();
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  const toggle = async (p: Product) => { try { await api.patch(`/admin/shop/products/${p.id}`, { active: !p.active }); await load(); onChange(); } catch (e) { toast.error(errorMessage(e)); } };
  const remove = async (p: Product) => {
    if (!(await confirm({ title: `Delete ${p.name}?`, body: 'If it has been sold it is taken off the shelf and kept for order history; otherwise it is removed.', confirmLabel: 'Delete', danger: true }))) return;
    try { const r = await api.del<{ archived: boolean }>(`/admin/shop/products/${p.id}`); toast.success(r.archived ? 'Taken off the shelf (it has orders)' : 'Deleted'); await load(); onChange(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const setStock = async (v: Variant, value: string) => {
    if (!v.id) return;
    try { await api.patch(`/admin/shop/variants/${v.id}`, { stock: value.trim() === '' ? null : Math.max(0, Math.floor(Number(value) || 0)) }); await load(); onChange(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setVariant = (i: number, patch: Partial<Draft['variants'][number]>) => setDraft((d) => (d ? { ...d, variants: d.variants.map((v, k) => (k === i ? { ...v, ...patch } : v)) } : d));

  if (draft) {
    return (
      <div className="admin-card" data-testid="product-form">
        <div className="spread"><h3 style={{ margin: 0 }}>{draft.id ? 'Edit product' : 'New product'}</h3><button className="btn secondary sm" onClick={() => setDraft(null)}>Cancel</button></div>
        <div className="grid-2">
          <div className="field"><label>Name</label><input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Comic Bistro mug" /></div>
          <div className="field"><label>Price ($)</label><input type="number" min="0" step="0.01" value={draft.price} onChange={(e) => set({ price: e.target.value })} placeholder="18.00" /></div>
          <div className="field"><label>Category <span className="muted">optional</span> <Help tip="A grouping shown with the product, for example Apparel." /></label><input value={draft.category} onChange={(e) => set({ category: e.target.value })} placeholder="Apparel, Drinkware…" /></div>
          <div className="field"><label>Position <span className="muted">lower shows first</span></label><input type="number" min="0" value={draft.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} /></div>
          <div className="field"><label>Shipping weight of one (oz)</label><input type="number" min="0" step="0.1" value={draft.weight} placeholder="8" onChange={(e) => set({ weight: e.target.value })} aria-label="Shipping weight" /><div className="field-hint">Used to quote live carrier rates at checkout. 16 oz = 1 lb.</div></div>
        </div>
        <div className="field"><label>Description</label><textarea rows={4} value={draft.description} onChange={(e) => set({ description: e.target.value })} /></div>

        <div className="field"><label>Pictures <span className="muted">the first is the main one</span></label>
          <div className="row" style={{ flexWrap: 'wrap', gap: '.5rem' }}>
            {draft.images.map((src, i) => (
              <div key={src} style={{ position: 'relative' }}>
                <img src={src} alt="" style={{ width: 84, height: 84, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }} />
                <div className="row" style={{ gap: 2, justifyContent: 'center' }}>
                  {i > 0 && <button type="button" className="btn secondary sm" style={{ padding: '0 .4rem' }} title="Make main picture" onClick={() => set({ images: [src, ...draft.images.filter((x) => x !== src)] })}>★</button>}
                  <button type="button" className="btn secondary sm" style={{ padding: '0 .4rem' }} title="Remove" onClick={() => set({ images: draft.images.filter((x) => x !== src) })}>✕</button>
                </div>
              </div>
            ))}
            <button type="button" className="btn secondary sm" onClick={() => setPicking(true)} data-tip="Choose pictures from the media library or upload new ones. Up to 12 per product.">Add pictures</button>
          </div>
        </div>

        <h4 style={{ marginBottom: '.25rem' }}>Options and stock</h4>
        <p className="muted" style={{ marginTop: 0, fontSize: '.85rem' }}>One row per thing a shopper can pick (S, M, L…). Leave a single "One size" row for a product with no options. Leave Price blank to use the product price, and Stock blank if you do not want it counted.</p>
        <table className="admin-table">
          <thead><tr><th>Option</th><th data-tip="Your own stock code for this option. Optional.">SKU</th><th data-tip="Leave blank to use the product price.">Price ($)</th><th data-tip="How many are on hand. It goes down when an order is paid. Leave blank if you do not count it.">Stock</th><th data-tip="Untick to stop selling this option without removing it.">On sale</th><th /></tr></thead>
          <tbody>
            {draft.variants.map((v, i) => (
              <tr key={v.id ?? `new-${i}`}>
                <td><input value={v.name} onChange={(e) => setVariant(i, { name: e.target.value })} aria-label="Option name" /></td>
                <td><input value={v.sku} onChange={(e) => setVariant(i, { sku: e.target.value })} aria-label="SKU" /></td>
                <td><input type="number" min="0" step="0.01" value={v.price} placeholder={draft.price} onChange={(e) => setVariant(i, { price: e.target.value })} aria-label="Option price" style={{ width: 100 }} /></td>
                <td><input type="number" min="0" value={v.stock} placeholder="not counted" onChange={(e) => setVariant(i, { stock: e.target.value })} aria-label="Stock" style={{ width: 110 }} /></td>
                <td><input type="checkbox" style={{ width: 'auto' }} checked={v.active} onChange={(e) => setVariant(i, { active: e.target.checked })} aria-label="On sale" /></td>
                <td>{draft.variants.length > 1 && <button type="button" className="btn secondary sm" onClick={() => set({ variants: draft.variants.filter((_, k) => k !== i) })} data-tip="Takes this option off the product when you save.">Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn secondary sm" style={{ marginTop: '.5rem' }} onClick={() => set({ variants: [...draft.variants, { name: '', sku: '', price: '', stock: '', active: true }] })} data-tip="Adds a row for another size, color or version.">Add an option</button>

        <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', margin: '1rem 0' }}><input type="checkbox" style={{ width: 'auto' }} checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> Show this product in the shop</label>
        <button className="btn" disabled={saving} onClick={() => void save()} data-testid="save-product">{saving ? 'Saving…' : 'Save product'}</button>
        <MediaPicker open={picking} multiple onClose={() => setPicking(false)} onPick={(files) => { set({ images: [...draft.images, ...files.map((f) => f.url).filter((u) => !draft.images.includes(u))].slice(0, 12) }); setPicking(false); }} />
      </div>
    );
  }

  return (
    <div className="admin-card">
      <div className="spread"><h3 style={{ margin: 0 }}>Products</h3><button className="btn sm" onClick={() => setDraft(blank)} data-testid="new-product">New product</button></div>
      {!products ? <p className="muted">Loading…</p> : products.length === 0 ? <p className="muted">No products yet. Add your first one.</p> : (
        <table className="admin-table" style={{ marginTop: '.75rem' }}>
          <thead><tr><th /><th>Product</th><th>Price</th><th data-tip="Type a new count and click away to save it. Blank means the stock is not counted.">Options and stock</th><th data-tip="Ticked products are shown to shoppers. Untick to hide one without deleting it.">In shop</th><th /></tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td style={{ width: 60 }}>{p.images[0] ? <img src={p.images[0]} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }} /> : null}</td>
                <td><strong>{p.name}</strong><div className="muted" style={{ fontSize: '.8rem' }}>{p.category ? `${p.category} · ` : ''}/shop/{p.slug}</div></td>
                <td>{formatMoney(p.priceCents)}</td>
                <td>
                  {p.variants.map((v) => (
                    <div key={v.id} className="row" style={{ gap: '.4rem', alignItems: 'center', marginBottom: 2, opacity: v.active ? 1 : .5 }}>
                      <span style={{ minWidth: 90 }}>{v.name}{v.priceCents != null ? ` · ${formatMoney(v.priceCents)}` : ''}</span>
                      <input type="number" min="0" defaultValue={v.stock ?? ''} placeholder="not counted" aria-label={`Stock for ${p.name} ${v.name}`} style={{ width: 110, padding: '.2rem .4rem' }} onBlur={(e) => { if (e.target.value !== (v.stock == null ? '' : String(v.stock))) void setStock(v, e.target.value); }} />
                      {v.stock != null && v.stock <= 3 && <span className="badge cancelled" data-tip={v.stock === 0 ? 'None left. Shoppers cannot buy this option until stock is added.' : 'Three or fewer left.'}>{v.stock === 0 ? 'sold out' : 'low'}</span>}
                    </div>
                  ))}
                </td>
                <td><label style={{ display: 'flex', alignItems: 'center', gap: '.4rem', margin: 0 }}><input type="checkbox" style={{ width: 'auto' }} checked={p.active} onChange={() => void toggle(p)} aria-label={`Show ${p.name} in the shop`} />{p.active ? 'Live' : 'Hidden'}</label></td>
                <td style={{ whiteSpace: 'nowrap' }}><button className="btn secondary sm" onClick={() => setDraft(toDraft(p))}>Edit</button> <button className="btn secondary sm" onClick={() => void remove(p)} data-tip="Removes the product. If it has ever been sold it is hidden instead and kept for order history.">Delete</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Orders */

const FILTERS: { key: string; label: string }[] = [{ key: 'open', label: 'Open' }, { key: 'to-ship', label: 'To ship' }, { key: 'unpaid', label: 'Awaiting payment' }, { key: 'shipped', label: 'Shipped' }, { key: 'closed', label: 'Canceled & refunded' }, { key: 'all', label: 'All' }];
const badge = (s: string) => (s === 'PAID' || s === 'CAPTURED' || s === 'DELIVERED' ? 'paid' : s === 'SHIPPED' ? 'shipped' : s === 'CANCELLED' || s === 'REFUNDED' || s === 'FAILED' ? 'cancelled' : 'pending');

function Orders({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [filter, setFilter] = useState('open');
  const [orders, setOrders] = useState<Order[] | null>(null);
  const load = useCallback(() => api.get<{ orders: Order[] }>(`/admin/shop/orders?filter=${filter}`).then((r) => setOrders(r.orders)).catch((e) => toast.error(errorMessage(e))), [filter, toast]);
  useEffect(() => { setOrders(null); void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); onChange(); } catch (e) { toast.error(errorMessage(e)); } };

  // Buying a label opens under the row; typing a tracking number by hand is still there for labels bought elsewhere.
  const [labelFor, setLabelFor] = useState<string | null>(null);
  // Shipping is filled in on the row itself: carrier, tracking, then save.
  const [shipping, setShipping] = useState<{ id: string; carrier: string; tracking: string } | null>(null);
  const ship = async () => {
    if (!shipping) return;
    const { id, carrier, tracking } = shipping;
    await act(() => api.post(`/admin/shop/orders/${id}/ship`, { trackingNumber: tracking.trim() || null, carrier: tracking.trim() ? carrier : null }), tracking.trim() ? 'Marked shipped; the customer was emailed' : 'Marked shipped');
    setShipping(null);
  };
  const cancel = async (o: Order) => { if (await confirm({ title: `Cancel order ${o.number}?`, body: 'It was never paid. Nothing was charged.', confirmLabel: 'Cancel order', danger: true })) await act(() => api.post(`/admin/shop/orders/${o.id}/cancel`), 'Order canceled'); };
  const refund = async (o: Order) => {
    const ref = await prompt({ title: `Record a refund for ${o.number}`, body: 'Refund the card in your payment processor first. This records it here and closes the order.', label: 'Refund reference (optional)', confirmLabel: 'Next' });
    if (ref === null) return;
    const restock = await confirm({ title: 'Put the items back in stock?', body: 'Choose Restock if the items are coming back or never left.', confirmLabel: 'Restock', cancelLabel: 'Do not restock' } as Parameters<typeof confirm>[0]);
    await act(() => api.post(`/admin/shop/orders/${o.id}/refund`, { reference: ref.trim() || null, restock }), 'Refund recorded');
  };

  return (
    <div className="admin-card">
      <div className="row" style={{ gap: '.4rem', flexWrap: 'wrap', marginBottom: '.75rem' }}>
        {FILTERS.map((f) => <button key={f.key} className={`btn sm${filter === f.key ? '' : ' secondary'}`} onClick={() => setFilter(f.key)} data-tip={f.key === 'open' ? 'Orders still in progress: awaiting payment, paid or shipped.' : f.key === 'to-ship' ? 'Paid orders waiting to be shipped.' : f.key === 'unpaid' ? 'Orders placed but not paid yet.' : f.key === 'shipped' ? 'Orders shipped or delivered.' : f.key === 'closed' ? 'Orders that were canceled or refunded.' : 'Every shop order.'}>{f.label}</button>)}
      </div>
      {!orders ? <p className="muted">Loading…</p> : orders.length === 0 ? <p className="muted">No orders here.</p> : (
        <table className="admin-table">
          <thead><tr><th>Order</th><th>Customer and address</th><th>Items</th><th>Total</th><th>Status</th><th /></tr></thead>
          <tbody>
            {orders.map((o) => {
              const a = o.shippingAddress ?? {};
              return (
                <Fragment key={o.id}>
                <tr data-testid="shop-order-row">
                  <td><strong>{o.number}</strong><div className="muted" style={{ fontSize: '.8rem' }}>{new Date(o.createdAt).toLocaleString()}</div></td>
                  <td>{a.firstName} {a.lastName}<div className="muted" style={{ fontSize: '.8rem' }}>{o.email}{a.phone ? ` · ${a.phone}` : ''}</div><div className="muted" style={{ fontSize: '.8rem' }}>{a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}, {a.region} {a.postalCode}</div></td>
                  <td>{o.items.map((i) => <div key={i.id}>{i.quantity} × {i.name}</div>)}</td>
                  <td>{formatMoney(o.totalCents)}<div className="muted" style={{ fontSize: '.8rem' }}>ship {formatMoney(o.shippingCents)}{o.taxCents ? ` · tax ${formatMoney(o.taxCents)}` : ''}</div></td>
                  <td><span className={`badge ${badge(o.status)}`} data-tip={o.status === 'PENDING' ? 'Placed but not paid. It can still be canceled.' : o.status === 'PAID' ? 'Paid and waiting to be shipped.' : o.status === 'SHIPPED' ? 'On its way. Mark it delivered when it arrives.' : o.status === 'DELIVERED' ? 'Arrived with the customer.' : o.status === 'REFUNDED' ? 'A refund was recorded and the order is closed.' : o.status === 'CANCELLED' ? 'Canceled before it was paid.' : undefined}>{o.status === 'PENDING' ? 'awaiting payment' : o.status.toLowerCase()}</span>{o.trackingNumber && <div className="muted" style={{ fontSize: '.8rem' }}>{o.shippingMethod} {o.trackingNumber}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {o.paymentStatus === 'CAPTURED' && ['PAID', 'SHIPPED'].includes(o.status) && <button className="btn sm" onClick={() => setLabelFor(labelFor === o.id ? null : o.id)} data-testid="open-label" data-tip={o.status === 'PAID' ? 'Open the label maker to pick a box, compare carrier rates and buy postage.' : 'See, print or void the labels bought for this order, or buy another.'}>{labelFor === o.id ? 'Close' : o.status === 'PAID' ? 'Buy label' : 'Labels'}</button>}{' '}
                    {o.status === 'PAID' && shipping?.id !== o.id && <button className="btn secondary sm" onClick={() => setShipping({ id: o.id, carrier: 'USPS', tracking: '' })} data-tip="For a label bought elsewhere: type the carrier and tracking number yourself.">Enter tracking</button>}{' '}
                    {shipping?.id === o.id && (
                      <div className="row" style={{ gap: '.35rem', flexWrap: 'wrap', justifyContent: 'flex-end', marginBottom: '.35rem' }} data-testid="ship-form">
                        <select value={shipping.carrier} onChange={(e) => setShipping({ ...shipping, carrier: e.target.value })} aria-label="Carrier" style={{ width: 'auto', padding: '.3rem' }}>{['USPS', 'UPS', 'FedEx', 'DHL', 'Other'].map((c) => <option key={c}>{c}</option>)}</select>
                        <input value={shipping.tracking} onChange={(e) => setShipping({ ...shipping, tracking: e.target.value })} placeholder="Tracking number" aria-label="Tracking number" style={{ width: 190, padding: '.3rem .5rem' }} />
                        <button className="btn sm" onClick={() => void ship()} data-tip="Marks the order shipped. With a tracking number, the customer is emailed.">Mark shipped</button>
                        <button className="btn secondary sm" onClick={() => setShipping(null)}>Close</button>
                      </div>
                    )}
                    {o.status === 'SHIPPED' && <button className="btn secondary sm" onClick={() => void act(() => api.post(`/admin/shop/orders/${o.id}/delivered`), 'Marked delivered')} data-tip="Mark the order as arrived.">Delivered</button>}{' '}
                    {o.paymentStatus === 'PENDING' && o.status === 'PENDING' && <button className="btn secondary sm" onClick={() => void cancel(o)} data-tip="Cancels this unpaid order after you confirm. Nothing was charged.">Cancel</button>}{' '}
                    {o.paymentStatus === 'CAPTURED' && <button className="btn secondary sm" onClick={() => void refund(o)} data-tip="Records a refund and closes the order. It does not move money: refund the card at the card processor first.">Refund</button>}
                  </td>
                </tr>
                {labelFor === o.id && <tr><td colSpan={6} style={{ background: 'var(--bg-alt)' }}><LabelMaker orderId={o.id} onShipped={() => { void load(); onChange(); }} /></td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Settings */

function ShopSettings({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [f, setF] = useState({ shipping: '', freeOver: '', taxRate: '' });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void api.get<{ settings: Settings }>('/admin/shop/settings').then((r) => { setS(r.settings); setF({ shipping: dollars(r.settings.shippingFlatCents), freeOver: r.settings.freeShippingOverCents ? dollars(r.settings.freeShippingOverCents) : '', taxRate: r.settings.taxRateBps ? String(r.settings.taxRateBps / 100) : '' }); });
  }, []);
  if (!s) return <div className="admin-card"><p className="muted">Loading…</p></div>;
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ settings: Settings }>('/admin/shop/settings', { ...s, shippingFlatCents: cents(f.shipping) ?? 0, freeShippingOverCents: cents(f.freeOver) ?? 0, taxRateBps: Math.round((parseFloat(f.taxRate) || 0) * 100) });
      setS(r.settings); toast.success('Shop settings saved'); onChange();
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  return (
    <div className="admin-card" style={{ maxWidth: 720 }} data-testid="shop-settings">
      <h3 style={{ marginTop: 0 }}>Shop settings</h3>
      <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', margin: '.5rem 0 1rem' }}><input type="checkbox" style={{ width: 'auto' }} checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} data-testid="shop-enabled" /> <strong>The shop is open</strong> <span className="muted">(shows Shop in the site menu and takes orders)</span></label>
      <div className="field"><label>Line under the shop title <Help tip="A short introduction shown at the top of the shop page." /></label><input value={s.intro} onChange={(e) => setS({ ...s, intro: e.target.value })} /></div>
      <div className="grid-2">
        <div className="field"><label>Shipping per order ($) <Help tip="Charged when live carrier rates are not set up or cannot be quoted." /></label><input type="number" min="0" step="0.01" value={f.shipping} onChange={(e) => setF({ ...f, shipping: e.target.value })} /><div className="field-hint">One flat rate, United States only.</div></div>
        <div className="field"><label>Free shipping over ($)</label><input type="number" min="0" step="0.01" value={f.freeOver} placeholder="off" onChange={(e) => setF({ ...f, freeOver: e.target.value })} /><div className="field-hint">Leave blank for no free shipping.</div></div>
        <div className="field"><label>Sales tax rate (%)</label><input type="number" min="0" max="20" step="0.01" value={f.taxRate} placeholder="0" onChange={(e) => setF({ ...f, taxRate: e.target.value })} /><div className="field-hint">Charged only on orders shipping to the state on the right. Ask your accountant what you must collect.</div></div>
        <div className="field"><label>Tax applies to orders shipping to</label><input value={s.taxState} maxLength={2} onChange={(e) => setS({ ...s, taxState: e.target.value.toUpperCase() })} style={{ width: 90 }} /><div className="field-hint">Two-letter state, for example IN.</div></div>
      </div>
      <button className="btn" style={{ marginTop: '1rem' }} disabled={saving} onClick={() => void save()} data-testid="save-shop-settings" data-tip="Opening or closing the shop takes effect as soon as you save.">{saving ? 'Saving…' : 'Save settings'}</button>
      <p className="muted" style={{ fontSize: '.85rem' }}>Card payments use the processor set up under Settings → Payments. Shoppers pay on the order page right after checkout.</p>
    </div>
  );
}
