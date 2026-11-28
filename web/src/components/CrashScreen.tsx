/**
 * What a visitor sees when a page throws: a plain apology and a way forward,
 * instead of the router's developer error. The crash is sent to Sentinel
 * (/admin/sentinel) so staff see it without anyone having to report it.
 */
import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { reportError } from '../lib/sentinel';

export function CrashScreen() {
  const error = useRouteError();
  useEffect(() => { reportError('crash', error); }, [error]);
  const admin = window.location.pathname.startsWith('/admin');
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', background: '#f6ecda', color: '#2b1a10', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ maxWidth: 520, textAlign: 'center' }} data-testid="crash-screen">
        <img src="/brand/mascot-head.png" alt="" width={96} height={96} style={{ marginBottom: '.75rem' }} />
        <h1 style={{ margin: '0 0 .5rem', fontSize: '1.6rem' }}>Something went wrong on this page</h1>
        <p style={{ margin: '0 0 1.25rem', lineHeight: 1.5 }}>That is our fault, not yours. The problem has been reported to our team automatically. Try again, or head back and carry on from there.</p>
        <div style={{ display: 'flex', gap: '.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button onClick={() => window.location.reload()} style={{ padding: '.65rem 1.1rem', borderRadius: 8, border: 0, background: '#2b1a10', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Try again</button>
          <a href={admin ? '/admin' : '/'} style={{ padding: '.65rem 1.1rem', borderRadius: 8, border: '1px solid #2b1a10', color: '#2b1a10', fontWeight: 600, textDecoration: 'none' }}>{admin ? 'Back to admin' : 'Back to the home page'}</a>
        </div>
      </div>
    </div>
  );
}
