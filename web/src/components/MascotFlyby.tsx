/**
 * The mascot's hello: the first time a visitor lands in a browser session
 * she flies a loop across the page and lands on the wordmark. Once per
 * session, never for visitors who ask for reduced motion, and she never
 * takes a click (pointer-events: none). The path lives in global.css
 * (`mascot-path`); swap `/brand/mascot.webp` to change the art.
 */
import { useEffect, useState } from 'react';

const SEEN_KEY = 'cb.mascot.hello';

export function MascotFlyby() {
  const [flying, setFlying] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try {
      if (sessionStorage.getItem(SEEN_KEY)) return;
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch { /* storage blocked: she flies on each load */ }
    // Start only once the art is in hand, so she never pops in halfway along.
    const img = new Image();
    img.onload = () => setFlying(true);
    img.src = '/brand/mascot.webp';
  }, []);

  if (!flying) return null;
  return (
    <div className="mascot-flyby" aria-hidden="true" data-testid="mascot-flyby" onAnimationEnd={(e) => { if (e.animationName === 'mascot-path') setFlying(false); }}>
      <img src="/brand/mascot.webp" alt="" />
    </div>
  );
}
