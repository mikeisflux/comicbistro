/**
 * The building blocks of the long-form guides (/file-prep, /file-check): a
 * hero, sections, callouts, figures, tables, checklists and numbered steps,
 * all in Comic Bistro's honey, coffee and cream. Diagram colors live here too
 * so every drawing on a guide matches the brand.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

/** The palette every guide diagram draws with. */
export const BRAND = {
  honey: '#E0A21C',      // bleed, highlights
  honeySoft: '#FBEBC2',
  coffee: '#2A170B',     // trim, ink
  ember: '#C9452B',      // warnings, "wrong"
  emberSoft: '#F9E2DB',
  leaf: '#3E8E5A',       // "right"
  safe: '#8A5A12',       // safe area
  safeSoft: '#FFF6E3',
  muted: '#8C7A63',
  paper: '#FFFDF8',
  line: '#E8DCC6',
} as const;

export function GuidePage({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2.25rem' }}>
        <div className="grain" />
        <div className="container" style={{ maxWidth: 940, display: 'flex', gap: '1.5rem', alignItems: 'center' }}>
          <div style={{ flex: 1 }}>
            <div className="eyebrow rise">{eyebrow}</div>
            <h1 className="display-lg rise rise-1" style={{ margin: '.35rem 0 .6rem' }}>{title}</h1>
            <p className="lead rise rise-2" style={{ maxWidth: '62ch' }}>{intro}</p>
          </div>
          <img src="/brand/mascot-head.webp" alt="" width={120} height={120} className="rise rise-2 guide-mascot" style={{ borderRadius: '50%', border: `3px solid ${BRAND.honey}`, flex: 'none' }} />
        </div>
      </section>
      <div className="container guide-body" style={{ padding: '2rem 1.25rem 4rem', maxWidth: 940 }}>{children}</div>
    </div>
  );
}

export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} style={{ scrollMarginTop: '5.5rem', marginBottom: '2.75rem' }}>
      <h2 className="display-md" style={{ margin: '0 0 .75rem', paddingBottom: '.45rem', borderBottom: `3px solid ${BRAND.honey}`, display: 'inline-block' }}>{title}</h2>
      <div style={{ lineHeight: 1.65 }}>{children}</div>
    </section>
  );
}

const CALLOUT: Record<string, { bg: string; edge: string; label: string }> = {
  info: { bg: BRAND.safeSoft, edge: BRAND.honey, label: 'Good to know' },
  tip: { bg: '#EEF7F0', edge: BRAND.leaf, label: 'Tip' },
  warn: { bg: BRAND.emberSoft, edge: BRAND.ember, label: 'Watch out' },
  note: { bg: '#F4EDE1', edge: BRAND.coffee, label: 'Note' },
};

export function Callout({ kind = 'info', title, children }: { kind?: 'info' | 'tip' | 'warn' | 'note'; title?: string; children: ReactNode }) {
  const c = CALLOUT[kind]!;
  return (
    <div style={{ background: c.bg, borderLeft: `5px solid ${c.edge}`, borderRadius: 10, padding: '.9rem 1.1rem', margin: '1.25rem 0', lineHeight: 1.6 }}>
      <div style={{ fontWeight: 800, color: c.edge === BRAND.honey ? BRAND.safe : c.edge, marginBottom: '.2rem' }}>{title ?? c.label}</div>
      <div>{children}</div>
    </div>
  );
}

export function Figure({ caption, children }: { caption?: ReactNode; children: ReactNode }) {
  return (
    <figure style={{ margin: '1.5rem 0', background: BRAND.paper, border: `1px solid ${BRAND.line}`, borderRadius: 14, padding: '1.25rem', boxShadow: '0 6px 24px -14px rgba(42,23,11,.35)' }}>
      <div style={{ display: 'flex', justifyContent: 'center' }}>{children}</div>
      {caption && <figcaption style={{ marginTop: '.85rem', fontSize: '.88rem', color: BRAND.muted, textAlign: 'center', lineHeight: 1.5 }}>{caption}</figcaption>}
    </figure>
  );
}

export function CardGrid({ children, min = 240 }: { children: ReactNode; min?: number }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: '.9rem', margin: '1rem 0' }}>{children}</div>;
}

export function SpecTable({ headers, rows }: { headers?: string[]; rows: ReactNode[][] }) {
  const cell: CSSProperties = { padding: '.65rem .85rem', borderBottom: `1px solid ${BRAND.line}`, textAlign: 'left', verticalAlign: 'top', fontSize: '.93rem' };
  return (
    <div style={{ overflowX: 'auto', margin: '1.25rem 0', border: `1px solid ${BRAND.line}`, borderRadius: 12, background: BRAND.paper }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
        {headers && <thead><tr>{headers.map((h) => <th key={h} style={{ ...cell, background: BRAND.coffee, color: '#FFF6E6', fontWeight: 700, borderBottom: `3px solid ${BRAND.honey}` }}>{h}</th>)}</tr></thead>}
        <tbody>{rows.map((r, i) => <tr key={i} style={{ background: i % 2 ? '#FBF4E6' : 'transparent' }}>{r.map((c, j) => <td key={j} style={{ ...cell, ...(i === rows.length - 1 ? { borderBottom: 0 } : {}) }}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Checklist({ items }: { items: ReactNode[] }) {
  return (
    <ul style={{ listStyle: 'none', padding: 0, margin: '1rem 0', display: 'grid', gap: '.55rem' }}>
      {items.map((it, i) => (
        <li key={i} style={{ display: 'grid', gridTemplateColumns: '1.6rem 1fr', gap: '.6rem', alignItems: 'start' }}>
          <span aria-hidden="true" style={{ width: '1.35rem', height: '1.35rem', borderRadius: 6, background: BRAND.honey, color: BRAND.coffee, fontWeight: 900, fontSize: '.85rem', display: 'grid', placeItems: 'center', marginTop: '.15rem' }}>✓</span>
          <span>{it}</span>
        </li>
      ))}
    </ul>
  );
}

export function Steps({ items }: { items: { title: string; body: ReactNode }[] }) {
  return (
    <ol style={{ listStyle: 'none', padding: 0, margin: '1.25rem 0', display: 'grid', gap: '.9rem' }}>
      {items.map((it, i) => (
        <li key={i} style={{ display: 'grid', gridTemplateColumns: '2.4rem 1fr', gap: '.85rem', alignItems: 'start' }}>
          <span aria-hidden="true" style={{ width: '2.2rem', height: '2.2rem', borderRadius: '50%', background: BRAND.coffee, color: BRAND.honey, fontWeight: 800, display: 'grid', placeItems: 'center', border: `2px solid ${BRAND.honey}` }}>{i + 1}</span>
          <div><div style={{ fontWeight: 700 }}>{it.title}</div><div style={{ color: 'var(--p-text-dim)', lineHeight: 1.6 }}>{it.body}</div></div>
        </li>
      ))}
    </ol>
  );
}

export function RelatedLinks({ links }: { links: { to: string; label: string }[] }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.6rem', marginTop: '2rem', paddingTop: '1.5rem', borderTop: `1px solid ${BRAND.line}` }}>
      {links.map((l, i) => <Link key={l.to} to={l.to} className={`pbtn ${i === 0 ? 'primary' : 'soft'}`}>{l.label} <ArrowRight size={15} /></Link>)}
    </div>
  );
}

/** A row of jump links to the sections of a long guide. */
export function Contents({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav aria-label="On this page" style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', margin: '0 0 2rem' }}>
      {items.map((it) => <a key={it.id} href={`#${it.id}`} style={{ padding: '.35rem .75rem', borderRadius: 999, background: BRAND.safeSoft, border: `1px solid ${BRAND.line}`, color: BRAND.coffee, fontSize: '.85rem', fontWeight: 600, textDecoration: 'none' }}>{it.label}</a>)}
    </nav>
  );
}
