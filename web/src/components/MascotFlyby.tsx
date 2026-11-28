/**
 * The mascot's hello: every time the site loads she flies a loop across the
 * page and lands on the wordmark. Moving between pages inside the site does
 * not replay it; a fresh load or a return visit does. Never for visitors who
 * ask for reduced motion, and she never takes a click (pointer-events: none). The path lives in global.css
 * (`mascot-path`); swap `/brand/mascot.webp` to change the art.
 */
import { useEffect, useState } from 'react';

export function MascotFlyby() {
  const [flying, setFlying] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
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
