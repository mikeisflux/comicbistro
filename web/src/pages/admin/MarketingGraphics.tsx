/**
 * /admin/marketing-graphics — the marketing graphics kit: logos, the bee,
 * badges, banners, patterns and print-size backgrounds, each downloadable on
 * its own at 300 dpi, for building flyers, emails and posters.
 * The files live in /marketing-kit (web/public), listed by manifest.json.
 */
import { useEffect, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';

interface KitFile { type: string; path: string; bytes: number }
interface KitItem { category: string; name: string; title: string; note: string; w: number; h: number; inW: number; inH: number; transparent: boolean; thumb: string; files: KitFile[] }
interface Kit { dpi: number; categories: { id: string; title: string; about: string }[]; items: KitItem[] }

const BASE = '/marketing-kit/';
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const FILE_TIP: Record<string, string> = {
  PNG: 'A picture file at 300 dpi. Keeps a see-through background where the piece has one. Works in every design and email tool.',
  JPG: 'A picture file at 300 dpi with a solid background. Smaller than PNG, right for full-page pieces.',
  SVG: 'A shape file that stays sharp at any size, for design programs such as Illustrator, Affinity or Canva.',
};
const checker = 'repeating-conic-gradient(#e6dcc8 0% 25%, #f5eedf 0% 50%) 50% / 18px 18px';

export function AdminMarketingGraphics() {
  const [kit, setKit] = useState<Kit | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [dark, setDark] = useState(false);

  useEffect(() => { fetch(`${BASE}manifest.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('missing')))).then(setKit).catch(() => setFailed(true)); }, []);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (kit?.items ?? []).filter((i) => (cat === 'all' || i.category === cat) && words.every((w) => `${i.title} ${i.note} ${i.category}`.toLowerCase().includes(w)));
  }, [kit, q, cat]);

  if (failed) return <div style={{ padding: '2rem' }}><h1>Marketing graphics</h1><p style={{ color: 'var(--muted)' }}>The graphics kit could not be loaded. Deploy the site again, then reload this page.</p></div>;
  if (!kit) return <div style={{ padding: '2rem', color: 'var(--muted)' }}>Loading…</div>;

  return (
    <div style={{ padding: '2rem', maxWidth: 1320 }} data-testid="marketing-graphics">
      <h1 style={{ marginBottom: '.25rem' }}>Marketing graphics</h1>
      <p style={{ color: 'var(--muted)', margin: '0 0 1.25rem', maxWidth: 760 }}>
        Every piece of the Comic Bistro look as its own file, for building flyers, emails, posters and social posts. Everything is made at {kit.dpi} dpi for print; the size under each piece is how large it prints at full quality. Download only the pieces you need.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.6rem', alignItems: 'center', marginBottom: '1.5rem' }}>
        <label style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }} data-tip="Type a word to find a piece, such as bee, ribbon or flyer.">
          <Search size={16} style={{ position: 'absolute', left: 10, top: 11, opacity: .55 }} />
          <input data-testid="kit-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a graphic" style={{ width: '100%', padding: '.55rem .7rem .55rem 2rem' }} />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.35rem' }}>
          {[{ id: 'all', title: 'Everything' }, ...kit.categories].map((c) => (
            <button key={c.id} type="button" data-testid={`kit-cat-${c.id}`} onClick={() => setCat(c.id)} className={cat === c.id ? 'btn' : 'btn secondary'} style={{ padding: '.4rem .8rem', fontSize: '.85rem' }}>{c.title}</button>
          ))}
        </div>
        <label style={{ display: 'inline-flex', gap: '.4rem', alignItems: 'center', fontSize: '.85rem', cursor: 'pointer' }} data-tip="Shows the previews on a dark background, to check how see-through pieces look on dark.">
          <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} /> Preview on dark
        </label>
      </div>

      {shown.length === 0 && <p style={{ color: 'var(--muted)' }}>Nothing matches “{q}”. Try a different word.</p>}

      {kit.categories.filter((c) => shown.some((i) => i.category === c.id)).map((c) => (
        <section key={c.id} style={{ marginBottom: '2.25rem' }} data-testid={`kit-section-${c.id}`}>
          <h2 style={{ margin: '0 0 .15rem' }}>{c.title}</h2>
          <p style={{ color: 'var(--muted)', margin: '0 0 .9rem', maxWidth: 760, fontSize: '.92rem' }}>{c.about}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '1rem' }}>
            {shown.filter((i) => i.category === c.id).map((i) => (
              <div key={i.name} data-testid="kit-item" style={{ border: '1px solid var(--border, #ddd3c0)', borderRadius: 12, overflow: 'hidden', background: 'var(--card, #fffaf0)', display: 'flex', flexDirection: 'column' }}>
                <div style={{ height: 190, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14, background: dark ? '#1A1208' : i.transparent ? checker : '#efe6d3' }}>
                  <img src={BASE + i.thumb} alt={i.title} loading="lazy" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                </div>
                <div style={{ padding: '.75rem .85rem .85rem', display: 'flex', flexDirection: 'column', gap: '.3rem', flex: 1 }}>
                  <strong style={{ lineHeight: 1.2 }}>{i.title}</strong>
                  {i.note && <span style={{ fontSize: '.82rem', color: 'var(--muted)' }}>{i.note}</span>}
                  <span style={{ fontSize: '.78rem', color: 'var(--muted)' }} data-tip="How large this piece prints at full quality, and its size in pixels.">
                    {i.inW} × {i.inH} in at {kit.dpi} dpi · {i.w} × {i.h} px{i.transparent ? ' · see-through' : ''}
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', marginTop: 'auto', paddingTop: '.45rem' }}>
                    {i.files.map((f) => (
                      <a key={f.path} href={BASE + f.path} download={f.path.split('/').pop()} data-testid="kit-download" className={f.type === 'SVG' ? 'btn secondary' : 'btn'} style={{ padding: '.38rem .7rem', fontSize: '.82rem', display: 'inline-flex', alignItems: 'center', gap: '.35rem', textDecoration: 'none' }} data-tip={FILE_TIP[f.type] ?? 'Downloads this file.'}>
                        <Download size={13} /> {f.type} <span style={{ opacity: .7, fontWeight: 500 }}>{size(f.bytes)}</span>
                      </a>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}

      <section style={{ borderTop: '1px solid var(--border, #ddd3c0)', paddingTop: '1.1rem', maxWidth: 760, color: 'var(--muted)', fontSize: '.9rem' }}>
        <h3 style={{ margin: '0 0 .4rem', color: 'inherit' }}>Using the pieces</h3>
        <ul style={{ margin: 0, paddingLeft: '1.1rem', lineHeight: 1.6 }}>
          <li>For print, do not stretch a piece larger than the inch size shown, or it will look soft. Shrinking is always fine.</li>
          <li>For email and web, any piece can be shrunk as far as you like.</li>
          <li>The headline typeface is Bricolage Grotesque (extra bold) and the text typeface is Inter. Both are free from Google Fonts.</li>
          <li>Keep clear space around the logo and the bee, and do not recolor or reshape them.</li>
        </ul>
      </section>
    </div>
  );
}
