/**
 * The site shell: the Comic Bistro header (wordmark, the few public pages,
 * the doors into the portals) and the footer. Everything public renders
 * inside it; the admin has its own shell (AdminLayout).
 */
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { isPodStaff } from '../lib/view-as';
import { MascotFlyby } from './MascotFlyby';

export function BistroLayout() {
  const { user, loaded, load, logout } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const staff = isPodStaff(user);
  const links = (
    <>
      <NavLink to="/catalog">Catalog</NavLink>
      <NavLink to="/publishers">For publishers</NavLink>
      <NavLink to="/retailers">For comic shops</NavLink>
      <NavLink to="/handbook">Handbook</NavLink>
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
      <MascotFlyby />
      <header className="cb-header">
        <div className="container">
          <Link to="/" className="cb-wordmark" aria-label="Comic Bistro home">
            <img className="cb-mascot" src="/brand/mascot-head.webp" alt="" width={40} height={40} />
            <span className="cb-word cb-word-1">Comic</span><span className="cb-word cb-word-2">Bistro</span>
            <span className="cb-hex" aria-hidden="true" />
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
            <div className="cb-wordmark small"><img className="cb-mascot" src="/brand/mascot-head.webp" alt="" width={32} height={32} loading="lazy" /><span className="cb-word cb-word-1">Comic</span><span className="cb-word cb-word-2">Bistro</span></div>
            <p className="dim">Independent comics, served to every shop. A monthly catalog, wholesale ordering, printing to the count, and payouts that add up.</p>
          </div>
          <div>
            <h4>Publishers</h4>
            <ul>
              <li><Link to="/publishers">How it works</Link></li>
              <li><Link to="/apply?as=publisher">Apply to list</Link></li>
              <li><Link to="/handbook">Publisher handbook</Link></li>
              <li><Link to="/specs">File specs</Link></li>
              <li><Link to="/publisher">Publisher portal</Link></li>
            </ul>
          </div>
          <div>
            <h4>Comic shops</h4>
            <ul>
              <li><Link to="/retailers">Wholesale terms</Link></li>
              <li><Link to="/apply?as=retailer">Open an account</Link></li>
              <li><Link to="/catalog">This month's catalog</Link></li>
              <li><Link to="/pos">Works with your POS</Link></li>
              <li><Link to="/retailer">Wholesale portal</Link></li>
            </ul>
          </div>
          <div>
            <h4>Comic Bistro</h4>
            <ul>
              <li><Link to="/about">About</Link></li>
              <li><Link to="/contact">Contact</Link></li>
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
        <div className="container cb-copy">© {new Date().getFullYear()} Comic Bistro. All rights reserved.</div>
      </footer>
    </>
  );
}
