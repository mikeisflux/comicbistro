/**
 * / — the front door. Publishers list books,
 * comic shops order them at wholesale, we print and ship each cycle.
 */
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Store, Sparkles, Printer, Truck, HandCoins, FileCheck, Calendar, ShieldCheck, LogIn, Plug } from 'lucide-react';
import { useSeo } from '../../lib/seo';
import { useAuth } from '../../store/auth';
import { isPodStaff } from '../../lib/view-as';
import { money, pct, type PublicSettings } from '../../lib/pod';
import { CoverCard, Countdown, CycleTimeline, Pill, TierLadder, useLoad } from '../../components/pod/ui';

interface Landing {
  settings: PublicSettings;
  cycle: { id: string; slug: string; name: string; catalogDate: string; focDate: string; inStoreDate: string; orderingOpen: boolean } | null;
  nextCycle: { id: string; name: string; catalogDate: string; focDate: string; inStoreDate: string } | null;
  stats: { live: number; publishers: number; retailers: number };
  featured: { listingId: string; catalogKey: string; title: string; issueNumber: string | null; publisher: string; msrpCents: number; coverImageUrl: string | null }[];
}

export function PrintOnDemand({ section }: { section?: 'publishers' | 'retailers' } = {}) {
  useEffect(() => { if (section) document.getElementById(section)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [section]);
  useSeo({ title: section === 'publishers' ? 'For publishers' : section === 'retailers' ? 'For comic shops' : 'Comic Bistro — Independent comics, served to every shop', fullTitle: true, description: 'List your comics with Comic Bistro, sell them to comic shops at wholesale, and let us print and ship every order. Quarterly catalog, no minimums, no inventory.', image: '/og-distribution.png' });
  const { data, error } = useLoad<Landing>('/pod');
  const { user } = useAuth();
  const staff = isPodStaff(user);
  const s = data?.settings;
  const cycle = data?.cycle;
  const featured = data?.featured ?? [];
  const marquee = featured.length ? [...featured, ...featured] : [];

  return (
    <div className="pod">
      {error && <div className="container" style={{ padding: '1rem 1.25rem 0' }}><div className="notice bad">This page could not load right now ({error}). Please try again in a moment.</div></div>}
      {/* ---------------------------------------------------------------- Hero */}
      <section className="hero-dark hero-pod">
        <div className="grain" />
        <img className="hero-mascot" src="/brand/mascot.webp" alt="The Comic Bistro bee" width={665} height={824} />
        <div className="container">
          <div className="hero-grid">
            <div>
              <div className="eyebrow rise">Comic Bistro · for publishers &amp; comic shops</div>
              <h1 className="display-xl rise rise-1" style={{ marginTop: '.75rem' }}>
                Your comics,<br /><span className="grad-text">in every shop,</span><br />printed one at a time.
              </h1>
              <p className="lead rise rise-2" style={{ marginTop: '1.25rem' }}>{s?.intro ?? 'List your comics with us, sell them to comic shops at wholesale, and let us print and ship every order. No minimums, no inventory, one quarterly catalog.'}</p>
              <div className="row rise rise-3" style={{ marginTop: '1.75rem', gap: '.75rem' }}>
                <Link to={user?.partner ? '/publisher' : '/apply?as=publisher'} className="pbtn glow"><BookOpen size={18} /> {user?.partner ? 'Open my publisher portal' : 'List your titles'}</Link>
                <Link to={user?.retailer?.status === 'ACTIVE' ? '/retailer' : '/apply?as=retailer'} className="pbtn ghost"><Store size={18} /> {user?.retailer?.status === 'ACTIVE' ? 'Order wholesale' : 'Open a wholesale account'}</Link>
                <Link to="/catalog" className="pbtn ghost" style={{ border: 0 }}>Browse the catalog <ArrowRight size={16} /></Link>
              </div>
              <div className="stat-strip rise rise-4">
                <div className="st"><b className="mono">{data ? data.stats.live : '—'}</b><span>Titles live</span></div>
                <div className="st"><b className="mono">{data ? data.stats.publishers : '—'}</b><span>Publishers</span></div>
                <div className="st"><b className="mono">{data ? data.stats.retailers : '—'}</b><span>Comic shops</span></div>
                {s && <div className="st"><b className="mono">{pct(s.tiers[s.tiers.length - 1]?.discountBps ?? 5000)}</b><span>Top wholesale discount</span></div>}
              </div>
            </div>
            <div className="rise rise-2">
            <div className="glass" style={{ padding: '1.5rem' }}>
              {cycle ? (
                <>
                  <div className="between" style={{ marginBottom: '.5rem' }}>
                    <div><div className="eyebrow">Current catalog</div><div className="display-md" style={{ marginTop: '.2rem' }}>{cycle.name}</div></div>
                    {cycle.orderingOpen ? <Pill tone="green" live>Ordering open</Pill> : <Pill tone="amber">FOC passed</Pill>}
                  </div>
                  <CycleTimeline catalogDate={cycle.catalogDate} focDate={cycle.focDate} inStoreDate={cycle.inStoreDate} compact />
                  {cycle.orderingOpen && <div style={{ marginTop: '1.25rem' }}><Countdown to={cycle.focDate} label="Final order cutoff in" /></div>}
                  <div className="row" style={{ marginTop: '1.25rem' }}>
                    <Link to={`/catalog?cycle=${cycle.slug}`} className="pbtn primary sm" style={{ background: '#fff', color: 'var(--p-ink)' }}>See what's in it <ArrowRight size={14} /></Link>
                  </div>
                </>
              ) : data?.nextCycle ? (
                <>
                  <div className="eyebrow">Next catalog</div>
                  <div className="display-md" style={{ marginTop: '.2rem' }}>{data.nextCycle.name}</div>
                  <p className="dim" style={{ margin: '.5rem 0 1rem' }}>Open to publishers now. Shops order from the catalog date until final order cutoff.</p>
                  <CycleTimeline catalogDate={data.nextCycle.catalogDate} focDate={data.nextCycle.focDate} inStoreDate={data.nextCycle.inStoreDate} compact />
                </>
              ) : (
                <>
                  <div className="eyebrow">How a cycle runs</div>
                  <div className="display-md" style={{ marginTop: '.2rem' }}>Catalog → FOC → in store</div>
                  <p className="dim" style={{ margin: '.5rem 0 0' }}>Publishers list by the catalog date, shops order until the final order cutoff, books print and ship for the in-store date. The first cycle is being set up now.</p>
                </>
              )}
            </div>
            <div className="grid cols-2" style={{ marginTop: '1rem', gap: '.75rem' }}>
              <Link to={user?.partner || staff ? '/publisher' : '/login?redirect=/publisher'} className="pbtn glow" style={{ justifyContent: 'center' }} data-testid="publisher-login"><LogIn size={16} /> {user?.partner ? 'Open publisher portal' : staff ? 'View the publisher portal' : 'Publisher login'}</Link>
              <Link to={user?.retailer?.status === 'ACTIVE' || staff ? '/retailer' : '/login?redirect=/retailer'} className="pbtn hot" style={{ justifyContent: 'center' }} data-testid="retailer-login"><LogIn size={16} /> {user?.retailer?.status === 'ACTIVE' ? 'Open wholesale ordering' : staff ? 'View the retailer portal' : 'Retailer login'}</Link>
            </div>
            <p className="dim" style={{ fontSize: '.8rem', textAlign: 'center', margin: '.6rem 0 0' }}>New here? <Link to="/apply?as=publisher" style={{ color: '#fff' }}>Apply as a publisher</Link> · <Link to="/apply?as=retailer" style={{ color: '#fff' }}>Open a wholesale account</Link></p>
            </div>
          </div>
        </div>
        {marquee.length > 0 && (
          <div className="marquee" style={{ marginTop: '3.5rem' }} aria-hidden="true">
            <div className="marquee-track">
              {marquee.map((f, i) => (
                <CoverCard key={`${f.listingId}-${i}`} to={`/catalog/${f.catalogKey}`} url={f.coverImageUrl} title={f.title} sub={f.publisher} price={money(f.msrpCents)} />
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ----------------------------------------------------------- Two doors */}
      <section className="section container" id="publishers">
        <div className="two-doors">
          <Link to={user?.partner ? '/publisher' : '/apply?as=publisher'} className="door pub rise">
            <BookOpen className="big-ic" size={40} />
            <div className="eyebrow" style={{ color: 'var(--p-cyan)' }}>Publishers &amp; creators</div>
            <h3>List once. Sell to every shop.</h3>
            <p>Set your cover price, upload the print files, pick a catalog. We take wholesale orders from comic shops, print to the exact count, ship, and pay you out each cycle.</p>
            <ul>
              <li>A juried catalog: we look for 2 to 3 finished issues and mainstream-quality work</li>
              <li>No print minimums, no inventory, no fulfillment</li>
              <li>One flat {s ? pct(s.commissionBps) : '15%'} commission on wholesale, whether we print or you ship</li>
              <li>Automatic preflight on every PDF before it reaches the press</li>
              <li>A statement every cycle: units, wholesale, printing, your payout</li>
            </ul>
            <span className="pbtn glow" style={{ alignSelf: 'flex-start', marginTop: '.5rem' }}>{user?.partner ? 'Open the publisher portal' : 'Apply as a publisher'} <ArrowRight size={16} /></span>
          </Link>
          <Link to={user?.retailer?.status === 'ACTIVE' ? '/retailer' : '/apply?as=retailer'} className="door shop rise rise-1">
            <Store className="big-ic" size={40} />
            <div className="eyebrow" style={{ color: 'var(--p-magenta)' }}>Comic shops</div>
            <h3>Indie books at real wholesale.</h3>
            <p>One catalog a quarter, one order, one shipment. Order what your racks need; the discount climbs with the size of the order, up to {s ? pct(s.tiers[s.tiers.length - 1]?.discountBps ?? 5000) : '50%'} off cover.</p>
            <ul>
              <li>Free to join, for brick-and-mortar comic shops</li>
              <li>Tiered discounts on every order, no account minimum</li>
              <li>Change your order freely until final order cutoff</li>
              <li>Download the catalog as a spreadsheet, upload it back as your order</li>
              <li>Retailer incentive covers earned automatically</li>
            </ul>
            <span className="pbtn hot" style={{ alignSelf: 'flex-start', marginTop: '.5rem' }}>{user?.retailer?.status === 'ACTIVE' ? 'Order wholesale' : 'Open a wholesale account'} <ArrowRight size={16} /></span>
          </Link>
        </div>
      </section>

      {/* ---------------------------------------------------------- How it works */}
      <section className="section" style={{ background: 'var(--p-paper)' }}>
        <div className="container">
          <div className="section-head">
            <div><div className="eyebrow">How it works</div><h2 className="display-lg">One cycle, start to finish</h2></div>
            <p className="lead" style={{ maxWidth: '38ch' }}>Every quarter runs on the same three dates: catalog, final order cutoff, in store.</p>
          </div>
          <div className="howit">
            <div className="hs rise"><Calendar size={20} style={{ color: 'var(--p-violet)' }} /><b>Publishers list by the catalog date</b><span>Title, cover, price, print files. We review every listing and run the PDFs through preflight.</span></div>
            <div className="hs rise rise-1"><Store size={20} style={{ color: 'var(--p-violet)' }} /><b>Shops order until FOC</b><span>The catalog opens to retailers at wholesale. Orders can change right up to the final order cutoff.</span></div>
            <div className="hs rise rise-2"><Printer size={20} style={{ color: 'var(--p-violet)' }} /><b>We print the exact count</b><span>At FOC every title becomes a production run. Publisher-shipped titles get a purchase order instead.</span></div>
            <div className="hs rise rise-3"><Truck size={20} style={{ color: 'var(--p-violet)' }} /><b>Books land for the in-store date</b><span>Each shop gets one shipment. Publishers get a statement and a payout for the cycle.</span></div>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------- Wholesale tiers */}
      {s && (
        <section className="section container" id="retailers">
          <div className="section-head">
            <div><div className="eyebrow">Wholesale tiers</div><h2 className="display-lg">The more you rack, the deeper the discount</h2></div>
            <p className="lead" style={{ maxWidth: '40ch' }}>Tiers are set by the order's total at cover price. Every title in the order gets the same discount.</p>
          </div>
          <TierLadder tiers={s.tiers} />
          <div className="grid cols-4" style={{ marginTop: '1.5rem' }}>
            <div className="panel"><Truck size={20} style={{ color: 'var(--p-violet)' }} /><h3 style={{ marginTop: '.5rem' }}>Shipping</h3><p className="dim tight" style={{ fontSize: '.92rem' }}>{s.retailerShipping.mode === 'flat' ? `A flat ${money(s.retailerShipping.flatCents)} per order.` : 'Billed at cost when your order ships, one box per cycle.'}</p></div>
            <div className="panel"><FileCheck size={20} style={{ color: 'var(--p-violet)' }} /><h3 style={{ marginTop: '.5rem' }}>Terms</h3><p className="dim tight" style={{ fontSize: '.92rem' }}>{s.retailerTerms}</p></div>
            <div className="panel"><ShieldCheck size={20} style={{ color: 'var(--p-violet)' }} /><h3 style={{ marginTop: '.5rem' }}>Resale certificate</h3><p className="dim tight" style={{ fontSize: '.92rem' }}>Wholesale orders are not charged sales tax; keep your resale certificate on file in the portal so that stays true.</p></div>
            <div className="panel"><Plug size={20} style={{ color: 'var(--p-violet)' }} /><h3 style={{ marginTop: '.5rem' }}>Works with your POS</h3><p className="dim tight" style={{ fontSize: '.92rem' }}>Invoices, shipping manifests and catalogs in the layout Manage Comics, ComicHub, Comic Shop Assistant, Lightspeed and RMH import, plus a live Lightspeed link, an API and webhooks. <Link to="/pos">How it plugs in</Link>.</p></div>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------- Publisher economics */}
      {s && (
        <section className="section hero-dark" style={{ padding: 'clamp(2.5rem, 6vw, 5rem) 0' }}>
          <div className="grain" />
          <div className="container">
            <div className="grid cols-2" style={{ alignItems: 'center', gap: '3rem' }}>
              <div>
                <div className="eyebrow">For publishers</div>
                <h2 className="display-lg" style={{ marginTop: '.5rem' }}>You set the price.<br />We do the rest.</h2>
                <p className="lead" style={{ marginTop: '1rem' }}>{s.publisherTerms}</p>
                <div className="row" style={{ marginTop: '1.5rem' }}>
                  <Link to={user?.partner ? '/publisher' : '/apply?as=publisher'} className="pbtn glow"><Sparkles size={16} /> {user?.partner ? 'Open the publisher portal' : 'Apply as a publisher'}</Link>
                  <Link to="/handbook" className="pbtn ghost">Publisher handbook</Link>
                  <Link to="/specs" className="pbtn ghost">File specs</Link>
                </div>
              </div>
              <div className="grid cols-2">
                <div className="glass" style={{ padding: '1.25rem' }}><HandCoins size={22} style={{ color: 'var(--p-lime)' }} /><div className="display-md mono" style={{ marginTop: '.5rem' }}>{pct(s.commissionBpsPrintedByUs)}</div><div className="dim" style={{ fontSize: '.85rem' }}>Our commission when we print &amp; ship your title. Printing is charged per copy at our public price.</div></div>
                <div className="glass" style={{ padding: '1.25rem' }}><Truck size={22} style={{ color: 'var(--p-cyan)' }} /><div className="display-md mono" style={{ marginTop: '.5rem' }}>{pct(s.commissionBpsPartnerShips)}</div><div className="dim" style={{ fontSize: '.85rem' }}>Our commission when you ship from your own stock on a purchase order we send you.</div></div>
                <div className="glass" style={{ padding: '1.25rem' }}><FileCheck size={22} style={{ color: 'var(--p-magenta)' }} /><div className="display-md" style={{ marginTop: '.5rem' }}>Preflight</div><div className="dim" style={{ fontSize: '.85rem' }}>Trim, bleed, spreads and page count checked the moment a PDF lands; a human checks the rest.</div></div>
                <div className="glass" style={{ padding: '1.25rem' }}><Calendar size={22} style={{ color: 'var(--p-amber)' }} /><div className="display-md" style={{ marginTop: '.5rem' }}>Quarterly</div><div className="dim" style={{ fontSize: '.85rem' }}>A statement and payout every cycle: units, wholesale, commission, printing, net.</div></div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------- FAQ */}
      <section className="section container" style={{ maxWidth: 860 }}>
        <div className="eyebrow">Questions</div>
        <h2 className="display-lg" style={{ marginBottom: '1rem' }}>The short answers</h2>
        <div className="faq">
          <details><summary>Does every title get in?</summary><p>No. The catalog is juried: our review team reads every submission, and we accept titles with two or three issues already finished and production quality that holds up next to mainstream books. Shops trust the catalog because we do not list everything sent to us.</p></details>
          <details><summary>What does it cost a publisher to list?</summary><p>Applying is free. Once a series is accepted there is a one-time listing fee of {s ? money(s.listingFeeCents) : '$150'} for that series, covering every issue and cover. After that we earn a commission on wholesale sales, and when we print your title the printing is charged per copy against your payout at our public price. If nothing sells, you owe nothing.</p></details>
          <details><summary>Who sets the cover price?</summary><p>You do, starting at {s ? money(s.minMsrpCents) : '$9.99'}, the minimum for every book in the catalog. Shops buy at a discount off that cover price, by tier. Your payout is the wholesale total less our commission and any printing.</p></details>
          <details><summary>Can a shop change its order?</summary><p>Yes, freely, until the final order cutoff. After FOC the order is final: we print to the count and the publisher is paid on it.</p></details>
          <details><summary>What file checks do you run?</summary><p>Every cover and interior PDF is checked for opening, page count, consistent page size, two-page spreads, trim size and bleed the moment it is uploaded. Fonts, color and resolution are checked by a person before press.</p></details>
          <details><summary>Do you carry inventory?</summary><p>No. Each cycle prints exactly what shops ordered plus any extra copies the publisher adds on. Publisher-shipped titles never touch our warehouse.</p></details>
        </div>
        <div className="row" style={{ marginTop: '2rem', justifyContent: 'center' }}>
          <Link to="/apply?as=publisher" className="pbtn primary">Apply as a publisher</Link>
          <Link to="/apply?as=retailer" className="pbtn hot">Open a wholesale account</Link>
          <Link to="/info" className="pbtn ghost" data-testid="request-info">Request more information</Link>
        </div>
        <p style={{ textAlign: 'center', marginTop: '1.5rem' }} data-testid="press-link"><span className="dim">In the news: </span><Link to="/press/comic-bistro-launch">Howard Price and Mike Wheeler launch Comic Bistro</Link> · <Link to="/press">All press releases</Link></p>
      </section>

      {/* ---------------------------------------------------------- Brand band */}
      <section className="hero-dark brand-band" aria-label="Comic Bistro">
        <img className="brand-band-scene" src="/brand/cup-scene.webp" alt="" loading="lazy" />
        <div className="container brand-band-inner">
          <img className="brand-band-logo" src="/brand/logo.webp" alt="Comic Bistro" width={1200} height={368} loading="lazy" />
          <img className="flourish" src="/brand/book-flourish.png" alt="" loading="lazy" />
          <p className="lead" style={{ margin: '.75rem auto 0' }}>Independent comics, served to every shop.</p>
        </div>
      </section>
    </div>
  );
}
