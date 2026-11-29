/**
 * /specs — what a print-ready file is, for publishers listing a book we
 * print: trim and bleed per format, RGB color, flattened pages, embedded
 * fonts, image resolution, PDF version. The upload checks measure the same
 * things, so this page says up front what the slot will refuse.
 */
import { Link } from 'react-router-dom';
import { FileCheck, Ruler, Palette, Layers, Type } from 'lucide-react';
import { useSeo } from '../lib/seo';

const FORMATS = [
  { name: 'Standard comic', trim: '6.625 × 10.25 in', page: '6.875 × 10.5 in', note: 'The common US comic size. Interiors in multiples of four pages.' },
  { name: 'Graphic novel / trade', trim: '6.625 × 10.25 in', page: '6.875 × 10.5 in', note: 'Perfect bound; the cover is one wrap with a spine sized to the page count.' },
  { name: 'Magazine', trim: '8 × 10.5 in', page: '8.25 × 10.75 in', note: 'Saddle-stitched like a comic.' },
  { name: 'Letter', trim: '8.5 × 11 in', page: '8.75 × 11.25 in', note: 'Art books and zines.' },
  { name: 'A5', trim: '5.8 × 8.3 in', page: '6.05 × 8.55 in', note: 'Digest and manga-style books.' },
];

export function Specs() {
  useSeo({ title: 'File specs', description: 'Trim, bleed, color and PDF requirements for comics and graphic novels listed with Comic Bistro.' });
  const H = ({ id, icon, children }: { id: string; icon: React.ReactNode; children: React.ReactNode }) => <h2 id={id} className="display-md" style={{ marginTop: '2.5rem', display: 'flex', alignItems: 'center', gap: '.6rem' }}>{icon}{children}</h2>;
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}>
        <div className="grain" />
        <div className="container">
          <div className="eyebrow rise">For publishers · print files</div>
          <h1 className="display-lg rise rise-1" style={{ margin: '.3rem 0' }}>File specs</h1>
          <p className="rise rise-2" style={{ marginTop: '.75rem', display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}><a className="pbtn glow sm" href="/file-check">Check a PDF now</a><a className="pbtn ghost sm" href="/file-prep" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.35)' }}>Full file prep guide</a></p>
          <p className="lead rise rise-2" style={{ maxWidth: '58ch' }}>Every PDF is measured the moment it lands. These are the numbers it is measured against; a file that misses one is refused with the exact miss, so there is never a surprise at the press.</p>
        </div>
      </section>
      <div className="container" style={{ padding: '1.5rem 1.25rem 4rem', maxWidth: 960 }}>
        <H id="size" icon={<Ruler size={22} style={{ color: 'var(--p-honey)' }} />}>Trim and bleed</H>
        <p>Every page in the PDF is the trim size plus <b>0.125 in of bleed on every side</b>: 0.25 in wider and 0.25 in taller than the finished book. Pages are upright, single pages, never spreads. Keep text and anything that must not be cut at least 0.25 in inside the trim.</p>
        <table className="ptable"><thead><tr><th>Format</th><th>Trim (finished)</th><th>PDF page (with bleed)</th><th>Notes</th></tr></thead><tbody>
          {FORMATS.map((f) => <tr key={f.name}><td><b>{f.name}</b></td><td className="mono">{f.trim}</td><td className="mono">{f.page}</td><td className="dim">{f.note}</td></tr>)}
        </tbody></table>
        <p className="dim" style={{ fontSize: '.9rem' }}>A listing carries its trim; the upload slot says the exact page size it expects before you choose a file.</p>

        <H id="color" icon={<Palette size={22} style={{ color: 'var(--p-honey)' }} />}>Color: RGB, not CMYK</H>
        <p>We print on a digital press driven by a Fiery RIP that renders RGB files with the press's full gamut. A CMYK file is clipped to an offset-press gamut before it ever reaches us, and colors go dull and shift. Export in <b>sRGB</b> (Adobe RGB also works). Files with CMYK or spot colors are refused.</p>

        <H id="flat" icon={<Layers size={22} style={{ color: 'var(--p-honey)' }} />}>Flattened, no masks</H>
        <ul>
          <li>No live transparency: no soft masks, transparency groups, blend modes or partial opacity. Flatten on export.</li>
          <li>No stencil or image masks, and no page that is only a clipped form.</li>
          <li>Images at <b>250 ppi or more</b> at the printed size, 8-bit, JPEG or lossless (no JPX, no JBIG2).</li>
          <li>Every font embedded. PDF version <b>1.4</b> or lower (PDF/X-3 is a good preset; PDF/X-1a forces CMYK, so avoid it).</li>
        </ul>

        <H id="cover" icon={<Type size={22} style={{ color: 'var(--p-honey)' }} />}>Covers and interiors</H>
        <p><b>Comic covers</b> are four pages (outside front, inside front, inside back, outside back) at the page size above, or one wrap. <b>Trade covers</b> are one wrap: back, spine, front, with bleed, the spine sized for the page count. <b>Interiors</b> are one PDF, one page per page, in reading order, in multiples of four.</p>

        <H id="check" icon={<FileCheck size={22} style={{ color: 'var(--p-honey)' }} />}>What the check does</H>
        <p>On upload the PDF's page sizes, page count, color spaces, transparency, masks, image resolution, fonts and version are read straight from the file. A miss is shown on the listing with what was measured and what was expected. A file that passes is marked ready; staff still look at every file before a run goes to press.</p>
        <div className="row" style={{ marginTop: '1.5rem' }}><Link to="/handbook" className="pbtn primary">Publisher handbook</Link><Link to="/apply?as=publisher" className="pbtn ghost">Apply to list</Link></div>
      </div>
    </div>
  );
}
