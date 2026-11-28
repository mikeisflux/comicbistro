import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * The Divinity Comics network banner: a strip of chips linking to the other
 * sites, served by IndieCrowdfund. The loader fills this div with an iframe
 * and keeps its height in step, so the script is loaded once (after the div
 * exists) and the div stays mounted across client-side navigation; it is
 * only hidden in the portals, which should stay free of it.
 */
const SRC = 'https://indiecrowdfund.com/embed/network.js';

export function NetworkStrip({ hideOn }: { hideOn: RegExp }) {
  const { pathname } = useLocation();
  useEffect(() => {
    if (document.querySelector(`script[src="${SRC}"]`)) return;
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    document.body.appendChild(s);
  }, []);
  return (
    <div className="network-strip" style={hideOn.test(pathname) ? { display: 'none' } : undefined}>
      <div data-icf-network data-layout="strip" data-theme="dark" data-exclude="comicbistro" data-from="comicbistro" />
    </div>
  );
}
