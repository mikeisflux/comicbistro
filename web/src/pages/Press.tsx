/**
 * /press: our press releases, newest first, each readable in full at
 * /press/:slug. To publish another, add it to the top of RELEASES.
 */
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useSeo } from '../lib/seo';
import { NotFound } from './NotFound';

const MEDIA_EMAIL = 'support@comicbistro.com';

interface Release { slug: string; date: string; dateline: string; title: string; summary: string; body: ReactNode }

export const RELEASES: Release[] = [
  {
    slug: 'comic-bistro-launch',
    date: 'November 28, 2026',
    dateline: 'PORTAGE, Ind.',
    title: 'Howard Price and Mike Wheeler Launch Comic Bistro, a Distributor Built to Put Independent Comics on Comic Shop Shelves',
    summary: 'A juried quarterly catalog, wholesale ordering and print-to-order production give indie publishers a direct line to retailers, with no print minimums and no inventory.',
    body: (
      <>
        <p><strong>PORTAGE, Ind. — November 28, 2026</strong> — Howard Price of Critical Blast, who writes as R.J. Carter, and Mike Wheeler of Divinity Comics today announced Comic Bistro, a new distribution company with one job: getting independent comics into comic shops.</p>
        <p>Comic Bistro connects the two sides of the indie market that have had the hardest time reaching each other. Publishers list their books. Comic shops order them at wholesale from a single quarterly catalog. Comic Bistro prints each title to the exact count ordered, or the publisher ships from its own stock, and publishers are paid out every cycle.</p>
        <p>The catalog is juried. Comic Bistro reviews every submission and accepts titles that have two or three issues already finished and production quality that holds up next to mainstream books, so a shop can order from the catalog with confidence. Not every title that applies is accepted.</p>
        <p>Price and Wheeler each come to the venture from years inside independent comics, in publishing, printing, crowdfunding and fulfillment. Comic Bistro brings that experience together to solve a problem both have watched creators run into: a finished book, an audience that wants it, and no practical way onto a shop shelf.</p>
        <h2>How Comic Bistro works</h2>
        <p>Each quarter runs on one schedule: a catalog goes out, shops order until the final order cutoff, and books print and ship for the in-store date.</p>
        <p><strong>For publishers</strong></p>
        <ul>
          <li>Apply for free. Titles are accepted by review; Comic Bistro looks for two or three finished issues and mainstream-quality work.</li>
          <li>Accepted series pay a one-time $150 listing fee that covers every issue and cover of that series.</li>
          <li>List titles through a publisher portal, one listing per cover, reviewed by Comic Bistro staff before it appears in the catalog.</li>
          <li>No print run to fund and no inventory to store. Comic Bistro prints to the count the shops order, or the publisher ships from a purchase order.</li>
          <li>Wholesale sales are paid out each catalog cycle, with a statement showing sales, commission and any printing charges.</li>
        </ul>
        <p><strong>For comic shops</strong></p>
        <ul>
          <li>Wholesale accounts are free and open to brick-and-mortar comic shops.</li>
          <li>One quarterly catalog of independent titles, ordered through a wholesale portal.</li>
          <li>Wholesale discounts of 40% to 50% off cover price, rising with order size. No minimum order.</li>
          <li>Shipping billed at cost when the order ships, with invoices paid online by card.</li>
          <li>Invoice and catalog files built for the point-of-sale systems shops already run, including Shopify and Lightspeed.</li>
        </ul>
        <p>Publishers and retailers can apply now at <Link to="/apply">comicbistro.com/apply</Link>. The first catalog rolls out on December 15, 2026.</p>
        <h2>What the founders say</h2>
        <p>“There are great independent books that never reach a shop, because the creator can’t front a print run or doesn’t have a way in,” said Howard Price, co-founder of Comic Bistro. “We built this so a publisher can list a book, a shop can order it, and nobody has to gamble on inventory.”</p>
        <p>“Shops want indie comics. What they don’t want is twenty different ordering systems and a box of books they can’t move,” said Mike Wheeler, co-founder of Comic Bistro. “One catalog, one order, printed to the count. That’s how you get indie books on the shelf and keep them there.”</p>
        <h2>About the founders</h2>
        <p><strong>Howard Price</strong> is the publisher of Critical Blast, the pop-culture news and review site, and primary editor for Critical Blast Publishing, which publishes creator-owned comics, graphic novels and anthologies. Writing as R.J. Carter, he is the author of several novels in Warren Murphy and Richard Sapir’s <em>The Destroyer</em> series, including <em>Bully Pulpit</em>, <em>Continental Divide</em> and <em>Monumental Terror</em>. Critical Blast also operates Critical Blast Logistics, a fulfillment service for independent creators and publishers.</p>
        <p><strong>Mike Wheeler</strong> is CEO of Divinity Comics, the independent publisher he founded with his wife, Mindy Wheeler, which launched on Kickstarter in April 2023 and now releases roughly one book a month. He is the owner of the industry news site Comics Illustrated, and Divinity’s related ventures include the printing company Printing Comics.</p>
        <h2>About Comic Bistro</h2>
        <p>Comic Bistro is a distributor for independent comics. Publishers list their books, comic shops order them at wholesale from a quarterly catalog, and Comic Bistro prints to the count and ships. More at <Link to="/">comicbistro.com</Link>.</p>
      </>
    ),
  },
];

function Contact() {
  return <p className="dim" style={{ marginTop: '2rem', borderTop: '1px solid var(--p-line, rgba(0,0,0,.12))', paddingTop: '1rem' }}><strong>Media contact:</strong> Comic Bistro, <a href={`mailto:${MEDIA_EMAIL}`}>{MEDIA_EMAIL}</a></p>;
}

export function Press() {
  useSeo({ title: 'Press', description: 'Press releases and media contact for Comic Bistro, the distributor for independent comics.' });
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}><div className="grain" /><div className="container"><div className="eyebrow rise">Press</div><h1 className="display-lg rise rise-1" style={{ margin: '.3rem 0' }}>Press releases</h1></div></section>
      <div className="container" style={{ padding: '1.5rem 1.25rem 4rem', maxWidth: 820 }}>
        <div className="stack" style={{ gap: '1rem' }}>
          {RELEASES.map((r) => (
            <Link key={r.slug} to={`/press/${r.slug}`} className="panel" style={{ display: 'block', textDecoration: 'none', color: 'inherit' }} data-testid="press-item">
              <div className="eyebrow">{r.date} · {r.dateline}</div>
              <h2 className="display-md" style={{ margin: '.35rem 0' }}>{r.title}</h2>
              <p className="dim tight">{r.summary}</p>
              <span className="pbtn soft sm" style={{ marginTop: '.75rem' }}>Read the release <ArrowRight size={14} /></span>
            </Link>
          ))}
        </div>
        <Contact />
      </div>
    </div>
  );
}

export function PressRelease() {
  const { slug } = useParams();
  const r = RELEASES.find((x) => x.slug === slug);
  useSeo({ title: r ? r.title : 'Press', description: r?.summary ?? 'Comic Bistro press release.' }, [slug]);
  if (!r) return <NotFound />;
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}><div className="grain" /><div className="container" style={{ maxWidth: 900 }}><div className="eyebrow rise"><Link to="/press" style={{ textDecoration: 'none' }}>Press</Link> · For immediate release · {r.date}</div><h1 className="display-md rise rise-1" style={{ margin: '.5rem 0' }}>{r.title}</h1><p className="lead rise rise-2" style={{ fontStyle: 'italic' }}>{r.summary}</p></div></section>
      <article className="container legal-doc" style={{ padding: '1.5rem 1.25rem 4rem', maxWidth: 820, lineHeight: 1.65 }}>
        {r.body}
        <Contact />
        <p style={{ textAlign: 'center', letterSpacing: '.3em' }} className="dim"># # #</p>
        <Link to="/press" className="pbtn soft sm">All press releases</Link>
      </article>
    </div>
  );
}
