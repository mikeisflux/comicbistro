/**
 * /apply — two doors in: publishers (a partner application
 * staff approve into a Partner with a portal login) and comic shops (a
 * Retailer application staff approve into a wholesale account).
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Store, CheckCircle2, ArrowRight, FileText, X } from 'lucide-react';
import { api } from '../../api/client';
import { useSeo } from '../../lib/seo';
import { useAuth } from '../../store/auth';
import { DropZone, errText, useLoad } from '../../components/pod/ui';

/** "40% off to start, then 45% and 50% as the order grows", from the live tiers. */
function tierSentence(tiers?: { discountBps: number }[]): string {
  if (!tiers?.length) return 'a wholesale discount that grows with the order';
  const pct = tiers.map((t) => `${Math.round(t.discountBps / 100)}%`);
  return pct.length === 1 ? `${pct[0]} off` : `${pct[0]} off to start, then ${pct.slice(1).join(' and ')} as the order grows`;
}

const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'];

export function PodApply() {
  const [params, setParams] = useSearchParams();
  const as = params.get('as') === 'retailer' ? 'retailer' : 'publisher';
  useSeo({ image: '/og-distribution.png', title: as === 'retailer' ? 'Open a Wholesale Account' : 'Apply as a Publisher', description: 'Join Comic Bistro as a publisher or a comic shop.' }, [as]);
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}>
        <div className="grain" />
        <div className="container">
          <div className="eyebrow rise"><Link to="/" style={{ textDecoration: 'none' }}>Distribution</Link> · Apply</div>
          <h1 className="display-lg rise rise-1" style={{ marginTop: '.4rem' }}>{as === 'retailer' ? 'Open a wholesale account' : 'List your titles with us'}</h1>
          <div className="seg rise rise-2" style={{ marginTop: '1.25rem', background: 'rgba(255,255,255,.08)', borderColor: 'rgba(255,255,255,.14)' }}>
            <button className={as === 'publisher' ? 'on' : ''} style={as === 'publisher' ? { background: '#fff', color: 'var(--p-ink)' } : { color: 'var(--p-text-inv-dim)' }} onClick={() => setParams({ as: 'publisher' })}><BookOpen size={14} /> I'm a publisher</button>
            <button className={as === 'retailer' ? 'on' : ''} style={as === 'retailer' ? { background: '#fff', color: 'var(--p-ink)' } : { color: 'var(--p-text-inv-dim)' }} onClick={() => setParams({ as: 'retailer' })}><Store size={14} /> I run a comic shop</button>
          </div>
        </div>
      </section>
      <section className="container" style={{ padding: '2rem 1.25rem 4rem', maxWidth: 1000 }}>
        {as === 'retailer' ? <RetailerForm /> : <PublisherForm />}
      </section>
    </div>
  );
}

/** What a manager's invitation link (?invite=…) carries: enough to fill the form in. */
interface Invite { kind: string; company: string; contactName: string | null; email: string | null; phone: string | null; website: string | null; address?: string | null; postalCode?: string | null; city: string | null; region: string | null; posSystem: string | null; invitedBy: string | null }
function useInvite(kind: 'shop' | 'publisher', apply: (i: Invite) => void): { token: string | null; invite: Invite | null } {
  const [params] = useSearchParams();
  const token = params.get('invite');
  const [invite, setInvite] = useState<Invite | null>(null);
  useEffect(() => {
    if (!token) return;
    let alive = true;
    api.get<{ invite: Invite }>(`/pod/apply/invite/${encodeURIComponent(token)}`).then((r) => { if (alive && r.invite.kind === kind) { setInvite(r.invite); apply(r.invite); } }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, kind]);
  return { token, invite };
}
function InviteNote({ invite }: { invite: Invite | null }) {
  if (!invite) return null;
  return <div className="panel accent rise" style={{ marginBottom: '1rem' }} data-testid="invite-note"><b>Welcome, {invite.company}.</b> <span className="dim">{invite.invitedBy ? `${invite.invitedBy} invited you, so we` : 'We'} filled in what we already have. Check it, add the rest, and send it in.</span></div>;
}

function Done({ title, body, cta }: { title: string; body: string; cta?: { to: string; label: string } }) {
  return (
    <div className="panel rise" style={{ textAlign: 'center', padding: '3rem 2rem' }}>
      <CheckCircle2 size={44} style={{ color: 'var(--p-green)' }} />
      <h2 className="display-md" style={{ marginTop: '.75rem' }}>{title}</h2>
      <p className="dim" style={{ maxWidth: '50ch', margin: '.5rem auto 1.5rem' }}>{body}</p>
      {cta && <Link to={cta.to} className="pbtn primary">{cta.label} <ArrowRight size={16} /></Link>}
    </div>
  );
}

function PublisherForm() {
  const { user } = useAuth();
  const [f, setF] = useState({ name: '', contactName: user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() : '', contactEmail: user?.email ?? '', website: '', titles: '', finishedIssues: '', sampleUrl: '', salesHistory: '', message: '', fulfillment: 'PRINTED_BY_US' });
  const { data: landing } = useLoad<{ settings: { listingFeeCents?: number; minMsrpCents?: number } }>('/pod');
  const minPrice = '$' + ((landing?.settings.minMsrpCents ?? 999) / 100).toFixed(2);
  const fee = landing?.settings.listingFeeCents ?? 15000;
  const feeText = `$${(fee / 100).toFixed(fee % 100 ? 2 : 0)}`;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const { token: inviteToken, invite } = useInvite('publisher', (i) => setF((x) => ({ ...x, name: x.name || i.company, contactName: x.contactName || i.contactName || '', contactEmail: x.contactEmail || i.email || '', website: x.website || i.website || '' })));
  // The comic for the jury goes up as soon as it is chosen (in parts when it is large), ahead of the form.
  const [sample, setSample] = useState<{ id: string; name: string; size: number; pages: number | null } | null>(null);
  const [upPct, setUpPct] = useState<number | null>(null);
  const [upErr, setUpErr] = useState<string | null>(null);
  const uploadSample = async (file: File) => {
    setUpErr(null);
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { setUpErr('That is not a PDF. Export the comic as a PDF and upload that.'); return; }
    if (file.size > 400 * 1024 * 1024) { setUpErr(`That file is ${Math.round(file.size / 1024 / 1024)} MB. The most we can take is 400 MB: export a smaller PDF (screen quality is fine for judging) or give us a link instead.`); return; }
    const form = new FormData(); form.append('file', file);
    setUpPct(0); setSample(null);
    try { setSample(await api.postForm<{ id: string; name: string; size: number; pages: number | null }>('/pod/apply/sample', form, setUpPct)); }
    catch (x) { setUpErr(errText(x)); }
    finally { setUpPct(null); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (upPct !== null) { setErr('Your PDF is still uploading. Give it a moment, then send the application.'); return; }
    if (!sample && f.sampleUrl.trim().length < 4) { setErr('Upload a PDF of one of your comics, or give us a link where we can read it.'); return; }
    setBusy(true);
    try { await api.post('/pod/apply/publisher', { ...f, finishedIssues: Number(f.finishedIssues), sampleFileId: sample?.id ?? null, sampleFileName: sample?.name ?? null, sampleFilePages: sample?.pages ?? null, invite: inviteToken }); setDone(true); } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  if (done) return <Done title="Application received" body="Our catalog is juried: the review team reads every application and not every title is accepted. We reply within two business days either way. If you're accepted you get a portal login by email." cta={{ to: '/catalog', label: 'Browse the catalog meanwhile' }} />;
  return (
    <>
    <InviteNote invite={invite} />
    <form onSubmit={submit} className="split wide-left">
      <div className="panel rise stack" style={{ gap: '1rem' }}>
        <div><h2 className="display-md">About your imprint</h2><p className="dim tight" style={{ fontSize: '.9rem' }}>Tell us who you are and show us the work. Applying is free and nothing here is binding.</p></div>
        <div className="notice info" data-testid="juried-note"><div><b>This is a juried catalog.</b> Not every application is approved. We look for titles with two or three issues already finished and production quality that holds up next to the mainstream books on a shop's shelf. We would rather carry fewer books we can stand behind than list everything sent to us. Every book in the catalog carries a cover price of at least {minPrice}.</div></div>
        <div className="form-grid">
          <div className="field span-2"><label>Publisher / imprint name</label><input required value={f.name} onChange={set('name')} placeholder="Midnight Press" /></div>
          <div className="field"><label>Your name</label><input required value={f.contactName} onChange={set('contactName')} /></div>
          <div className="field"><label>Email</label><input required type="email" value={f.contactEmail} onChange={set('contactEmail')} /></div>
          <div className="field span-2"><label>Website or social</label><input value={f.website} onChange={set('website')} placeholder="https://" /></div>
          <div className="field span-2"><label>Titles you'd list first</label><textarea rows={3} value={f.titles} onChange={set('titles')} placeholder="Series, issue numbers, formats, roughly how many a month" /></div>
          <div className="field"><label>Finished issues of this title</label><input required type="number" min="0" max="999" value={f.finishedIssues} onChange={set('finishedIssues')} placeholder="3" aria-label="Finished issues" /><span className="dim" style={{ fontSize: '.78rem' }}>Complete and ready to print. We look for 2 to 3.</span></div>
          <div className="field"><label>Link to read the work {sample ? <span className="dim">optional</span> : null}</label><input value={f.sampleUrl} onChange={set('sampleUrl')} placeholder="Dropbox, Drive, your site…" aria-label="Link to read the work" /><span className="dim" style={{ fontSize: '.78rem' }}>Full issues if you can. The jury reads them.</span></div>
          <div className="field span-2" data-testid="sample-upload"><label>A comic for the jury (PDF)</label>
            {sample
              ? <div className="notice good" data-testid="sample-done" style={{ alignItems: 'center' }}><FileText size={18} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ wordBreak: 'break-all' }}>{sample.name}</b><div className="dim" style={{ fontSize: '.8rem' }}>{(sample.size / 1024 / 1024).toFixed(1)} MB{sample.pages ? ` · ${sample.pages} pages` : ''} · uploaded</div></div><button type="button" className="pbtn xs" onClick={() => setSample(null)}><X size={12} /> Remove</button></div>
              : upPct !== null
                ? <div className="notice info" data-testid="sample-progress"><div style={{ flex: 1 }}><b>Uploading… {upPct}%</b><div style={{ height: 8, borderRadius: 4, background: 'rgba(0,0,0,.12)', marginTop: '.4rem', overflow: 'hidden' }}><div style={{ width: `${upPct}%`, height: '100%', background: 'var(--p-violet)', transition: 'width .3s' }} /></div><div className="dim" style={{ fontSize: '.8rem', marginTop: '.3rem' }}>Keep this page open. A large file is sent in pieces, so a brief drop in your connection will not lose it.</div></div></div>
                : <DropZone accept="application/pdf,.pdf" title="Upload a PDF of one of the comics you plan to submit" hint="A full issue, cover included. Up to 400 MB; screen quality is fine for judging." onFile={(file) => void uploadSample(file)} />}
            {upErr && <div className="notice bad" style={{ marginTop: '.5rem' }}>{upErr}</div>}
            <span className="dim" style={{ fontSize: '.78rem' }}>Only our review team sees it. Upload a PDF, give a link, or both.</span>
          </div>
          <div className="field span-2"><label>Past sales or crowdfunding <span className="dim">optional</span></label><textarea rows={2} value={f.salesHistory} onChange={set('salesHistory')} placeholder="Campaign links and totals, print runs sold, shops that already carry you" /></div>
          <div className="field span-2"><label>How would you fulfill?</label>
            <div className="seg">
              {[['PRINTED_BY_US', 'You print & ship for me'], ['PARTNER_SHIPS', 'I ship from my own stock'], ['BOTH', 'Some of each']].map(([k, l]) => <button type="button" key={k} className={f.fulfillment === k ? 'on' : ''} onClick={() => setF((x) => ({ ...x, fulfillment: k! }))}>{l}</button>)}
            </div>
          </div>
          <div className="field span-2"><label>Anything else</label><textarea rows={3} value={f.message} onChange={set('message')} /></div>
        </div>
        {err && <div className="notice bad">{err}</div>}
        <div className="row"><button className="pbtn glow" disabled={busy}>{busy ? 'Sending…' : 'Send my application'}</button><span className="dim" style={{ fontSize: '.82rem' }}>Already approved? <Link to="/login?redirect=/publisher">Sign in to the publisher portal</Link></span></div>
        <p className="dim" style={{ fontSize: '.82rem', margin: '.75rem 0 0' }}>By applying you agree to our <Link to="/terms">Terms of Service</Link> and <Link to="/privacy">Privacy Policy</Link>.</p>
      </div>
      <aside className="stack rise rise-1">
        <div className="panel accent"><h3>What happens next</h3><ol style={{ margin: '.5rem 0 0', paddingLeft: '1.1rem', color: 'var(--p-text-dim)', fontSize: '.92rem', display: 'grid', gap: '.4rem' }}><li>Our review team reads the work and replies by email. Not every title is accepted.</li><li>If you're accepted, you get a portal login and list your first title.</li><li>Each listing is reviewed; PDFs are preflighted on upload.</li><li>Once a series is approved, you pay its one-time {feeText} listing fee.</li><li>Paid series go into the next catalog.</li></ol></div>
        {fee > 0 && <div className="panel" data-testid="fee-panel"><h3>The listing fee</h3><p className="dim tight" style={{ fontSize: '.92rem' }}><b>{feeText} per series, once.</b> It covers every issue and every cover of that series. You pay it only after we approve the series, never to apply, and it is not refundable once the series is listed.</p></div>}
        <div className="panel"><h3>What you'll need</h3><ul style={{ margin: '.5rem 0 0', paddingLeft: '1.1rem', color: 'var(--p-text-dim)', fontSize: '.92rem', display: 'grid', gap: '.4rem' }}><li>Cover image (JPG/PNG) for the catalog</li><li>Cover and interior PDFs with 0.125" bleed</li><li>Cover price ({minPrice} minimum), page count, trim size</li><li>A UPC if you have one (we can work without)</li></ul><div className="row" style={{ marginTop: '.75rem', gap: '.4rem' }}><Link to="/file-prep" className="pbtn soft sm">File prep guide</Link><Link to="/file-check" className="pbtn soft sm">Check a PDF</Link></div></div>
      </aside>
    </form>
    </>
  );
}

const POS_CHOICES: [string, string][] = [
  ['manage_comics', 'Manage Comics'], ['comichub', 'ComicHub'], ['comic_shop_assistant', 'Comic Shop Assistant'],
  ['lightspeed', 'Lightspeed Retail'], ['shopify_pos', 'Shopify POS'], ['rmh', 'Retail Management Hero (RMH)'], ['other', 'Something else, or none'],
];

function RetailerForm() {
  const { data: landing } = useLoad<{ settings: { tiers: { name: string; discountBps: number }[] } }>('/pod');
  const { user } = useAuth();
  const [f, setF] = useState({ name: '', contactName: user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() : '', contactEmail: user?.email ?? '', phone: '', website: '', storeHours: '', storefrontUrl: '', line1: '', line2: '', city: '', region: '', postalCode: '', resaleCertNumber: '', resaleCertState: '', message: '' });
  const [storefront, setStorefront] = useState(false);
  const [pos, setPos] = useState('');
  const [posOther, setPosOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const { token: inviteToken, invite } = useInvite('shop', (i) => setF((x) => ({ ...x, name: x.name || i.company, contactName: x.contactName || i.contactName || '', contactEmail: x.contactEmail || i.email || '', phone: x.phone || i.phone || '', website: x.website || i.website || '', line1: x.line1 || i.address || '', postalCode: x.postalCode || i.postalCode || '', city: x.city || i.city || '', region: x.region || (i.region && i.region.length === 2 ? i.region.toUpperCase() : '') })));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api.post('/pod/apply/retailer', { storefront, storeHours: f.storeHours, storefrontUrl: f.storefrontUrl, name: f.name, contactName: f.contactName, contactEmail: f.contactEmail, phone: f.phone, website: f.website, address: { line1: f.line1, line2: f.line2, city: f.city, region: f.region, postalCode: f.postalCode, country: 'US' }, resaleCertNumber: f.resaleCertNumber, resaleCertState: f.resaleCertState, message: f.message, posSystem: pos || null, posSystemOther: pos === 'other' ? posOther : '', invite: inviteToken });
      setDone(true);
    } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  if (done) return <Done title="Application received" body="We check shop applications within two business days, including that the shop is a physical store. Once you're approved you get a sign-in link by email and the current catalog opens to you at wholesale." cta={{ to: '/catalog', label: 'See the catalog' }} />;
  return (
    <>
    <InviteNote invite={invite} />
    <form onSubmit={submit} className="split wide-left">
      <div className="panel rise stack" style={{ gap: '1rem' }}>
        <div><h2 className="display-md">About your shop</h2><p className="dim tight" style={{ fontSize: '.9rem' }}>Where books ship, who to talk to, and your resale certificate if you have it handy.</p></div>
        <div className="notice info" data-testid="retailer-note"><div><b>Free to join, for physical shops.</b> There is no fee to open or keep a wholesale account. Accounts are for brick-and-mortar stores with a storefront open to the public; we check every application before approving it.</div></div>
        <div className="form-grid">
          <div className="field span-2"><label>Shop name</label><input required value={f.name} onChange={set('name')} placeholder="Fourth Wall Comics" /></div>
          <div className="field"><label>Your name</label><input required value={f.contactName} onChange={set('contactName')} /></div>
          <div className="field"><label>Email</label><input required type="email" value={f.contactEmail} onChange={set('contactEmail')} /></div>
          <div className="field"><label>Phone</label><input value={f.phone} onChange={set('phone')} /></div>
          <div className="field"><label>Website or social</label><input value={f.website} onChange={set('website')} placeholder="https://" /></div>
          <div className="field span-2"><label>Store address</label><input required value={f.line1} onChange={set('line1')} placeholder="Street address of the shop" /></div>
          <div className="field span-2"><input value={f.line2} onChange={set('line2')} placeholder="Suite, unit (optional)" aria-label="Address line 2" /></div>
          <div className="field"><label>City</label><input required value={f.city} onChange={set('city')} /></div>
          <div className="field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '.6rem' }}>
            <div className="field"><label>State</label><select required value={f.region} onChange={set('region')}><option value="">—</option>{US_STATES.map((s) => <option key={s}>{s}</option>)}</select></div>
            <div className="field"><label>ZIP</label><input required value={f.postalCode} onChange={set('postalCode')} /></div>
          </div>
          <div className="field"><label>Store hours <span className="dim">optional</span></label><input value={f.storeHours} onChange={set('storeHours')} placeholder="Tue–Sat 11–7" /></div>
          <div className="field"><label>Google Maps or store listing <span className="dim">optional</span></label><input value={f.storefrontUrl} onChange={set('storefrontUrl')} placeholder="A link that shows the storefront" /></div>
          <div className="field span-2"><label style={{ display: 'flex', gap: '.55rem', alignItems: 'flex-start', fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}><input type="checkbox" required checked={storefront} onChange={(e) => setStorefront(e.target.checked)} style={{ width: 'auto', marginTop: '.2rem' }} data-testid="storefront-check" /><span>I run a brick-and-mortar store, open to the public, at the address above. (Online-only, convention-only and home-based sellers are not eligible.)</span></label></div>
          <div className="field span-2" data-testid="pos-question"><label>What point of sale does your shop run?</label>
            <select required value={pos} onChange={(e) => setPos(e.target.value)} aria-label="Point of sale system">
              <option value="">Pick one…</option>
              {POS_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {pos === 'other' && <input style={{ marginTop: '.4rem' }} value={posOther} onChange={(e) => setPosOther(e.target.value)} maxLength={120} placeholder="Its name (Square, Clover, pen and paper…)" aria-label="Name of your point of sale" />}
            <span className="dim" style={{ fontSize: '.78rem' }}>{pos === 'lightspeed' || pos === 'shopify_pos' ? 'Good news: this one connects live. Titles you order appear in your register and your box receives itself into stock.' : pos === 'manage_comics' ? 'We hand you each invoice in the Diamond layout Manage Comics imports. If your register underneath is Lightspeed or Shopify, that can connect live too.' : pos && pos !== 'other' ? 'We hand you each invoice in the layout this system imports, so there is nothing to retype.' : 'So your invoices arrive in a form your register takes. It also tells us which systems to connect next.'} <Link to="/pos">How it plugs in</Link>.</span>
          </div>
          <div className="field"><label>Resale certificate # <span className="dim">optional</span></label><input value={f.resaleCertNumber} onChange={set('resaleCertNumber')} /></div>
          <div className="field"><label>Certificate state</label><select value={f.resaleCertState} onChange={set('resaleCertState')}><option value="">—</option>{US_STATES.map((s) => <option key={s}>{s}</option>)}</select></div>
          <div className="field span-2"><label>Anything else</label><textarea rows={3} value={f.message} onChange={set('message')} placeholder="How many indie titles you rack a month, what your customers ask for…" /></div>
        </div>
        {err && <div className="notice bad">{err}</div>}
        <div className="row"><button className="pbtn hot" disabled={busy}>{busy ? 'Sending…' : 'Apply for a wholesale account'}</button><span className="dim" style={{ fontSize: '.82rem' }}>Already approved? <Link to="/login?redirect=/retailer">Sign in to order</Link></span></div>
        <p className="dim" style={{ fontSize: '.82rem', margin: '.75rem 0 0' }}>By applying you agree to our <Link to="/terms">Terms of Service</Link> and <Link to="/privacy">Privacy Policy</Link>.</p>
      </div>
      <aside className="stack rise rise-1">
        <div className="panel accent"><h3>How ordering works</h3><ol style={{ margin: '.5rem 0 0', paddingLeft: '1.1rem', color: 'var(--p-text-dim)', fontSize: '.92rem', display: 'grid', gap: '.4rem' }}><li>We check that you are a physical shop and approve the account. It costs nothing.</li><li>A new catalog opens each quarter.</li><li>Order online, or download the sheet and upload it back.</li><li>Change anything until the final order cutoff.</li><li>One shipment lands for the in-store date; shipping billed at cost.</li></ol></div>
        <div className="panel"><h3>Discounts</h3><p className="dim tight" style={{ fontSize: '.92rem' }}>Set by the order's total at cover price: {tierSentence(landing?.settings.tiers)}. Every title in the order gets the same discount.</p></div>
      </aside>
    </form>
    </>
  );
}
