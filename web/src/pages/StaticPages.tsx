/**
 * The few words-only pages: about, terms, contact.
 */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSeo } from '../lib/seo';

export function About() {
  useSeo({ title: 'About', description: 'Comic Bistro is a distributor for independent comics: a monthly catalog, wholesale ordering for comic shops, printing to the count, and payouts for publishers.' });
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '3rem 0 2rem' }}><div className="grain" /><div className="container"><div className="eyebrow rise">About</div><h1 className="display-lg rise rise-1" style={{ margin: '.3rem 0' }}>Independent comics, served.</h1></div></section>
      <div className="container" style={{ padding: '1.5rem 1.25rem 4rem', maxWidth: 820 }}>
        <p className="lead">Comic Bistro is a distributor built for small publishers and the comic shops that stock them. Publishers list a book; it goes into a monthly catalog; shops order it at wholesale; we print exactly what was ordered and ship it, or the publisher ships from a purchase order; everyone gets paid from one statement.</p>
        <p>No minimums, no warehouse of unsold copies, no gatekeeping. A title with twelve orders prints twelve copies. A shop that orders ten books gets ten books, an invoice its point of sale can import, and tracking the moment the box leaves.</p>
        <div className="row" style={{ marginTop: '1.5rem' }}><Link to="/publishers" className="pbtn primary">For publishers</Link><Link to="/retailers" className="pbtn soft">For comic shops</Link></div>
      </div>
    </div>
  );
}

export function Terms() {
  useSeo({ title: 'Terms', noindex: true });
  return (
    <div className="pod">
      <div className="container" style={{ padding: '2.5rem 1.25rem 4rem', maxWidth: 820 }}>
        <h1 className="display-lg">Terms</h1>
        <h3>Publishers</h3>
        <p>By listing a title you confirm you hold the rights to publish and distribute it and that its files are yours to print. Wholesale revenue is credited to your statement net of our commission and, for titles we print, the printing charge at the rate shown on the listing before you submit it. Statements are issued per catalog cycle and paid by the method on your profile.</p>
        <h3>Comic shops</h3>
        <p>Wholesale orders are placed against a catalog and are final at the final order cutoff. Shipping is billed at cost when the order ships unless a flat rate is shown. Payment is due on the invoice; returns and damage claims are accepted within the allowance shown on your account and become store credit.</p>
        <h3>Everyone</h3>
        <p>Accounts are personal to the publisher or shop they belong to. We may suspend an account that is used to defraud another party. These terms are governed by the laws of the State of Indiana.</p>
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
