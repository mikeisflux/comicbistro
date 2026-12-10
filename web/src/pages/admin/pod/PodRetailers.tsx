/**
 * /admin/pod/retailers — comic-shop accounts: applications to approve,
 * active shops, tiers, resale certificates, people; /:id for one shop.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search, Plus, ArrowLeft, Check, Ban, Undo2, Archive, UserPlus, Trash2, Eye, Mail } from 'lucide-react';
import { setViewAs } from '../../../lib/view-as';
import { api } from '../../../api/client';
import { statusWord, money, dateShort, RETAILER_STATUS, type PodEvent, type PublicSettings } from '../../../lib/pod';
import { Avatar, Drawer, Empty, Events, Kpi, Pill, TonePill, errText, useFlash, useLoad } from '../../../components/pod/ui';
import { useOverview } from './PodLayout';
import { useConfirm } from '../../../components/admin/ui';
import { Help } from '../../../components/Tips';

const SHOP_TIP: Record<string, string> = {
  PENDING: 'Applied and waiting for staff to approve or decline.',
  ACTIVE: 'Approved. The shop can sign in and order.',
  SUSPENDED: 'Ordering is paused by staff. Restore to lift it.',
  ARCHIVED: 'Declined or closed. History is kept.',
};
const CERT_TIP: Record<string, string> = {
  not_submitted: 'The shop has not given a resale certificate.',
  submitted: 'A certificate is on file and waiting for staff to check it.',
  approved: 'Staff checked the certificate and accepted it.',
  rejected: 'Staff did not accept the certificate.',
};

interface Retailer {
  manager?: { id: string; firstName: string | null; lastName: string | null; email: string } | null; managerSource?: string | null;
  id: string; slug: string; name: string; contactName: string | null; contactEmail: string; phone: string | null; website: string | null; address: Record<string, string> | null; status: string; tierOverride: number | null;
  resaleCertNumber: string | null; resaleCertState: string | null; resaleCertExpires: string | null; resaleCertStatus: string; taxExempt: boolean; applicationMessage: string | null; storefront: boolean; storeHours: string | null; storefrontUrl: string | null; notes: string | null; createdAt: string;
  members: { id: string; email: string; firstName: string | null; lastName: string | null; lastLoginAt: string | null; passwordSetAt: string | null }[]; orderCount: number; wholesaleCents?: number; creditCents?: number; posSystem?: string | null; posSystemOther?: string | null; integrationKeyPrefix?: string | null; integrationKeyCreatedAt?: string | null; webhookUrl?: string | null; hasIntegrationKey?: boolean; lastDelivery?: { event: string; succeeded: boolean; createdAt: string; error: string | null } | null;
}
const US = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'];

type RForm = { name: string; contactName: string; contactEmail: string; phone: string; website: string; line1: string; line2: string; city: string; region: string; postalCode: string; tierOverride: string; resaleCertNumber: string; resaleCertState: string; resaleCertExpires: string; resaleCertStatus: string; taxExempt: boolean; notes: string };
const blankR: RForm = { name: '', contactName: '', contactEmail: '', phone: '', website: '', line1: '', line2: '', city: '', region: '', postalCode: '', tierOverride: '', resaleCertNumber: '', resaleCertState: '', resaleCertExpires: '', resaleCertStatus: 'not_submitted', taxExempt: false, notes: '' };
const toForm = (r: Retailer): RForm => ({ name: r.name, contactName: r.contactName ?? '', contactEmail: r.contactEmail, phone: r.phone ?? '', website: r.website ?? '', line1: r.address?.line1 ?? '', line2: r.address?.line2 ?? '', city: r.address?.city ?? '', region: r.address?.region ?? '', postalCode: r.address?.postalCode ?? '', tierOverride: r.tierOverride ? String(r.tierOverride) : '', resaleCertNumber: r.resaleCertNumber ?? '', resaleCertState: r.resaleCertState ?? '', resaleCertExpires: r.resaleCertExpires ? r.resaleCertExpires.slice(0, 10) : '', resaleCertStatus: r.resaleCertStatus, taxExempt: r.taxExempt, notes: r.notes ?? '' });
const toBody = (f: RForm) => ({ name: f.name, contactName: f.contactName || null, contactEmail: f.contactEmail, phone: f.phone || null, website: f.website || null, address: { line1: f.line1 || null, line2: f.line2 || null, city: f.city || null, region: f.region || null, postalCode: f.postalCode || null, country: 'US' }, tierOverride: f.tierOverride ? Number(f.tierOverride) : null, resaleCertNumber: f.resaleCertNumber || null, resaleCertState: f.resaleCertState || null, resaleCertExpires: f.resaleCertExpires || null, resaleCertStatus: f.resaleCertStatus, taxExempt: f.taxExempt, notes: f.notes || null });

function RetailerEditor({ open, onClose, initial, id, tiers, onSaved }: { open: boolean; onClose: () => void; initial: RForm; id?: string; tiers: PublicSettings['tiers']; onSaved: () => void }) {
  const [f, setF] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(initial); }, [initial, open]);
  const set = (k: keyof RForm) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { setBusy(true); setErr(null); try { if (id) await api.patch(`/admin/pod/retailers/${id}`, toBody(f)); else await api.post('/admin/pod/retailers', toBody(f)); onSaved(); onClose(); } catch (x) { setErr(errText(x)); } finally { setBusy(false); } };
  return (
    <Drawer open={open} onClose={onClose} title={id ? 'Edit retailer' : 'New retailer'} width={680}>
      <div className="form-grid">
        <div className="field span-2"><label>Shop name</label><input value={f.name} onChange={set('name')} /></div>
        <div className="field"><label>Contact</label><input value={f.contactName} onChange={set('contactName')} /></div>
        <div className="field"><label>Email</label><input type="email" value={f.contactEmail} onChange={set('contactEmail')} /></div>
        <div className="field"><label>Phone</label><input value={f.phone} onChange={set('phone')} /></div>
        <div className="field"><label>Website</label><input value={f.website} onChange={set('website')} /></div>
        <div className="field span-2"><label>Ship-to <Help tip="The store address. New orders ship here and labels are made from it." /></label><input value={f.line1} onChange={set('line1')} placeholder="Street" /></div>
        <div className="field span-2"><input value={f.line2} onChange={set('line2')} placeholder="Suite (optional)" aria-label="Line 2" /></div>
        <div className="field"><label>City</label><input value={f.city} onChange={set('city')} /></div>
        <div className="field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.6rem' }}><div className="field"><label>State</label><select value={f.region} onChange={set('region')}><option value="">—</option>{US.map((s) => <option key={s}>{s}</option>)}</select></div><div className="field"><label>ZIP</label><input value={f.postalCode} onChange={set('postalCode')} /></div></div>
        <div className="field"><label>Fixed tier <Help tip="Normally each order's size picks its discount. Fix a tier to give this shop one discount on every order." /></label><select value={f.tierOverride} onChange={set('tierOverride')}><option value="">By order size (default)</option>{tiers.map((t, i) => <option key={t.name} value={i + 1}>{t.name} · {Math.round(t.discountBps / 100)}% always</option>)}</select></div>
        <label data-tip="Marks the shop as exempt from sales tax, normally once its resale certificate is approved." className="switch" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.taxExempt} onChange={(e) => setF((x) => ({ ...x, taxExempt: e.target.checked }))} /> Tax exempt</label>
        <div className="field"><label>Resale certificate # <Help tip="The shop's state resale or seller's permit number, which shows it buys for resale." /></label><input value={f.resaleCertNumber} onChange={set('resaleCertNumber')} /></div>
        <div className="field"><label>Cert state / expires</label><div className="row"><select className="inp" style={{ width: 90 }} value={f.resaleCertState} onChange={set('resaleCertState')}><option value="">—</option>{US.map((s) => <option key={s}>{s}</option>)}</select><input type="date" value={f.resaleCertExpires} onChange={set('resaleCertExpires')} /></div></div>
        <div className="field"><label>Certificate status <Help tip="Set Approved once you have checked the certificate. This does not turn on Tax exempt by itself." /></label><select value={f.resaleCertStatus} onChange={set('resaleCertStatus')}><option value="not_submitted">Not submitted</option><option value="submitted">Submitted</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
        <div className="field span-2"><label>Internal notes <Help tip="Staff only. The shop never sees these." /></label><textarea rows={3} value={f.notes} onChange={set('notes')} /></div>
      </div>
      {err && <div className="notice bad" style={{ marginTop: '1rem' }}>{err}</div>}
      <div className="row" style={{ marginTop: '1rem' }}><button className="pbtn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : id ? 'Save' : 'Create retailer'}</button><button className="pbtn ghost" onClick={onClose}>Cancel</button></div>
    </Drawer>
  );
}

export function PodRetailers() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<{ retailers: Retailer[]; counts: Record<string, number> }>(`/admin/pod/retailers?status=${status}&q=${encodeURIComponent(q)}`, [status, q]);
  const { data: st } = useLoad<{ settings: PublicSettings }>('/admin/pod/settings');
  const { reloadOverview } = useOverview();
  const [creating, setCreating] = useState(false);
  // Applications typed by robots (random letters for a shop name): counted here, removed in one click.
  const confirm = useConfirm();
  const [junk, setJunk] = useState<{ count: number; sample: string[] } | null>(null);
  const loadJunk = () => void api.get<{ count: number; sample: string[] }>('/admin/pod/retailers/meta/junk').then(setJunk).catch(() => undefined);
  useEffect(loadJunk, []);
  const clearJunk = async () => {
    if (!junk || !(await confirm({ title: `Remove ${junk.count} robot application${junk.count === 1 ? '' : 's'}?`, body: `These have random letters for a shop or contact name, were never approved and never ordered. For example: ${junk.sample.slice(0, 3).join(', ')}. This cannot be undone.`, confirmLabel: 'Remove them', danger: true }))) return;
    await api.post('/admin/pod/retailers/meta/junk/delete', {}); loadJunk(); reload(); reloadOverview();
  };
  const counts = data?.counts ?? {};
  return (
    <>
      <div className="toolbar">
        <div className="seg">
          <button data-tip="Every shop account in any status." className={!status ? 'on' : ''} onClick={() => setParams({})}>All <span className="n">{Object.values(counts).reduce((s, n) => s + n, 0)}</span></button>
          {['PENDING', 'ACTIVE', 'SUSPENDED', 'ARCHIVED'].map((k) => <button key={k} className={status === k ? 'on' : ''} data-tip={SHOP_TIP[k]} onClick={() => setParams({ status: k })}>{RETAILER_STATUS[k]!.label} <span className="n">{counts[k] ?? 0}</span></button>)}
        </div>
        <div className="row"><div className="search"><Search size={15} /><input className="inp" placeholder="Shop, contact, email…" value={q} onChange={(e) => setQ(e.target.value)} /></div><button data-tip="Add a shop by hand, without an application." className="pbtn primary sm" onClick={() => setCreating(true)}><Plus size={14} /> New retailer</button></div>
      </div>
      {!!junk?.count && (
        <div className="notice warn" style={{ marginBottom: '1rem', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }} data-testid="junk-shops">
          <span><b>{junk.count} application{junk.count === 1 ? ' looks' : 's look'} like a robot filled it in.</b> Random letters for the shop and contact name, no orders.</span>
          <button className="pbtn sm" onClick={() => void clearJunk()} data-testid="junk-shops-remove" data-tip="Deletes these applications for good after you confirm.">Remove them</button>
        </div>
      )}
      <div className="panel flush scroll-x">
        {!data ? <p className="dim" style={{ padding: '1.5rem' }}>Loading…</p> : data.retailers.length === 0 ? <div style={{ padding: '1.5rem' }}><Empty title="No retailers here" body="Shops apply from the public page; staff can add one by hand." /></div> : (
          <table className="ptable"><thead><tr><th>Shop</th><th>Contact</th><th>Where</th><th data-tip="A tier fixed on the account, or by order when each order's size sets the discount.">Tier</th><th data-tip="Where the shop's resale certificate stands.">Resale cert</th><th className="num">Orders</th><th className="num" data-tip="Wholesale total of the shop's orders.">Wholesale</th><th>Status</th></tr></thead><tbody>
            {data.retailers.map((r) => (
              <tr key={r.id} className="click" onClick={() => (window.location.href = `/admin/pod/retailers/${r.id}`)}>
                <td><span className="row" style={{ gap: '.6rem' }}><Avatar name={r.name} /><span><b>{r.name}</b><div className="dim" style={{ fontSize: '.78rem' }}>{r.members.length} login{r.members.length === 1 ? '' : 's'} · since {dateShort(r.createdAt)}</div></span></span></td>
                <td>{r.contactName}<div className="dim" style={{ fontSize: '.78rem' }}>{r.contactEmail}</div></td>
                <td className="dim" style={{ fontSize: '.86rem' }}>{[r.address?.city, r.address?.region].filter(Boolean).join(', ')}</td>
                <td>{r.tierOverride ? <Pill tone="violet" title="This shop always gets this tier's discount, whatever the order size.">{st?.settings.tiers[r.tierOverride - 1]?.name ?? `Tier ${r.tierOverride}`} fixed</Pill> : <span className="dim">by order</span>}</td>
                <td><Pill tone={r.resaleCertStatus === 'approved' ? 'green' : r.resaleCertStatus === 'submitted' ? 'amber' : r.resaleCertStatus === 'rejected' ? 'red' : 'slate'} title={CERT_TIP[r.resaleCertStatus]}>{r.resaleCertStatus.replace('_', ' ')}</Pill></td>
                <td className="num mono">{r.orderCount}</td><td className="num mono">{money(r.wholesaleCents ?? 0)}</td>
                <td><span data-tip={SHOP_TIP[r.status]}><TonePill map={RETAILER_STATUS} status={r.status} /></span></td>
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
      <RetailerEditor open={creating} onClose={() => setCreating(false)} initial={blankR} tiers={st?.settings.tiers ?? []} onSaved={() => { void reload(); void reloadOverview(); }} />
    </>
  );
}

export function PodRetailerDetail() {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const { data, reload } = useLoad<{ retailer: Retailer; orders: { id: string; number: string; status: string; paymentStatus: string; subtotalCents: number; totalCents: number; createdAt: string; cycle: { name: string } | null; wholesale: { tierName: string } | null; _count: { items: number } }[]; events: PodEvent[] }>(`/admin/pod/retailers/${id}`, [id]);
  const { data: st } = useLoad<{ settings: PublicSettings }>('/admin/pod/settings');
  const { reloadOverview } = useOverview();
  const { show, node } = useFlash();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState('');
  const [credit, setCredit] = useState({ amount: '', note: '' });
  const r = data?.retailer;
  const act = async (path: string, body?: unknown, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(path);
    try { const x = await api.post<{ mail?: { sent: boolean; to?: string; error?: string } | null }>(`/admin/pod/retailers/${id}/${path}`, body); show(x.mail ? (x.mail.sent ? `Done · email sent to ${x.mail.to}` : `Done · email failed: ${x.mail.error}`) : 'Done'); setInvite(''); await reload(); void reloadOverview(); } catch (e) { show(errText(e), true); } finally { setBusy(null); }
  };
  const remove = async () => {
    if (!confirm(`Delete ${r?.name ?? 'this shop'} completely? This cannot be undone.`)) return;
    setBusy('delete');
    try { await api.del(`/admin/pod/retailers/${id}`); void reloadOverview(); navigate('/admin/pod/retailers'); } catch (e) { show(errText(e), true); setBusy(null); }
  };
  if (!r) return <p className="dim">Loading…</p>;
  const spend = data.orders.filter((o) => o.status !== 'CANCELLED').reduce((s, o) => s + o.subtotalCents, 0);
  return (
    <>
      {node}
      <div className="toolbar" style={{ alignItems: 'flex-start' }}>
        <div><Link to="/admin/pod/retailers" className="pbtn ghost xs" style={{ marginBottom: '.5rem' }}><ArrowLeft size={14} /> Retailers</Link><div className="row" style={{ gap: '.75rem' }}><Avatar name={r.name} lg /><div><h2 className="display-md" style={{ margin: 0 }}>{r.name}</h2><div className="row" style={{ marginTop: '.3rem' }}><span data-tip={SHOP_TIP[r.status]}><TonePill map={RETAILER_STATUS} status={r.status} /></span>{r.website && <a href={r.website} target="_blank" rel="noreferrer" className="chip">{r.website.replace(/^https?:\/\//, '')}</a>}<span className="dim" style={{ fontSize: '.85rem' }}>applied {dateShort(r.createdAt)}</span></div></div></div></div>
        <div className="row">
          {r.status === 'PENDING' && <><button data-tip="Opens the account and emails the contact a sign-in link. A shop that applied on its own is given a manager by rotation." className="pbtn glow" disabled={busy !== null} onClick={() => void act('approve')}><Check size={16} /> Approve &amp; invite</button><button data-tip="Turns the application down and archives it." className="pbtn danger" disabled={busy !== null} onClick={() => void act('decline', {}, 'Decline this application? It is archived.')}><Ban size={16} /> Decline</button></>}
          {r.status === 'ACTIVE' && <button data-tip="Stops the shop from ordering and emails it. You can add a line the shop will read." className="pbtn ghost" disabled={busy !== null} onClick={() => { const note = prompt('Suspend ordering for this shop? Add a line the shop will read (optional):'); if (note === null) return; void act('suspend', { note: note || undefined }, 'Suspended and emailed'); }}><Ban size={16} /> Suspend</button>}
          {(r.status === 'SUSPENDED' || r.status === 'ARCHIVED') && <button data-tip="Makes the shop active again so it can order." className="pbtn soft" disabled={busy !== null} onClick={() => void act('restore')}><Undo2 size={16} /> Restore</button>}
          {r.status !== 'ARCHIVED' && r.status !== 'PENDING' && <button data-tip="Closes the account. Its orders and history are kept." className="pbtn ghost" disabled={busy !== null} onClick={() => void act('archive', {}, 'Archive this shop?')}><Archive size={16} /> Archive</button>}
          {data.orders.length === 0 && <button data-testid="delete-retailer" data-tip="Deletes this application or shop for good. Only offered while it has no orders." className="pbtn danger" disabled={busy !== null} onClick={() => void remove()}><Trash2 size={16} /> Delete</button>}
          {r.status !== 'ARCHIVED' && <button className="pbtn soft" data-testid="view-as-retailer" title="Opens the wholesale portal as this shop, so you see what it sees. An order you place there is real." onClick={() => { setViewAs('retailer', { id: r.id, name: r.name }); navigate('/retailer'); }}><Eye size={16} /> View their portal</button>}
          <button data-tip="Change the contact, ship-to address, fixed tier, resale certificate and tax status." className="pbtn primary" onClick={() => setEditing(true)}>Edit</button>
        </div>
      </div>
      {r.status === 'PENDING' && <div className={`notice ${r.storefront ? 'info' : 'bad'}`} style={{ marginBottom: '1rem' }}><b>Brick-and-mortar check.</b> {r.storefront ? 'The applicant confirmed a physical store open to the public at the address below.' : 'The applicant did not confirm a physical store.'}{r.storeHours ? <> Hours: {r.storeHours}.</> : null}{r.storefrontUrl ? <> <a href={/^https?:\/\//i.test(r.storefrontUrl) ? r.storefrontUrl : `https://${r.storefrontUrl}`} target="_blank" rel="noreferrer noopener">Store listing ↗</a></> : null} Wholesale accounts are for physical comic shops only: look the address up before approving. There is no fee for a shop to join.</div>}
      {r.status !== 'PENDING' && <div className="notice info" style={{ marginBottom: '1rem' }} data-testid="shop-manager"><span><b>Manager:</b> {r.manager ? `${[r.manager.firstName, r.manager.lastName].filter(Boolean).join(' ') || r.manager.email}${r.managerSource === 'rotation' ? ' (assigned by rotation)' : ''}` : 'none of its own, so the default manager'}. The distribution charge on this shop's paid orders is theirs. <Link to="/admin/accounting?tab=shops">Change in Accounting</Link></span></div>}
      {r.applicationMessage && <div className="notice info" style={{ marginBottom: '1rem', whiteSpace: 'pre-wrap' }}><b>From the application:</b> {r.applicationMessage}</div>}
      <div className="grid cols-4" style={{ marginBottom: '1.25rem' }}>
        <Kpi label={<>Orders <Help tip="Orders placed, and the wholesale total of those not canceled." /></>} value={r.orderCount} sub={`${money(spend)} wholesale`} />
        <Kpi label={<>Tier <Help tip="The shop's discount off cover price. By order means each order's total at cover price picks the tier." /></>} value={r.tierOverride ? st?.settings.tiers[r.tierOverride - 1]?.name ?? `Tier ${r.tierOverride}` : 'By order'} sub={r.tierOverride ? 'fixed on the account' : (st?.settings.tiers.map((t) => `${Math.round(t.discountBps / 100)}%`).join(' · ') ?? '')} />
        <Kpi label={<>Resale certificate <Help tip="Shows the shop buys for resale. Submitted means it is waiting for you to check it under Edit." /></>} value={r.resaleCertStatus.replace('_', ' ')} sub={r.resaleCertNumber ? `${r.resaleCertNumber} · ${r.resaleCertState ?? ''}${r.resaleCertExpires ? ` · exp ${dateShort(r.resaleCertExpires)}` : ''}` : 'none on file'} tone={r.resaleCertStatus === 'submitted' ? 'hot' : undefined} />
        <Kpi label={<>Tax exempt <Help tip="Whether this shop is marked exempt from sales tax. Change it under Edit." /></>} value={r.taxExempt ? 'Yes' : 'No'} sub={r.taxExempt ? 'certificate approved' : 'ask the shop for a resale certificate'} dark />
      </div>
      <div className="split">
        <div className="stack">
          <div className="panel flush"><div className="panel-head" style={{ padding: '1rem 1rem 0' }}><h3>Orders</h3></div>{data.orders.length === 0 ? <p className="dim" style={{ padding: '0 1rem 1rem' }}>No orders yet.</p> : <table className="ptable"><thead><tr><th>Order</th><th>Catalog</th><th data-tip="The discount tier the order reached.">Tier</th><th className="num" data-tip="Number of different titles on the order.">Lines</th><th className="num" data-tip="What the shop pays for the books, before shipping.">Wholesale</th><th data-tip="Order status, then payment status.">Status</th><th>Placed</th></tr></thead><tbody>{data.orders.map((o) => <tr key={o.id} className="click" onClick={() => (window.location.href = `/admin/pod/orders?open=${o.id}`)}><td><b>{o.number}</b></td><td>{o.cycle?.name}</td><td>{o.wholesale?.tierName}</td><td className="num mono">{o._count.items}</td><td className="num mono">{money(o.subtotalCents)}</td><td><Pill tone={o.status === 'CANCELLED' ? 'slate' : o.paymentStatus === 'CAPTURED' ? 'green' : 'amber'}>{statusWord(o.status)} · {statusWord(o.paymentStatus)}</Pill></td><td className="dim">{dateShort(o.createdAt)}</td></tr>)}</tbody></table>}</div>
          <div className="panel"><div className="panel-head"><h3>History</h3></div><Events events={data.events} /></div>
        </div>
        <aside className="stack">
          <div className="panel"><h3>Contact &amp; ship-to</h3><dl className="spec" style={{ marginTop: '.5rem' }}><dt>Contact</dt><dd>{r.contactName ?? '—'}</dd><dt>Email</dt><dd>{r.contactEmail}</dd><dt>Phone</dt><dd>{r.phone ?? '—'}</dd><dt>Address</dt><dd>{r.address ? [r.address.line1, r.address.line2, [r.address.city, r.address.region, r.address.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(', ') : '—'}</dd></dl>{r.contactEmail && <Link to={`/admin/email?to=${encodeURIComponent(r.contactEmail)}&name=${encodeURIComponent(r.contactName ?? r.name)}`} className="pbtn soft" style={{ marginTop: '.85rem' }} data-testid="email-retailer" data-tip="Opens a new message in the site's Email inbox, already addressed to this shop. Their answer lands in that inbox."><Mail size={16} /> Send an email</Link>}{r.notes && <p className="dim" style={{ fontSize: '.86rem', whiteSpace: 'pre-wrap', marginTop: '.75rem' }}>{r.notes}</p>}</div>
          <div className="panel"><h3>POS integration</h3>
            <dl className="spec" style={{ marginTop: '.5rem' }}>
              <dt data-tip="The point-of-sale system the shop says it runs.">System</dt><dd>{r.posSystem ? r.posSystem.replace(/_/g, ' ') : <span className="dim">not picked</span>}{r.posSystemOther ? <span> · {r.posSystemOther}</span> : null}</dd>
              <dt data-tip="The start of the shop's integration key for connecting its POS. The full key is never shown here.">Key</dt><dd>{r.hasIntegrationKey ? <><span className="mono">{r.integrationKeyPrefix}…</span>{r.integrationKeyCreatedAt ? <span className="dim"> · {dateShort(r.integrationKeyCreatedAt)}</span> : null}</> : <span className="dim">none</span>}</dd>
              <dt data-tip="The address at the shop that receives our webhook calls.">Webhook</dt><dd>{r.webhookUrl ? <span style={{ wordBreak: 'break-all' }}>{r.webhookUrl}</span> : <span className="dim">none</span>}</dd>
              {r.lastDelivery && <><dt>Last call</dt><dd>{r.lastDelivery.event} · {r.lastDelivery.succeeded ? 'ok' : `failed (${r.lastDelivery.error ?? 'no answer'})`} · {dateShort(r.lastDelivery.createdAt)}</dd></>}
            </dl>
            <p className="dim" style={{ fontSize: '.76rem', marginTop: '.5rem' }}>The shop manages this itself under POS &amp; integrations; "View as" opens that page.</p>
          </div>
          <div className="panel"><h3>Store credit</h3>
            <p style={{ margin: '.35rem 0 .5rem' }}><b className="mono" style={{ fontSize: '1.2rem' }}>{money(r.creditCents ?? 0)}</b> <span className="dim" style={{ fontSize: '.84rem' }}>comes off the shop's next order</span></p>
            <div className="row" style={{ flexWrap: 'wrap' }}><input className="inp mono" style={{ width: 100 }} data-tip="Dollars to add, or a negative amount to take away. Example: 12.50 or -12.50." placeholder="± $" value={credit.amount} onChange={(e) => setCredit((x) => ({ ...x, amount: e.target.value }))} /><input className="inp" style={{ flex: 1, minWidth: 140 }} placeholder="Why (the history keeps this)" value={credit.note} onChange={(e) => setCredit((x) => ({ ...x, note: e.target.value }))} /><button className="pbtn soft sm" disabled={busy !== null || !Number(credit.amount) || !credit.note.trim()} data-tip={!Number(credit.amount) || !credit.note.trim() ? 'Enter an amount and a reason first.' : 'Changes the store credit by this amount. The reason is kept in the history.'} onClick={() => { void act('credit', { deltaCents: Math.round(Number(credit.amount) * 100), note: credit.note.trim() }); setCredit({ amount: '', note: '' }); }}>Adjust</button></div>
            <p className="dim" style={{ fontSize: '.76rem', marginTop: '.5rem' }}>Approved returns and damage claims add credit on their own; use this for goodwill or to take back a credit given in error.</p>
          </div>
          <div className="panel"><h3>People who can order</h3>
            {r.members.length === 0 && <p className="dim" style={{ fontSize: '.86rem' }}>No logins yet. Approving creates one for the contact email.</p>}
            {r.members.map((m) => <div key={m.id} className="between" style={{ fontSize: '.88rem', padding: '.4rem 0', borderBottom: '1px dashed var(--p-line)' }}><span><b>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</b><div className="dim" style={{ fontSize: '.76rem' }}>{m.email} · {m.passwordSetAt ? (m.lastLoginAt ? `last in ${dateShort(m.lastLoginAt)}` : 'never signed in') : 'password not set'}</div></span><button className="pbtn ghost xs" onClick={() => { if (confirm(`Remove ${m.email} from this shop?`)) void api.del(`/admin/pod/retailers/${id}/members/${m.id}`).then(() => reload()); }} aria-label="Remove" data-tip="Takes this login off the shop. They can no longer order for it."><Trash2 size={12} /></button></div>)}
            <div className="row" style={{ marginTop: '.75rem' }}><input className="inp" placeholder="email@shop.com" value={invite} onChange={(e) => setInvite(e.target.value)} style={{ flex: 1 }} /><button className="pbtn soft sm" disabled={!invite.includes('@') || busy !== null} data-tip="Adds this email as a login that can order for the shop." onClick={() => void act('members', { email: invite })}><UserPlus size={14} /> Add</button></div>
            <p className="dim" style={{ fontSize: '.76rem', marginTop: '.5rem' }}>Active shops get a sign-in link by email.</p>
          </div>
        </aside>
      </div>
      <RetailerEditor open={editing} onClose={() => setEditing(false)} id={id} initial={toForm(r)} tiers={st?.settings.tiers ?? []} onSaved={() => { void reload(); }} />
    </>
  );
}
