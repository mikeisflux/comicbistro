/**
 * /admin/pod/publishers — the publisher directory: profiles, portal logins
 * and invitations, commission, hold / reactivate / archive, listings,
 * ledger, assets and barcodes; plus publisher applications to approve.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search, Plus, ArrowLeft, UserPlus, Trash2, Check, Ban, Undo2, Archive, Mail, Copy, Upload, Eye, BadgeDollarSign } from 'lucide-react';
import { setViewAs } from '../../../lib/view-as';
import { api } from '../../../api/client';
import { PayoutAccountCard } from '../../../components/PayoutAccountCard';
import { PdfReader } from '../../../components/admin/PdfReader';
import { statusWord, money, dateShort, pct, type Listing, type PodEvent, ASSET_KINDS, BARCODE_STATUS } from '../../../lib/pod';
import { Avatar, Drawer, DropZone, Empty, Events, Kpi, Pill, StatusPill, Thumb, TonePill, errText, useFlash, useLoad } from '../../../components/pod/ui';
import { useOverview } from './PodLayout';
import { Help } from '../../../components/Tips';

const PUB_TIP: Record<string, string> = {
  ACTIVE: 'In good standing: can list titles and is paid as usual.',
  SUSPENDED: 'On hold by staff. Reactivate to lift the hold.',
  ARCHIVED: 'No longer working with us. History is kept.',
};

interface Publisher { ownerImprint?: boolean; listingFeeExempt?: boolean; id: string; slug: string; name: string; platform: string | null; status: string; contactEmail: string | null; contactName: string | null; website: string | null; phone: string | null; address: Record<string, string> | null; bio: string | null; printerInfo: string | null; payoutMethod: string | null; payoutDetails: string | null; notes: string | null; color: string | null; commissionBps: number | null; createdAt: string; logo: { id: string; url: string } | null; members: { id: string; email: string; firstName: string | null; lastName: string | null; lastLoginAt: string | null; passwordSetAt: string | null }[]; listingCount: number; memberCount: number; unitsSold?: number; wholesaleCents?: number; owedCents?: number; listingsByStatus?: Record<string, number> }
interface Application { id: string; name: string; contactName: string; contactEmail: string; website: string | null; message: string | null; finishedIssues: number | null; sampleUrl: string | null; sampleFileName: string | null; sampleFileSize: number | null; sampleFilePages: number | null; salesHistory: string | null; status: string; createdAt: string; reviewNotes: string | null; partner: { id: string; name: string } | null }
const STATUS: Record<string, { label: string; tone: string }> = { ACTIVE: { label: 'Active', tone: 'green' }, SUSPENDED: { label: 'On hold', tone: 'rose' }, ARCHIVED: { label: 'Archived', tone: 'slate' } };

type PForm = { name: string; contactName: string; contactEmail: string; website: string; phone: string; bio: string; printerInfo: string; payoutMethod: string; payoutDetails: string; notes: string; commissionBps: string; ownerImprint: boolean; line1: string; line2: string; city: string; region: string; postalCode: string; inviteEmail: string };
const blank: PForm = { name: '', contactName: '', contactEmail: '', website: '', phone: '', bio: '', printerInfo: '', payoutMethod: '', payoutDetails: '', notes: '', commissionBps: '', ownerImprint: false, line1: '', line2: '', city: '', region: '', postalCode: '', inviteEmail: '' };
const toForm = (p: Publisher): PForm => ({ ownerImprint: Boolean(p.ownerImprint), name: p.name, contactName: p.contactName ?? '', contactEmail: p.contactEmail ?? '', website: p.website ?? '', phone: p.phone ?? '', bio: p.bio ?? '', printerInfo: p.printerInfo ?? '', payoutMethod: p.payoutMethod ?? '', payoutDetails: p.payoutDetails ?? '', notes: p.notes ?? '', commissionBps: p.commissionBps != null ? String(p.commissionBps / 100) : '', line1: p.address?.line1 ?? '', line2: p.address?.line2 ?? '', city: p.address?.city ?? '', region: p.address?.region ?? '', postalCode: p.address?.postalCode ?? '', inviteEmail: '' });
const toBody = (f: PForm) => ({ ownerImprint: f.ownerImprint, name: f.name, contactName: f.contactName || null, contactEmail: f.contactEmail || null, website: f.website || null, phone: f.phone || null, bio: f.bio || null, printerInfo: f.printerInfo || null, payoutMethod: f.payoutMethod || null, payoutDetails: f.payoutDetails || null, notes: f.notes || null, commissionBps: f.commissionBps === '' ? null : Math.round(Number(f.commissionBps) * 100), address: { line1: f.line1 || null, line2: f.line2 || null, city: f.city || null, region: f.region || null, postalCode: f.postalCode || null, country: 'US' } });

function PublisherEditor({ open, onClose, initial, id, onSaved }: { open: boolean; onClose: () => void; initial: PForm; id?: string; onSaved: (p?: Publisher) => void }) {
  const [f, setF] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(initial); }, [initial, open]);
  const set = (k: keyof PForm) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { setBusy(true); setErr(null); try { const r = id ? await api.patch<{ publisher: Publisher }>(`/admin/pod/publishers/${id}`, toBody(f)) : await api.post<{ publisher: Publisher }>('/admin/pod/publishers', { ...toBody(f), inviteEmail: f.inviteEmail || null }); onSaved(r.publisher); onClose(); } catch (x) { setErr(errText(x)); } finally { setBusy(false); } };
  return (
    <Drawer open={open} onClose={onClose} title={id ? 'Edit publisher' : 'Add publisher'} width={700}>
      <div className="form-grid">
        <div className="field span-2"><label>Publisher / imprint name</label><input value={f.name} onChange={set('name')} /></div>
        <div className="field"><label>Contact name</label><input value={f.contactName} onChange={set('contactName')} /></div>
        <div className="field"><label>Contact email <Help tip="The main address we email this publisher at." /></label><input type="email" value={f.contactEmail} onChange={set('contactEmail')} /></div>
        <div className="field"><label>Phone</label><input value={f.phone} onChange={set('phone')} /></div>
        <div className="field"><label>Website</label><input value={f.website} onChange={set('website')} /></div>
        <div className="field span-2"><label>Mailing address</label><input value={f.line1} onChange={set('line1')} placeholder="Street" /></div>
        <div className="field span-2"><input value={f.line2} onChange={set('line2')} placeholder="Suite (optional)" aria-label="Line 2" /></div>
        <div className="field"><label>City</label><input value={f.city} onChange={set('city')} /></div>
        <div className="field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.6rem' }}><div className="field"><label>State</label><input value={f.region} onChange={set('region')} /></div><div className="field"><label>ZIP</label><input value={f.postalCode} onChange={set('postalCode')} /></div></div>
        <div className="field"><label>Commission % <span className="dim">blank = program default</span> <Help tip="Our share of the wholesale total on this publisher's sales, as a percent. Example: 15." /></label><input type="number" step="0.5" min={0} max={99} value={f.commissionBps} onChange={set('commissionBps')} /></div>
        <div className="field span-2"><label style={{ display: 'flex', gap: '.55rem', alignItems: 'flex-start', fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}><input type="checkbox" style={{ width: 'auto', marginTop: '.2rem' }} checked={f.ownerImprint} onChange={(e) => setF((x) => ({ ...x, ownerImprint: e.target.checked }))} data-testid="owner-imprint" /><span><b>Owners' imprint</b> (Divinity Comics, Critical Blast, or an imprint an owner controls). No distribution charge on its titles; the card fees on its sales come out of its own payout at cost.</span></label></div>
        <div className="field"><label>Outside printer <Help tip="Who prints for this publisher when it ships its own books. For reference only." /></label><input value={f.printerInfo} onChange={set('printerInfo')} /></div>
        <div className="field span-2"><label>About (public) <Help tip="Shown on the publisher's public page." /></label><textarea rows={3} value={f.bio} onChange={set('bio')} /></div>
        <div className="field span-2"><label>Internal notes <Help tip="Staff only. The publisher never sees these." /></label><textarea rows={3} value={f.notes} onChange={set('notes')} /></div>
        {!id && <div className="field span-2"><label>Invite a portal login now <span className="dim">optional</span></label><input type="email" value={f.inviteEmail} onChange={set('inviteEmail')} placeholder="their@email.com" /><span className="hint">They get a sign-in link by email and set a password on first login.</span></div>}
      </div>
      {err && <div className="notice bad" style={{ marginTop: '1rem' }}>{err}</div>}
      <div className="row" style={{ marginTop: '1rem' }}><button className="pbtn primary" disabled={busy || !f.name.trim()} data-tip={!f.name.trim() ? 'Enter the publisher name first.' : undefined} onClick={() => void save()}>{busy ? 'Saving…' : id ? 'Save' : 'Create publisher'}</button><button className="pbtn ghost" onClick={onClose}>Cancel</button></div>
    </Drawer>
  );
}

export function PodPublishers() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'directory';
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<{ publishers: Publisher[] }>('/admin/pod/publishers');
  const { data: apps, reload: reloadApps } = useLoad<{ applications: Application[]; pending: number }>('/admin/pod/publishers/applications/list');
  const { reloadOverview } = useOverview();
  const { show, node } = useFlash();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [reading, setReading] = useState<Application | null>(null);
  const rows = (data?.publishers ?? []).filter((p) => !q || [p.name, p.contactEmail, p.contactName].some((x) => x?.toLowerCase().includes(q.toLowerCase())));
  const decide = async (a: Application, approve: boolean) => {
    const note = approve ? window.prompt('Commission % for this publisher (blank = default)', '') : window.prompt('Reason — the applicant reads this in the decline email (leave blank to send none)', '');
    if (note === null) return; setBusy(a.id);
    try { if (approve) { const r = await api.post<{ mail: { sent: boolean; to?: string; error?: string } }>(`/admin/pod/publishers/applications/${a.id}/approve`, { commissionBps: note ? Math.round(Number(note) * 100) : null }); show(r.mail.sent ? `Approved · invite sent to ${r.mail.to}` : `Approved · invite failed: ${r.mail.error}`); } else { await api.post(`/admin/pod/publishers/applications/${a.id}/decline`, { note }); show('Declined'); } await Promise.all([reload(), reloadApps()]); void reloadOverview(); } catch (e) { show(errText(e), true); } finally { setBusy(null); }
  };
  const removeApp = async (a: Application) => {
    if (!window.confirm(`Delete the application from ${a.name} completely? This cannot be undone.`)) return;
    setBusy(a.id);
    try { await api.del(`/admin/pod/publishers/applications/${a.id}`); show('Deleted'); await reloadApps(); loadJunk(); void reloadOverview(); } catch (e) { show(errText(e), true); } finally { setBusy(null); }
  };
  // Applications typed by robots (random letters for a name): counted here, removed in one click.
  const [junk, setJunk] = useState<{ count: number; sample: string[] } | null>(null);
  const loadJunk = () => void api.get<{ count: number; sample: string[] }>('/admin/pod/publishers/applications/junk').then(setJunk).catch(() => undefined);
  useEffect(loadJunk, []);
  const clearJunk = async () => {
    if (!junk || !window.confirm(`Remove ${junk.count} robot application${junk.count === 1 ? '' : 's'}? For example: ${junk.sample.slice(0, 3).join(', ')}. This cannot be undone.`)) return;
    try { await api.post('/admin/pod/publishers/applications/junk/delete', {}); show('Removed'); await reloadApps(); loadJunk(); void reloadOverview(); } catch (e) { show(errText(e), true); }
  };
  return (
    <>
      {node}
      <div className="toolbar">
        <div className="seg"><button data-tip="Every publisher on file." className={view === 'directory' ? 'on' : ''} onClick={() => setParams({})}>Directory <span className="n">{data?.publishers.length ?? 0}</span></button><button data-tip="Applications from the public site. The number is how many are waiting for a decision." className={view === 'applications' ? 'on' : ''} onClick={() => setParams({ view: 'applications' })}>Applications <span className="n">{apps?.pending ?? 0}</span></button></div>
        <div className="row"><div className="search"><Search size={15} /><input className="inp" placeholder="Publisher, contact, email…" value={q} onChange={(e) => setQ(e.target.value)} /></div><button data-tip="Create a publisher by hand, without an application. You can invite their login at the same time." className="pbtn primary sm" onClick={() => setCreating(true)}><Plus size={14} /> Add publisher</button></div>
      </div>
      {view === 'directory' ? (
        <div className="panel flush scroll-x">
          {!data ? <p className="dim" style={{ padding: '1.5rem' }}>Loading…</p> : rows.length === 0 ? <div style={{ padding: '1.5rem' }}><Empty title="No publishers yet" body="Add one by hand, or approve an application." /></div> : (
            <table className="ptable"><thead><tr><th>Publisher</th><th>Contact</th><th data-tip="People who can sign in to the publisher portal for this publisher.">Logins</th><th data-tip="This publisher's own rate, or default when it uses the program rate.">Commission</th><th className="num">Listings</th><th className="num" data-tip="Copies sold to shops.">Sold</th><th className="num" data-tip="Ledger balance not yet on a statement.">Owed</th><th>Status</th></tr></thead><tbody>
              {rows.map((p) => <tr key={p.id} className="click" onClick={() => (window.location.href = `/admin/pod/publishers/${p.id}`)}>
                <td><span className="row" style={{ gap: '.6rem' }}>{p.logo ? <img src={p.logo.url} alt="" style={{ width: 36, height: 36, objectFit: 'contain', borderRadius: 8, background: '#fff', border: '1px solid var(--p-line)' }} /> : <Avatar name={p.name} />}<span><b>{p.name}</b><div className="dim" style={{ fontSize: '.76rem' }}>{p.platform ?? 'publisher'} · since {dateShort(p.createdAt)}</div></span></span></td>
                <td>{p.contactName}<div className="dim" style={{ fontSize: '.76rem' }}>{p.contactEmail}</div></td>
                <td className="mono">{p.memberCount}</td><td>{p.commissionBps != null ? pct(p.commissionBps) : <span className="dim">default</span>}</td>
                <td className="num mono">{p.listingCount}</td><td className="num mono">{p.unitsSold ?? 0}</td><td className="num mono">{money(p.owedCents ?? 0)}</td><td><span data-tip={PUB_TIP[p.status]}><TonePill map={STATUS} status={p.status} /></span></td>
              </tr>)}
            </tbody></table>
          )}
        </div>
      ) : (<>
        {!!junk?.count && (
          <div className="notice warn" style={{ marginBottom: '1rem', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }} data-testid="junk-apps">
            <span><b>{junk.count} application{junk.count === 1 ? ' looks' : 's look'} like a robot filled it in.</b> Random letters for the imprint and contact name.</span>
            <button className="pbtn sm" onClick={() => void clearJunk()} data-testid="junk-apps-remove" data-tip="Deletes these applications for good after you confirm.">Remove them</button>
          </div>
        )}
        <div className="panel flush">
          {!apps ? <p className="dim" style={{ padding: '1.5rem' }}>Loading…</p> : apps.applications.length === 0 ? <div style={{ padding: '1.5rem' }}><Empty title="No publisher applications" body="They come from the public Distribution page." /></div> : (
            <table className="ptable"><thead><tr><th>Imprint</th><th>Contact</th><th data-tip="Finished issues, the sample comic or link, the sales track record and the applicant's message.">Message</th><th>Applied</th><th>Status</th><th></th></tr></thead><tbody>
              {apps.applications.map((a) => <tr key={a.id}><td><b>{a.name}</b>{a.website && <div className="dim" style={{ fontSize: '.76rem' }}>{a.website}</div>}{a.partner && <div style={{ fontSize: '.76rem' }}><Link to={`/admin/pod/publishers/${a.partner.id}`}>→ {a.partner.name}</Link></div>}</td><td>{a.contactName}<div className="dim" style={{ fontSize: '.76rem' }}>{a.contactEmail}</div></td><td style={{ fontSize: '.84rem', whiteSpace: 'pre-wrap', maxWidth: 360 }}><div><b>{a.finishedIssues ?? '?'}</b> finished issue{a.finishedIssues === 1 ? '' : 's'}{a.finishedIssues != null && a.finishedIssues < 2 ? <span style={{ color: 'var(--p-red, #b42318)' }}> · under the 2 to 3 we look for</span> : null}</div>{a.sampleFileName && <div style={{ margin: '.25rem 0' }}><button data-tip="Read the PDF the applicant sent, here in the browser. Only staff can open it." type="button" className="pbtn glow xs" data-testid="read-sample" onClick={() => setReading(a)}><Eye size={12} /> Read the comic</button> <span className="dim" style={{ fontSize: '.76rem' }}>{a.sampleFileName}{a.sampleFilePages ? ` · ${a.sampleFilePages} pages` : ''}{a.sampleFileSize ? ` · ${(a.sampleFileSize / 1024 / 1024).toFixed(1)} MB` : ''}</span></div>}{a.sampleUrl && <div><a href={/^https?:\/\//i.test(a.sampleUrl) ? a.sampleUrl : `https://${a.sampleUrl}`} target="_blank" rel="noreferrer noopener">Read the work ↗</a></div>}{a.salesHistory && <div className="dim">Track record: {a.salesHistory}</div>}{a.message}{a.reviewNotes && <div className="dim">Note: {a.reviewNotes}</div>}</td><td className="dim">{dateShort(a.createdAt)}</td><td><Pill tone={a.status === 'PENDING' ? 'amber' : a.status === 'APPROVED' ? 'green' : 'slate'} title={a.status === 'PENDING' ? 'Waiting for staff to approve or decline.' : a.status === 'APPROVED' ? 'Approved. The publisher was created and invited.' : 'Declined.'}>{statusWord(a.status)}</Pill></td><td><span style={{ display: 'flex', gap: '.4rem', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'flex-end', whiteSpace: 'nowrap' }}>{a.status === 'PENDING' && <><button data-tip="Creates the publisher and emails the applicant an invitation. You are asked for a commission rate first." className="pbtn glow xs" disabled={busy === a.id} onClick={() => void decide(a, true)}><Check size={12} /> Approve</button><button data-tip="Turns the application down. You can add a reason that goes in the decline email." className="pbtn danger xs" disabled={busy === a.id} onClick={() => void decide(a, false)}><Ban size={12} /> Decline</button></>}{a.status !== 'APPROVED' && <button data-testid="delete-application" data-tip="Deletes this application for good, with the PDF it came with." className="pbtn ghost xs" disabled={busy === a.id} onClick={() => void removeApp(a)}><Trash2 size={12} /> Delete</button>}</span></td></tr>)}
            </tbody></table>
          )}
          {reading && <PdfReader base={`/api/admin/pod/publishers/applications/${reading.id}/sample`} title={`${reading.name}: ${reading.sampleFileName ?? "comic"}`} pages={reading.sampleFilePages} onClose={() => setReading(null)} />}
        </div>
      </>)}
      <PublisherEditor open={creating} onClose={() => setCreating(false)} initial={blank} onSaved={(p) => { void reload(); void reloadOverview(); if (p) window.location.href = `/admin/pod/publishers/${p.id}`; }} />
    </>
  );
}

interface Detail { publisher: Publisher; listings: Listing[]; ledger: { grossCents: number; commissionCents: number; printingCents: number; unassignedCents: number; payoutsCents: number }; assets: { id: string; kind: string; title: string | null; createdAt: string; media: { id: string; url: string; originalName: string; size: number; mimeType: string } }[]; barcodes: Record<string, number>; events: PodEvent[] }

export function PodPublisherDetail() {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const { data, reload } = useLoad<Detail>(`/admin/pod/publishers/${id}`, [id]);
  const { reloadOverview } = useOverview();
  const { show, node } = useFlash();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState('');
  const [tab, setTab] = useState<'listings' | 'assets' | 'history'>('listings');
  const p = data?.publisher;
  const act = async (path: string, body?: unknown, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return; setBusy(path);
    try { const r = await api.post<{ mail?: { sent: boolean; to?: string; error?: string } | null }>(`/admin/pod/publishers/${id}/${path}`, body); show(r.mail ? (r.mail.sent ? `Done · email sent to ${r.mail.to}` : `Done · email failed: ${r.mail.error}`) : 'Done'); setInvite(''); await reload(); void reloadOverview(); } catch (e) { show(errText(e), true); } finally { setBusy(null); }
  };
  const toggleFee = async () => {
    if (!p) return; const on = !p.listingFeeExempt;
    if (!confirm(on ? 'Exempt this publisher from the listing fee? New series are not billed, and any fee still waiting is waived.' : 'Remove the exemption? New series from this publisher are billed the listing fee again.')) return;
    setBusy('fee');
    try { const r = await api.patch<{ waived?: number }>(`/admin/pod/publishers/${id}`, { listingFeeExempt: on }); show(on ? `Exempt from listing fees${r.waived ? ` · ${r.waived} waiting fee${r.waived === 1 ? '' : 's'} waived` : ''}` : 'Listing fees apply again'); await reload(); void reloadOverview(); } catch (e) { show(errText(e), true); } finally { setBusy(null); }
  };
  const uploadAsset = async (kind: string, file: File) => { setBusy(kind); try { const fd = new FormData(); fd.append('kind', kind); fd.append('file', file); await api.postForm(`/admin/pod/publishers/${id}/assets`, fd); show('Uploaded'); await reload(); } catch (e) { show(errText(e), true); } finally { setBusy(null); } };
  const signInLink = async (userId: string) => { try { const r = await api.post<{ link?: string; url?: string; sent?: boolean }>(`/admin/pod/publishers/${id}/members/${userId}/sign-in-link`); const link = r.link ?? r.url; if (link) { await navigator.clipboard?.writeText(link).catch(() => undefined); show('Sign-in link copied — good for 1 hour; send it only to this member'); } else show(r.sent ? 'Sign-in email sent' : 'Done'); } catch (e) { show(errText(e, 'Could not make a sign-in link'), true); } };
  if (!p) return <p className="dim">Loading…</p>;
  const ls = p.listingsByStatus ?? {};
  return (
    <>
      {node}
      <div className="toolbar" style={{ alignItems: 'flex-start' }}>
        <div><Link to="/admin/pod/publishers" className="pbtn ghost xs" style={{ marginBottom: '.5rem' }}><ArrowLeft size={14} /> Publishers</Link><div className="row" style={{ gap: '.75rem' }}>{p.logo ? <img src={p.logo.url} alt="" style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: 14, background: '#fff', border: '1px solid var(--p-line)' }} /> : <Avatar name={p.name} lg />}<div><h2 className="display-md" style={{ margin: 0 }}>{p.name}</h2><div className="row" style={{ marginTop: '.3rem' }}><span data-tip={PUB_TIP[p.status]}><TonePill map={STATUS} status={p.status} /></span>{p.website && <a href={p.website} target="_blank" rel="noreferrer" className="chip">{p.website.replace(/^https?:\/\//, '')}</a>}<a data-tip="Opens this publisher's page on the public site." href={`/publishers/${p.slug}`} target="_blank" rel="noreferrer" className="chip">Public page ↗</a>{p.listingFeeExempt && <span className="chip" data-testid="fee-exempt-chip" data-tip="This publisher is not billed the one-time listing fee. Approved series go straight into the catalog.">No listing fee</span>}<span className="dim" style={{ fontSize: '.85rem' }}>since {dateShort(p.createdAt)}</span></div></div></div></div>
        <div className="row">
          {p.status === 'ACTIVE' && <button data-tip="Puts the publisher on hold and emails them. You can add a line they will read." className="pbtn ghost" disabled={busy !== null} onClick={() => { const note = prompt('Place this publisher on hold? Add a line they will read (optional):'); if (note === null) return; void act('suspend', { note: note || undefined }, 'On hold and emailed'); }}><Ban size={16} /> Place on hold</button>}
          {p.status !== 'ACTIVE' && <button data-tip="Makes the publisher active again." className="pbtn soft" disabled={busy !== null} onClick={() => void act('restore')}><Undo2 size={16} /> Reactivate</button>}
          {p.status !== 'ARCHIVED' && <button data-tip="Marks the publisher as no longer active. Its listings, ledger and history are kept." className="pbtn ghost" disabled={busy !== null} onClick={() => void act('archive', {}, 'Archive this publisher?')}><Archive size={16} /> Archive</button>}
          <button data-testid="fee-exempt" data-tip={p.listingFeeExempt ? 'Bills this publisher the one-time listing fee again on each new series. Series already cleared stay cleared.' : 'Stops the one-time listing fee for this publisher: no fee on new series, and any fee still waiting is waived so those titles go into the catalog.'} className={p.listingFeeExempt ? 'pbtn soft' : 'pbtn ghost'} disabled={busy !== null} onClick={() => void toggleFee()}><BadgeDollarSign size={16} /> {p.listingFeeExempt ? 'Listing fee: exempt' : 'Exempt from listing fee'}</button>
          <Link data-tip="Opens this publisher's ledger, adjustments and statements." to={`/admin/pod/payouts?partner=${p.id}`} className="pbtn ghost">Payouts</Link>
          {p.status !== 'ARCHIVED' && <button className="pbtn soft" data-testid="view-as-publisher" title="Opens the publisher portal as this publisher, so you see what they see. What you change there is real." onClick={() => { setViewAs('partner', { id: p.id, name: p.name }); navigate('/publisher'); }}><Eye size={16} /> View their portal</button>}
          <button data-tip="Change the profile, address, commission rate and the owners imprint switch." className="pbtn primary" onClick={() => setEditing(true)}>Edit</button>
        </div>
      </div>
      <div className="grid cols-4" style={{ marginBottom: '1.25rem' }}>
        <Kpi label="Listings" value={p.listingCount} sub={Object.entries(ls).map(([k, n]) => `${n} ${k.toLowerCase().replace('_', ' ')}`).join(' · ') || 'none'} to={`/admin/pod/listings?status=all&partner=${p.id}`} />
        <Kpi label={<>Sold <Help tip="Copies sold to shops, and what shops paid for them at wholesale." /></>} value={p.unitsSold ?? 0} sub={`${money(p.wholesaleCents ?? 0)} wholesale`} />
        <Kpi label={<>Commission <Help tip="Our share of the wholesale total. Default means the program rate in Settings." /></>} value={p.commissionBps != null ? pct(p.commissionBps) : 'default'} sub="of the wholesale total" />
        <Kpi label={<>Owed <Help tip="Ledger balance not yet on a statement. Create a statement under Payouts to pay it." /></>} value={money(data!.ledger.unassignedCents)} sub={`${money(-data!.ledger.payoutsCents)} paid out`} dark />
      </div>
      <div className="split">
        <div className="stack">
          <div className="seg"><button className={tab === 'listings' ? 'on' : ''} onClick={() => setTab('listings')}>Listings <span className="n">{data!.listings.length}</span></button><button data-tip="The logo plus marketing and press files kept for this publisher." className={tab === 'assets' ? 'on' : ''} onClick={() => setTab('assets')}>Logo &amp; assets <span className="n">{data!.assets.length}</span></button><button data-tip="Everything done on this publisher, newest first." className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>History</button></div>
          {tab === 'listings' && <div className="panel flush scroll-x">{data!.listings.length === 0 ? <div style={{ padding: '1.5rem' }}><Empty title="No listings yet" action={<Link to="/admin/pod/listings" className="pbtn primary sm">New listing</Link>} /></div> : <table className="ptable"><thead><tr><th></th><th>Title</th><th>Cycle</th><th className="num">Cover</th><th>Status</th><th>Updated</th></tr></thead><tbody>{data!.listings.map((l) => <tr key={l.id} className="click" onClick={() => (window.location.href = `/admin/pod/listings/${l.id}`)}><td style={{ width: 44 }}><Thumb url={l.coverImage?.url} title={l.title} size={32} /></td><td><b>{l.title}{l.issueNumber ? ` #${l.issueNumber}` : ''}</b><div className="dim" style={{ fontSize: '.76rem' }}><span className="key">{l.catalogKey}</span></div></td><td>{l.cycle?.name ?? '—'}</td><td className="num mono">{money(l.msrpCents)}</td><td><StatusPill status={l.status} /></td><td className="dim">{dateShort(l.updatedAt)}</td></tr>)}</tbody></table>}</div>}
          {tab === 'assets' && (
            <div className="panel">
              <div className="grid cols-2">
                <div><b>Logo</b><div className="row" style={{ margin: '.5rem 0' }}>{p.logo ? <img src={p.logo.url} alt="" style={{ width: 80, height: 80, objectFit: 'contain', borderRadius: 10, background: '#fff', border: '1px solid var(--p-line)' }} /> : <span className="dim">none</span>}</div><DropZone compact accept="image/*" busy={busy === 'logo'} title={p.logo ? 'Replace logo' : 'Upload logo'} onFile={(f) => void uploadAsset('logo', f)} /></div>
                <div><b>Marketing / press</b><div style={{ margin: '.5rem 0' }}><DropZone compact accept="*/*" busy={busy === 'marketing'} title="Upload a marketing file" onFile={(f) => void uploadAsset('marketing', f)} /></div></div>
              </div>
              {data!.assets.length > 0 && <table className="ptable" style={{ marginTop: '1rem' }}><thead><tr><th>File</th><th>Kind</th><th>Added</th><th></th></tr></thead><tbody>{data!.assets.map((a) => <tr key={a.id}><td><a href={a.media.url} target="_blank" rel="noreferrer">{a.media.originalName}</a></td><td>{ASSET_KINDS[a.kind] ?? a.kind}</td><td className="dim">{dateShort(a.createdAt)}</td><td><button data-tip="Deletes this file from the publisher." className="pbtn ghost xs" onClick={() => { if (confirm('Delete this asset?')) void api.del(`/admin/pod/publishers/${id}/assets/${a.id}`).then(() => reload()); }}><Trash2 size={12} /></button></td></tr>)}</tbody></table>}
            </div>
          )}
          {tab === 'history' && <div className="panel"><Events events={data!.events} /></div>}
        </div>
        <aside className="stack">
          <div className="panel"><h3>Portal logins <Help tip="People who can sign in to the publisher portal and manage this publisher's listings and files." /></h3>
            {p.members.length === 0 && <p className="dim" style={{ fontSize: '.86rem' }}>Nobody can sign in yet. Invite the contact.</p>}
            {p.members.map((m) => <div key={m.id} className="between" style={{ fontSize: '.88rem', padding: '.4rem 0', borderBottom: '1px dashed var(--p-line)' }}><span><b>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</b><div className="dim" style={{ fontSize: '.76rem' }}>{m.email} · {m.passwordSetAt ? (m.lastLoginAt ? `last in ${dateShort(m.lastLoginAt)}` : 'never signed in') : 'password not set'}</div></span><span className="row" style={{ gap: '.3rem' }}><button className="pbtn ghost xs" title="Emails this person the invitation to sign in again." onClick={() => void act('invite', { email: m.email })}><Mail size={12} /></button><button className="pbtn ghost xs" title="Copies a one-time sign-in link for this person, good for 1 hour. Send it only to them." onClick={() => void signInLink(m.id)}><Copy size={12} /></button><button className="pbtn ghost xs" onClick={() => { if (confirm(`Remove ${m.email} from this publisher?`)) void api.del(`/admin/pod/publishers/${id}/members/${m.id}`).then(() => reload()); }} aria-label="Remove" data-tip="Takes this login off the publisher. They can no longer open its portal."><Trash2 size={12} /></button></span></div>)}
            <div className="row" style={{ marginTop: '.75rem' }}><input className="inp" placeholder="email@publisher.com" value={invite} onChange={(e) => setInvite(e.target.value)} style={{ flex: 1 }} /><button className="pbtn soft sm" disabled={!invite.includes('@') || busy !== null} data-tip="Adds this email as a portal login and sends a sign-in link. They set a password on first login." onClick={() => void act('invite', { email: invite })}><UserPlus size={14} /> Invite</button></div>
          </div>
          <PayoutAccountCard path={`/admin/accounting/payout-accounts/publisher/${p.id}`} who={p.name} reveal />
          <div className="panel"><h3>Contact &amp; company</h3><dl className="spec" style={{ marginTop: '.5rem' }}><dt>Contact</dt><dd>{p.contactName ?? '—'}</dd><dt>Email</dt><dd>{p.contactEmail ? <a href={`mailto:${p.contactEmail}`}>{p.contactEmail}</a> : '—'}</dd><dt>Phone</dt><dd>{p.phone ?? '—'}</dd><dt>Address</dt><dd>{p.address ? [p.address.line1, p.address.line2, [p.address.city, p.address.region, p.address.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(', ') : '—'}</dd><dt>Printer</dt><dd>{p.printerInfo ?? '—'}</dd><dt data-tip="An older free-text note. How the publisher is really paid is in the payout details card.">Payout</dt><dd>{p.payoutMethod ? `${p.payoutMethod}${p.payoutDetails ? ` · ${p.payoutDetails}` : ''}` : '—'}</dd></dl>{p.bio && <p className="dim" style={{ fontSize: '.86rem', marginTop: '.75rem' }}>{p.bio}</p>}{p.notes && <div className="notice info" style={{ marginTop: '.75rem', fontSize: '.84rem', whiteSpace: 'pre-wrap' }}>{p.notes}</div>}</div>
          <div className="panel"><h3>Barcodes <Help tip="How many of our barcode numbers are reserved for this publisher or used on its titles." /></h3><div className="row" style={{ marginTop: '.5rem' }}>{Object.entries(data!.barcodes).length === 0 ? <span className="dim" style={{ fontSize: '.86rem' }}>None reserved.</span> : Object.entries(data!.barcodes).map(([k, n]) => <TonePill key={k} map={BARCODE_STATUS} status={k} />).map((pill, i) => <span key={i} className="row" style={{ gap: '.3rem' }}>{pill}<b className="mono">{Object.values(data!.barcodes)[i]}</b></span>)}</div><Link to={`/admin/pod/barcodes?partnerId=${p.id}`} className="pbtn ghost xs" style={{ marginTop: '.6rem' }}>Manage barcodes</Link></div>
        </aside>
      </div>
      <PublisherEditor open={editing} onClose={() => setEditing(false)} id={id} initial={toForm(p)} onSaved={() => { void reload(); }} />
      <span style={{ display: 'none' }}><Upload size={1} /></span>
    </>
  );
}
