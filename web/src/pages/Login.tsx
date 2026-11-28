import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { useSeo } from '../lib/seo';

export function Login() {
  useSeo({ title: 'Sign in', noindex: true });
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirect = params.get('redirect') ?? '/';

  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      navigate(redirect);
    } catch (err: any) {
      setError(err.message ?? 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-box">
      <h1>Log in</h1>
      {params.get('verified') && <div className="admin-card" style={{ background: '#d4f5dc', border: '1px solid #166534', margin: '0 0 1rem' }} data-testid="verified-note">Your email address is confirmed. Log in to continue.</div>}
      {params.get('verify') === 'expired' && <div className="error" style={{ marginBottom: '1rem' }}>That confirmation link has expired or was already replaced. Log in and we can send you a new one from your account page.</div>}
      {params.get('expired') && <div className="error" style={{ marginBottom: '1rem' }}>That sign-in link has expired. Log in with your password, or use “Forgot your password?” to get a new link.</div>}
      {params.get('disabled') && <div className="error" style={{ marginBottom: '1rem' }}>This account has been disabled. Contact us if you think that is a mistake.</div>}
      <form onSubmit={onSubmit}>
        <label htmlFor="login-1">Email</label>
        <input id="login-1" type="email" autoComplete="email" inputMode="email" value={email} required onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="login-2">Password</label>
        <input id="login-2" type="password" autoComplete="current-password" value={password} required onChange={(e) => setPassword(e.target.value)} />
        <div style={{ textAlign: 'right', marginTop: '.4rem' }}><Link to="/forgot-password" style={{ fontSize: '.9rem' }} data-testid="forgot-link">Forgot your password?</Link></div>
        {error && <div className="error">{error}</div>}
        <button className="btn" style={{ width: '100%', marginTop: '1rem' }} disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p style={{ marginTop: '1rem' }} className="muted">
        No account? <Link to="/register">Register</Link>
      </p>
    </div>
  );
}
