import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <div className="container" style={{ padding: '5rem 0', textAlign: 'center', maxWidth: 560 }}>
      <img className="notfound-scene" src="/brand/cup-scene.webp" alt="" />
      <div style={{ fontSize: '6rem', fontWeight: 900, color: 'var(--brand)', lineHeight: 1, marginBottom: '1rem' }}>404</div>
      <h1 style={{ marginTop: 0 }}>That page is off the menu</h1>
      <p className="muted" style={{ fontSize: '1.05rem', marginBottom: '2rem' }}>The page you asked for is not here. The catalog, the portals and the handbook are.</p>
      <div style={{ display: 'flex', gap: '.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link to="/" className="btn">Home</Link>
        <Link to="/catalog" className="btn secondary">This month's catalog</Link>
        <Link to="/contact" className="btn secondary">Contact us</Link>
      </div>
    </div>
  );
}
