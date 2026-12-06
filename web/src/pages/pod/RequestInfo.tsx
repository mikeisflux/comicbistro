/**
 * /info — "tell me more" for a comic shop or a publisher that is not ready to apply.
 * The request lands in the managers' CRM as a hot contact; a person writes back.
 */
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, BookOpen, CheckCircle2, Store } from 'lucide-react';
import { api } from '../../api/client';
import { useSeo } from '../../lib/seo';
import { errText } from '../../components/pod/ui';

const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
const BLANK = { company: '', contactName: '', email: '', phone: '', website: '', city: '', region: '', message: '', hp: '' };

export function RequestInfo() {
  const [params, setParams] = useSearchParams();
  const as = params.get('as') === 'publisher' ? 'publisher' : 'retailer';
  const shop = as === 'retailer';
  useSeo({ image: '/og-distribution.png', title: shop ? 'Information for Comic Shops' : 'Information for Publishers', description: 'Ask Comic Bistro for more information. A person writes back.' }, [as]);
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.post('/pod/request-info', { as, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || (k === 'hp' ? '' : null)])), company: f.company.trim(), contactName: f.contactName.trim(), email: f.email.trim() }); setDone(true); }
    catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  const tab = (on: boolean) => (on ? { background: '#fff', color: 'var(--p-ink)' } : { color: 'var(--p-text-inv-dim)' });
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}>
        <div className="grain" />
        <div className="container">
          <div className="eyebrow rise"><Link to="/" style={{ textDecoration: 'none' }}>Distribution</Link> · More information</div>
          <h1 className="display-lg rise rise-1" style={{ marginTop: '.4rem' }}>{shop ? 'Stocking independent comics, explained' : 'Getting your books into comic shops, explained'}</h1>
          <p className="rise rise-2" style={{ color: 'var(--p-text-inv-dim)', maxWidth: '60ch', marginTop: '.6rem' }}>Not ready to apply? Tell us who you are and what you want to know. A person on our team writes back, usually within one business day.</p>
          <div className="seg rise rise-2" style={{ marginTop: '1.25rem', background: 'rgba(255,255,255,.08)', borderColor: 'rgba(255,255,255,.14)' }}>
            <button type="button" className={shop ? 'on' : ''} style={tab(shop)} onClick={() => setParams({ as: 'retailer' })} data-testid="info-shop"><Store size={14} /> I run a comic shop</button>
            <button type="button" className={!shop ? 'on' : ''} style={tab(!shop)} onClick={() => setParams({ as: 'publisher' })} data-testid="info-publisher"><BookOpen size={14} /> I publish comics</button>
          </div>
        </div>
      </section>
      <section className="container" style={{ padding: '2rem 1.25rem 4rem', maxWidth: 820 }}>
        {done ? (
          <div className="panel rise" style={{ textAlign: 'center', padding: '3rem 2rem' }} data-testid="info-done">
            <CheckCircle2 size={44} style={{ color: 'var(--p-green)' }} />
            <h2 className="display-md" style={{ marginTop: '.75rem' }}>Got it. We will be in touch.</h2>
            <p className="dim" style={{ maxWidth: '50ch', margin: '.5rem auto 1.5rem' }}>Someone from our team will write to {f.email.trim()} with the details{shop ? ', including wholesale terms and how ordering works' : ', including how listing, printing and payouts work'}.</p>
            <Link to={shop ? '/retailers' : '/publishers'} className="pbtn primary">{shop ? 'Read the wholesale terms' : 'See how it works'} <ArrowRight size={16} /></Link>
          </div>
        ) : (
          <form onSubmit={submit} className="panel rise stack" style={{ gap: '1rem' }} data-testid="info-form">
            <div><h2 className="display-md">{shop ? 'About your shop' : 'About your imprint'}</h2><p className="dim tight" style={{ fontSize: '.9rem' }}>This is not an application and nothing here is binding.</p></div>
            <div className="form-grid">
              <div className="field span-2"><label>{shop ? 'Shop name' : 'Publisher / imprint name'}</label><input required maxLength={160} value={f.company} onChange={set('company')} data-testid="info-company" /></div>
              <div className="field"><label>Your name</label><input required maxLength={120} value={f.contactName} onChange={set('contactName')} data-testid="info-name" /></div>
              <div className="field"><label>Email</label><input required type="email" maxLength={200} value={f.email} onChange={set('email')} data-testid="info-email" /></div>
              <div className="field"><label>Phone <span className="dim">optional</span></label><input maxLength={40} value={f.phone} onChange={set('phone')} /></div>
              <div className="field"><label>Website <span className="dim">optional</span></label><input maxLength={300} value={f.website} onChange={set('website')} /></div>
              <div className="field"><label>City <span className="dim">optional</span></label><input maxLength={100} value={f.city} onChange={set('city')} /></div>
              <div className="field"><label>State <span className="dim">optional</span></label><select value={f.region} onChange={set('region')}><option value="">Choose…</option>{US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
              <div className="field span-2"><label>What would you like to know? <span className="dim">optional</span></label><textarea rows={4} maxLength={2000} value={f.message} onChange={set('message')} placeholder={shop ? 'Discounts, minimums, returns, how it works with your register…' : 'Listing fees, printing, what shops pay, when you get paid…'} data-testid="info-message" /></div>
              <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, overflow: 'hidden' }}><label>Leave this empty<input tabIndex={-1} autoComplete="off" value={f.hp} onChange={set('hp')} /></label></div>
            </div>
            {err && <div className="notice bad" role="alert">{err}</div>}
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '.8rem' }}>
              <span className="dim" style={{ fontSize: '.85rem' }}>Ready now? <Link to={`/apply?as=${as}`}>{shop ? 'Open a wholesale account' : 'Apply as a publisher'}</Link></span>
              <button className="pbtn hot" disabled={busy} data-testid="info-send">{busy ? 'Sending…' : 'Send me the details'}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
