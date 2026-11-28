/**
 * The few words-only pages: about and contact. The legal pages are in Legal.tsx.
 */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSeo } from '../lib/seo';

export function About() {
  useSeo({ title: 'About', description: 'Comic Bistro is a distributor for independent comics: a quarterly catalog, wholesale ordering for comic shops, printing to the count, and payouts for publishers.' });
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}><div className="grain" /><div className="container"><div className="eyebrow rise">About</div><h1 className="display-lg rise rise-1" style={{ margin: '.3rem 0' }}>Independent comics, served.</h1></div></section>
      <div className="container" style={{ padding: '1.5rem 1.25rem 4rem', maxWidth: 820 }}>
        <p className="lead">Comic Bistro is a distributor built for small publishers and the comic shops that stock them. Publishers list a book; it goes into a quarterly catalog; shops order it at wholesale; we print exactly what was ordered and ship it, or the publisher ships from a purchase order; everyone gets paid from one statement.</p>
        <p>No minimums and no warehouse of unsold copies. The catalog is juried: we read every submission and accept titles with two or three issues finished and quality that stands next to the mainstream, so a shop can order from it with confidence. A title with twelve orders prints twelve copies. A shop that orders ten books gets ten books, an invoice its point of sale can import, and tracking the moment the box leaves.</p>
        <div className="row" style={{ marginTop: '1.5rem' }}><Link to="/publishers" className="pbtn primary">For publishers</Link><Link to="/retailers" className="pbtn soft">For comic shops</Link></div>
      </div>
    </div>
  );
}

export function Contact() {
  useSeo({ title: 'Contact', description: 'Write to Comic Bistro.' });
  const [f, setF] = useState({ name: '', email: '', message: '' });
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setState('sending'); setErr('');
    try { await api.post('/contact', { ...f, subject: 'Comic Bistro contact' }); setState('sent'); } catch (x: any) { setErr(x?.message ?? 'Could not send'); setState('error'); }
  };
  return (
    <div className="pod">
      <div className="container" style={{ padding: '2.5rem 1.25rem 4rem', maxWidth: 720 }}>
        <div className="eyebrow">Contact</div>
        <h1 className="display-lg">Write to us</h1>
        <p className="lead">Publishers, shops, and anyone curious: we read everything.</p>
        {state === 'sent' ? <div className="notice info">Thanks. We will reply to {f.email}.</div> : (
          <form onSubmit={submit} className="panel" style={{ marginTop: '1rem' }}>
            <div className="form-grid">
              <div className="field"><label>Name</label><input className="inp" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
              <div className="field"><label>Email</label><input className="inp" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
              <div className="field span-2"><label>Message</label><textarea className="inp" rows={6} required value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></div>
            </div>
            {err && <div className="notice bad" style={{ marginTop: '.75rem' }}>{err}</div>}
            <button className="pbtn primary" style={{ marginTop: '.75rem' }} disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send'}</button>
          </form>
        )}
      </div>
    </div>
  );
}
