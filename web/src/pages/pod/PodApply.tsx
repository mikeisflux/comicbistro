/**
 * /apply — two doors in: publishers (a partner application
 * staff approve into a Partner with a portal login) and comic shops (a
 * Retailer application staff approve into a wholesale account).
 */
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Store, CheckCircle2, ArrowRight } from 'lucide-react';
import { api } from '../../api/client';
import { useSeo } from '../../lib/seo';
import { useAuth } from '../../store/auth';
import { errText, useLoad } from '../../components/pod/ui';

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
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.post('/pod/apply/publisher', { ...f, finishedIssues: Number(f.finishedIssues) }); setDone(true); } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  if (done) return <Done title="Application received" body="Our catalog is juried: the review team reads every application and not every title is accepted. We reply within two business days either way. If you're accepted you get a portal login by email." cta={{ to: '/catalog', label: 'Browse the catalog meanwhile' }} />;
  return (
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
          <div className="field"><label>Link to read the work</label><input required value={f.sampleUrl} onChange={set('sampleUrl')} placeholder="Dropbox, Drive, your site…" aria-label="Link to read the work" /><span className="dim" style={{ fontSize: '.78rem' }}>Full issues if you can. The jury reads them.</span></div>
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
  );
}

function RetailerForm() {
  const { data: landing } = useLoad<{ settings: { tiers: { name: string; discountBps: number }[] } }>('/pod');
  const { user } = useAuth();
  const [f, setF] = useState({ name: '', contactName: user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() : '', contactEmail: user?.email ?? '', phone: '', website: '', storeHours: '', storefrontUrl: '', line1: '', line2: '', city: '', region: '', postalCode: '', resaleCertNumber: '', resaleCertState: '', message: '' });
  const [storefront, setStorefront] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api.post('/pod/apply/retailer', { storefront, storeHours: f.storeHours, storefrontUrl: f.storefrontUrl, name: f.name, contactName: f.contactName, contactEmail: f.contactEmail, phone: f.phone, website: f.website, address: { line1: f.line1, line2: f.line2, city: f.city, region: f.region, postalCode: f.postalCode, country: 'US' }, resaleCertNumber: f.resaleCertNumber, resaleCertState: f.resaleCertState, message: f.message });
      setDone(true);
    } catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  if (done) return <Done title="Application received" body="We check shop applications within two business days, including that the shop is a physical store. Once you're approved you get a sign-in link by email and the current catalog opens to you at wholesale." cta={{ to: '/catalog', label: 'See the catalog' }} />;
  return (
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
  );
}
