/**
 * The mascot's hello, on the home page only (BistroLayout mounts this at `/`):
 * she flies a loop across the page, turns, and lands in her spot beside the
 * logo in the header, where the still copy of her (`.cb-bee`) then takes over.
 *
 * The flight is computed, not fixed: its last frame is wherever the header's
 * bee actually sits on this screen, so the hand-off does not jump. She faces
 * right, so the art is mirrored for the leg flown right-to-left. She never
 * takes a click (pointer-events: none), and visitors who ask for reduced
 * motion never see the flight: BistroLayout shows her landed straight away.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';

const ART = '/brand/mascot-fly.webp';
const FLIGHT_MS = 5600;

export function MascotFlyby({ landingSpot, onLand }: { landingSpot: RefObject<HTMLElement | null>; onLand: () => void }) {
  const flyer = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  // Start only once the art is in hand, so she never pops in halfway along.
  useEffect(() => {
    const img = new Image();
    img.onload = () => setReady(true);
    img.onerror = () => onLand();
    img.src = ART;
  }, [onLand]);

  useEffect(() => {
    const el = flyer.current;
    const spot = landingSpot.current?.getBoundingClientRect();
    if (!ready || !el) return;
    if (!spot || spot.width === 0) { onLand(); return; }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const land = { x: spot.left + spot.width / 2, y: spot.top + spot.height / 2, scale: spot.width / w };
    // A point on the page (by its center), a size, and which way she faces.
    const at = (x: number, y: number, scale: number, facing: 1 | -1, tilt: number) =>
      `translate(${x - w / 2}px, ${y - h / 2}px) scale(${scale * facing}, ${scale}) rotate(${tilt}deg)`;

    const flight = el.animate(
      [
        { offset: 0, transform: at(-0.2 * vw, 0.66 * vh, 0.8, 1, 8), opacity: 0 },
        { offset: 0.06, opacity: 1 },
        { offset: 0.24, transform: at(0.24 * vw, 0.36 * vh, 1, 1, -6) },
        { offset: 0.44, transform: at(0.6 * vw, 0.5 * vh, 1.08, 1, 6) },
        { offset: 0.58, transform: at(0.8 * vw, 0.24 * vh, 0.95, 1, -8) },
        // the turn
        { offset: 0.63, transform: at(0.82 * vw, 0.2 * vh, 0.9, -1, 0) },
        { offset: 0.84, transform: at(land.x + 0.16 * vw, land.y + 0.12 * vh, Math.max(land.scale * 1.6, 0.5), -1, 6) },
        // turn back to face the logo, then settle
        { offset: 0.9, transform: at(land.x + 0.03 * vw, land.y + 0.03 * vh, land.scale * 1.25, 1, -4) },
        { offset: 1, transform: at(land.x, land.y, land.scale, 1, 0), opacity: 1 },
      ],
      { duration: FLIGHT_MS, easing: 'cubic-bezier(.45, .05, .35, 1)', fill: 'forwards' },
    );
    flight.onfinish = () => onLand();
    return () => { flight.onfinish = null; flight.cancel(); };
  }, [ready, landingSpot, onLand]);

  if (!ready) return null;
  return (
    <div ref={flyer} className="mascot-flyby" aria-hidden="true" data-testid="mascot-flyby">
      <img src={ART} alt="" />
    </div>
  );
}
