/**
 * Hover help for the whole site. Mounted once (main.tsx).
 *
 *   <button data-tip="What this does">…</button>      a tip on any element
 *   <Help tip="A longer note about this field" />      a small "?" beside a label or heading
 *
 * Any element with a plain `title` gets the same bubble: the first time the pointer or the
 * keyboard reaches it, the title is moved to `data-tip` so the browser's own grey box does
 * not also appear. Tips show on hover and on keyboard focus, and never on touch (a tap acts).
 */
import { useEffect, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';

interface Shown { text: string; x: number; top: number; below: boolean }

function target(from: EventTarget | null): HTMLElement | null {
  const el = from instanceof Element ? (from.closest('[data-tip], [title]') as HTMLElement | null) : null;
  if (!el || el.tagName === 'IFRAME') return null;
  const title = el.getAttribute('title');
  if (title) {
    // A title set again by a re-render wins: it is the newer text.
    el.setAttribute('data-tip', title);
    if (!el.getAttribute('aria-label') && !(el.textContent ?? '').trim()) el.setAttribute('aria-label', title);
  }
  if (title !== null) el.removeAttribute('title');
  return el.getAttribute('data-tip') ? el : null;
}

export function Tips() {
  const [tip, setTip] = useState<Shown | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const at = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const hide = () => { window.clearTimeout(timer.current); at.current = null; setTip(null); };
    const show = (el: HTMLElement, wait: number) => {
      if (at.current === el) return;
      window.clearTimeout(timer.current); at.current = el;
      timer.current = window.setTimeout(() => {
        if (!el.isConnected) return hide();
        const r = el.getBoundingClientRect();
        const below = r.top < 90;
        setTip({ text: el.getAttribute('data-tip') ?? '', x: Math.min(Math.max(r.left + r.width / 2, 150), window.innerWidth - 150), top: below ? r.bottom + 8 : r.top - 8, below });
      }, wait);
    };
    const over = (e: PointerEvent) => { if (e.pointerType === 'touch') return; const el = target(e.target); if (el) show(el, 350); else hide(); };
    const focus = (e: FocusEvent) => { const el = target(e.target); if (el && el.matches(':focus-visible')) show(el, 100); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', hide, true);
    return () => { hide(); document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', hide); document.removeEventListener('pointerdown', hide); document.removeEventListener('keydown', key); window.removeEventListener('scroll', hide, true); };
  }, []);
  if (!tip?.text) return null;
  return <div className={`tipbox${tip.below ? ' below' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.top }} data-testid="tipbox">{tip.text}</div>;
}

/** A small "?" that explains the thing beside it. */
export function Help({ tip, size = 14 }: { tip: string; size?: number }) {
  return <span className="tip-help" tabIndex={0} role="img" aria-label={tip} data-tip={tip}><CircleHelp size={size} aria-hidden="true" /></span>;
}
