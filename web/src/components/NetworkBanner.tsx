/**
 * The Divinity Comics network banner: a strip of links to the sister sites,
 * served by IndieCrowdfund (https://indiecrowdfund.com/embed/network.js).
 * The loader fills any `[data-icf-network]` element with an iframe and keeps
 * its height in step; it reads no cookies. `data-adult="1"` shows the whole
 * network, the 18+ sites (NSFWComix, PlayTime) included: the owner wants every
 * site listed everywhere. It only looks for holders when it
 * runs, so in this single-page app we run it again each time the holder
 * mounts. Public pages only: the layout leaves it off the portals and the
 * pay page.
 */
import { useEffect, useRef } from 'react';

const SRC = 'https://indiecrowdfund.com/embed/network.js';

export function NetworkBanner({ theme = 'dark' }: { theme?: 'light' | 'dark' }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!holder.current || holder.current.getAttribute('data-icf-mounted')) return;
    const s = document.createElement('script');
    s.src = SRC; s.async = true;
    document.body.appendChild(s);
    return () => { s.remove(); };
  }, []);
  return <div ref={holder} className="network-banner" data-icf-network data-layout="strip" data-theme={theme} data-adult="1" data-exclude="comicbistro" data-from="comicbistro" />;
}
