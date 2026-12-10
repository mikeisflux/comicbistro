/**
 * /directory/publishers and /directory/shops — who is on Comic Bistro: a tile
 * per active publisher or comic shop, by name, with the logo from its profile.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Store } from 'lucide-react';
import { useSeo } from '../../lib/seo';
import { Avatar, Empty, useLoad } from '../../components/pod/ui';

interface Tile { name: string; slug: string; website: string | null; logoUrl: string | null; place?: string | null }
/** The logo, or the name's initials when there is none or the picture does not load. */
function Logo({ t }: { t: Tile }) {
  const [broken, setBroken] = useState(false);
  return t.logoUrl && !broken ? <img src={t.logoUrl} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Avatar name={t.name} lg />;
}
const href = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);

export function Directory({ kind }: { kind: 'publishers' | 'shops' }) {
  const shops = kind === 'shops';
  const { data, error } = useLoad<{ publishers?: Tile[]; shops?: Tile[] }>(`/pod/directory/${kind}`, [kind]);
  const rows = data ? (shops ? data.shops : data.publishers) ?? [] : null;
  useSeo({ title: shops ? 'Comic shops' : 'Publishers', description: shops ? 'The comic shops that order from the Comic Bistro catalog.' : 'The independent publishers in the Comic Bistro catalog.' }, [kind]);
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2.25rem' }}><div className="grain" /><div className="container">
        <div className="eyebrow">{shops ? 'Comic shops' : 'Publishers'}</div>
        <h1 className="display-lg">{shops ? 'The shops we serve' : 'The publishers we carry'}</h1>
        <p className="lead" style={{ marginTop: '.75rem', maxWidth: '52ch' }}>{shops ? 'Brick-and-mortar comic shops that order independent comics from our catalog.' : 'Independent publishers whose comics we distribute to comic shops.'}</p>
        <div className="dir-switch" role="tablist" aria-label="Directory">
          <Link to="/directory/publishers" role="tab" aria-selected={!shops} className={shops ? '' : 'on'}><BookOpen size={15} /> Publishers</Link>
          <Link to="/directory/shops" role="tab" aria-selected={shops} className={shops ? 'on' : ''}><Store size={15} /> Comic shops</Link>
        </div>
      </div></section>
      <section className="container" style={{ padding: '1.75rem 1.25rem 3rem' }}>
        {error ? <Empty title="The list did not load" body="Please try again in a moment." />
          : !rows ? <p className="dim">Loading…</p>
          : rows.length === 0 ? <Empty title={shops ? 'No shops listed yet' : 'No publishers listed yet'} body={shops ? 'Shops appear here once their wholesale account is open.' : 'Publishers appear here once they are accepted.'} />
          : (
            <>
              <p className="dim" style={{ marginBottom: '1rem' }} data-testid="dir-count">{rows.length} {shops ? (rows.length === 1 ? 'comic shop' : 'comic shops') : (rows.length === 1 ? 'publisher' : 'publishers')}, A to Z</p>
              <div className="dir-grid" data-testid="dir-grid">
                {rows.map((t) => {
                  const inner = <><span className="dir-logo"><Logo t={t} /></span><b>{t.name}</b>{t.place && <span className="dim">{t.place}</span>}</>;
                  return shops
                    ? (t.website ? <a key={t.slug} className="dir-tile" data-testid="dir-tile" href={href(t.website)} target="_blank" rel="noreferrer noopener">{inner}</a> : <div key={t.slug} className="dir-tile" data-testid="dir-tile">{inner}</div>)
                    : <Link key={t.slug} className="dir-tile" data-testid="dir-tile" to={`/publishers/${encodeURIComponent(t.slug)}`}>{inner}</Link>;
                })}
              </div>
            </>
          )}
        <div className="row" style={{ marginTop: '2.25rem' }}>
          <Link to={shops ? '/apply?as=retailer' : '/apply?as=publisher'} className="pbtn primary">{shops ? 'Open a wholesale account' : 'Apply as a publisher'} <ArrowRight size={16} /></Link>
        </div>
      </section>
    </div>
  );
}
