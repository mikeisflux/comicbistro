/**
 * Reads a PDF in the browser without downloading it: the server renders each
 * page as an image (`<base>/pages/<n>`) and this shows them full screen, one
 * page or a two-page spread, with the arrow keys turning pages.
 */
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X, Download, BookOpen, File as FileIcon, ZoomIn, ZoomOut } from 'lucide-react';

export function PdfReader({ base, title, pages: known, onClose }: { base: string; title: string; pages: number | null; onClose: () => void }) {
  const [pages, setPages] = useState<number | null>(known);
  const [page, setPage] = useState(1);
  const [spread, setSpread] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // The page count comes back on any page's headers when the application did not record it.
  useEffect(() => {
    if (pages) return;
    void fetch(`${base}/pages/1`, { credentials: 'include' }).then((r) => { const n = Number(r.headers.get('X-Sample-Pages')); if (n > 0) setPages(n); }).catch(() => undefined);
  }, [base, pages]);

  // In a spread the cover stands alone, then pages pair up 2-3, 4-5…
  const left = spread && page > 1 ? page - (page % 2) : page;
  const right = spread && left > 1 && pages && left + 1 <= pages ? left + 1 : null;
  const last = pages ?? 1;
  const go = useCallback((to: number) => { setFailed(null); setLoading(true); setPage(Math.max(1, Math.min(last, to))); }, [last]);
  const step = spread && left > 1 ? 2 : 1;
  const next = useCallback(() => go((right ?? left) + 1), [go, left, right]);
  const prev = useCallback(() => go(left - (spread && left > 2 ? 2 : 1)), [go, left, spread]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); prev(); }
      else if (e.key === 'Home') go(1);
      else if (e.key === 'End') go(last);
    };
    window.addEventListener('keydown', key);
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = was; };
  }, [next, prev, go, last, onClose]);

  const bar: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '.6rem', padding: '.55rem .9rem', background: '#17120d', color: '#f3ead9', flexWrap: 'wrap' };
  const btn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '.3rem', background: 'rgba(255,255,255,.1)', color: 'inherit', border: 0, borderRadius: 6, padding: '.38rem .6rem', fontSize: '.82rem', cursor: 'pointer', textDecoration: 'none' };
  const img: React.CSSProperties = zoom ? { width: spread && right ? '50%' : '100%', height: 'auto' } : { maxHeight: '100%', maxWidth: spread && right ? '50%' : '100%', objectFit: 'contain' };
  const atEnd = (right ?? left) >= last;

  return (
    <div role="dialog" aria-modal="true" aria-label={`Reading ${title}`} data-testid="pdf-reader" style={{ position: 'fixed', inset: 0, zIndex: 200, background: '#0d0a07', display: 'flex', flexDirection: 'column' }}>
      <div style={bar}>
        <b style={{ flex: '1 1 12rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</b>
        <button type="button" style={btn} onClick={prev} disabled={left <= 1} aria-label="Previous page" data-tip="Previous page. The left arrow key does the same."><ChevronLeft size={15} /></button>
        <span data-testid="pdf-reader-page" style={{ fontSize: '.85rem', fontVariantNumeric: 'tabular-nums' }}>
          Page <input data-tip="Type a page number to jump to it." aria-label="Go to page" value={left} onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 1) go(n); }} style={{ width: '3.2rem', textAlign: 'center', background: 'rgba(255,255,255,.12)', color: 'inherit', border: 0, borderRadius: 4, padding: '.2rem' }} />{right ? `–${right}` : ''} of {pages ?? '…'}
        </span>
        <button type="button" style={btn} onClick={next} disabled={atEnd} aria-label="Next page" data-tip="Next page. The right arrow key or the space bar does the same."><ChevronRight size={15} /></button>
        <button type="button" style={btn} onClick={() => setSpread((s) => !s)} title="Show one page or two side by side">{spread ? <><FileIcon size={14} /> One page</> : <><BookOpen size={14} /> Two pages</>}</button>
        <button type="button" style={btn} onClick={() => setZoom((z) => !z)} title="Fit the whole page, or fill the width to read lettering">{zoom ? <><ZoomOut size={14} /> Fit page</> : <><ZoomIn size={14} /> Fit width</>}</button>
        <a style={btn} href={`${base}?download=1`} data-tip="Save the original PDF to your computer."><Download size={14} /> Download</a>
        <button type="button" style={btn} onClick={onClose} aria-label="Close reader" data-tip="Close the reader. The Escape key does the same."><X size={15} /> Close</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', justifyContent: 'center', alignItems: zoom ? 'flex-start' : 'center', padding: '.6rem', position: 'relative' }}>
        {failed
          ? <div style={{ color: '#f3ead9', maxWidth: 420, textAlign: 'center' }}>{failed}</div>
          : <>
            {loading && <div style={{ position: 'absolute', top: '1rem', color: '#bcae98', fontSize: '.85rem' }}>Loading page…</div>}
            <img key={left} src={`${base}/pages/${left}`} alt={`Page ${left}`} style={img} onLoad={() => setLoading(false)} onError={() => { setLoading(false); setFailed('This page could not be shown. The PDF may be damaged; use Download to open the file itself.'); }} />
            {right && <img key={right} src={`${base}/pages/${right}`} alt={`Page ${right}`} style={img} />}
            {/* Fetch what comes next while this page is being read. */}
            {!atEnd && <img src={`${base}/pages/${(right ?? left) + 1}`} alt="" aria-hidden style={{ display: 'none' }} />}
            {!atEnd && step === 2 && (right ?? left) + 2 <= last && <img src={`${base}/pages/${(right ?? left) + 2}`} alt="" aria-hidden style={{ display: 'none' }} />}
          </>}
      </div>
    </div>
  );
}
