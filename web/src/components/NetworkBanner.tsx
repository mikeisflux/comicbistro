/**
 * The Divinity Comics network banner: a strip of links to the sister sites,
 * served by IndieCrowdfund (https://indiecrowdfund.com/embed/network.js).
 * The loader fills any `[data-icf-network]` element with an iframe and keeps
 * its height in step; it reads no cookies. It only looks for holders when it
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
  return <div ref={holder} className="network-banner" data-icf-network data-layout="strip" data-theme={theme} data-exclude="comicbistro" data-from="comicbistro" />;
}
