/**
 * The site shell: the Comic Bistro header (wordmark, the few public pages,
 * the doors into the portals) and the footer. Everything public renders
 * inside it; the admin has its own shell (AdminLayout).
 */
import { NetworkBanner } from './NetworkBanner';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { isPodStaff } from '../lib/view-as';
import { MascotFlyby } from './MascotFlyby';
import { api } from '../api/client';
import { cartCount, useCart } from '../store/cart';

export function BistroLayout() {
  const { user, loaded, load, logout } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);
  useEffect(() => { setOpen(false); }, [pathname]);
  // The mascot sits beside the logo. On the home page she flies in first and
  // lands there (MascotFlyby); until she lands her spot is held but empty.
  const beeSpot = useRef<HTMLImageElement>(null);
  const wantsFlight = () => pathname === '/' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [flying, setFlying] = useState(wantsFlight);
  useEffect(() => {
    setFlying(wantsFlight());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  const land = useCallback(() => setFlying(false), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const staff = isPodStaff(user);
  const inCart = cartCount(useCart((s) => s.lines));
  const links = (
    <>
      <NavLink to="/catalog">Catalog</NavLink>
      <NavLink to="/publishers">For publishers</NavLink>
      <NavLink to="/retailers">For comic shops</NavLink>
      <NavLink to="/directory">Directory</NavLink>
      <NavLink to="/handbook">Handbook</NavLink>
      <NavLink to="/shop">Shop{inCart ? ` (${inCart})` : ''}</NavLink>
    </>
  );
  const doors = user ? (
    <>
      {(user.partner || staff) && <Link to="/publisher" className="door">Publisher portal</Link>}
      {(user.retailer || staff) && <Link to="/retailer" className="door">Wholesale</Link>}
      {(user.role === 'ADMIN' || user.role === 'STAFF') && <Link to="/admin" className="door">Admin</Link>}
      <Link to="/account" className="door quiet" title={user.email}>Account</Link>
      <button className="door quiet" onClick={() => void logout()}>Log out</button>
    </>
  ) : (
    <>
      <Link to="/login" className="door quiet">Sign in</Link>
      <Link to="/apply" className="door hot">Apply</Link>
    </>
  );
  return (
    <>
      {flying && <MascotFlyby landingSpot={beeSpot} onLand={land} />}
      <header className="cb-header">
        <div className="container">
          <Link to="/" className="cb-wordmark" aria-label="Comic Bistro home">
            <img ref={beeSpot} className={`cb-bee${flying ? ' away' : ''}`} src="/brand/mascot-fly.webp" alt="" width={1000} height={667} data-testid="mascot-landed" />
            <img className="cb-logo" src="/brand/logo.webp" alt="Comic Bistro" width={1200} height={368} />
          </Link>
          <nav className="cb-nav">{links}</nav>
          <div className="cb-doors">{doors}</div>
          <button className="cb-menu" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? '✕' : '☰'}</button>
        </div>
        {open && (
          <div className="cb-sheet" role="dialog" aria-modal="true" aria-label="Menu">
            <nav className="cb-nav vertical">{links}</nav>
            <div className="cb-doors vertical">{doors}</div>
          </div>
        )}
      </header>
      <main className="cb-main">
        <Outlet />
      </main>
      <footer className="cb-footer">
        <div className="container cols">
          <div>
            <div className="cb-wordmark small"><img className="cb-mascot" src="/brand/mascot-head.webp" alt="" width={32} height={32} loading="lazy" /><img className="cb-logo" src="/brand/logo.webp" alt="Comic Bistro" width={1200} height={368} loading="lazy" /></div>
            <p className="dim">Independent comics, served to every shop. A quarterly catalog, wholesale ordering, printing to the count, and payouts that add up.</p>
          </div>
          <div>
            <h4>Publishers</h4>
            <ul>
              <li><Link to="/publishers">How it works</Link></li>
              <li><Link to="/directory/publishers">Our publishers</Link></li>
              <li><Link to="/apply?as=publisher">Apply to list</Link></li>
              <li><Link to="/info?as=publisher">Request information</Link></li>
              <li><Link to="/handbook">Publisher handbook</Link></li>
              <li><Link to="/file-prep">File prep guide</Link></li>
              <li><Link to="/file-check">File Checker</Link></li>
              <li><Link to="/specs">File specs</Link></li>
              <li><Link to="/publisher">Publisher portal</Link></li>
            </ul>
          </div>
          <div>
            <h4>Comic shops</h4>
            <ul>
              <li><Link to="/retailers">Wholesale terms</Link></li>
              <li><Link to="/directory/shops">Shops we serve</Link></li>
              <li><Link to="/apply?as=retailer">Open an account</Link></li>
              <li><Link to="/info?as=retailer">Request information</Link></li>
              <li><Link to="/catalog">The current catalog</Link></li>
              <li><Link to="/pos">Works with your POS</Link></li>
              <li><Link to="/retailer">Wholesale portal</Link></li>
            </ul>
          </div>
          <div>
            <h4>Comic Bistro</h4>
            <ul>
              <li><Link to="/about">About</Link></li>
              <li><Link to="/press">Press</Link></li>
              <li><Link to="/contact">Contact</Link></li>
              <li><Link to="/shop">Shop</Link></li>
              <li><Link to="/login">Sign in</Link></li>
            </ul>
          </div>
          <div>
            <h4>Legal</h4>
            <ul>
              <li><Link to="/terms">Terms of Service</Link></li>
              <li><Link to="/privacy">Privacy Policy</Link></li>
              <li><Link to="/returns">Returns &amp; Refunds</Link></li>
              <li><Link to="/copyright">Copyright &amp; Content</Link></li>
            </ul>
          </div>
        </div>
        {/* Sister sites, on public pages only: not the portals, the cart or the pay page. */}
        {!/^\/(publisher|retailer|partner|order|account|login|register|shop\/cart)(\/|$)/.test(pathname) && <div className="container" style={{ padding: '1rem 1.25rem 0' }}><NetworkBanner theme="dark" /></div>}
        <div className="container cb-copy">© {new Date().getFullYear()} Comic Bistro. All rights reserved.</div>
      </footer>
    </>
  );
}
