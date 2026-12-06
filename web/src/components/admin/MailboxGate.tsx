/**
 * The first time a manager opens the admin without an address of their own, they are asked to
 * approve it: first initial and last name at our domain. Nothing else opens until they do.
 */
import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { api } from '../../api/client';

interface State { mailbox: string | null; proposed: string | null; needed: boolean; shared: string | null }

export function MailboxGate() {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void api.get<State>('/admin/mailbox').then(setS).catch(() => undefined); }, []);
  if (!s?.needed || !s.proposed) return null;
  const approve = async () => {
    setBusy(true); setErr(null);
    // The page reloads so the menu and the inbox pick the new address up.
    try { await api.post('/admin/mailbox/approve', {}); window.location.assign('/admin/email'); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save. Try again.'); setBusy(false); }
  };
  return (
    <div className="mailbox-gate" role="dialog" aria-modal="true" aria-labelledby="mailbox-gate-title" data-testid="mailbox-gate">
      <div className="mailbox-gate-card">
        <span className="mailbox-gate-icon"><Mail size={26} /></span>
        <h2 id="mailbox-gate-title">Your Comic Bistro email address</h2>
        <p>Every manager now has a private mailbox. This is yours:</p>
        <div className="mailbox-gate-address" data-testid="mailbox-proposed">{s.proposed}</div>
        <ul>
          <li>Mail sent to it lands in your own inbox under Email. Other managers cannot read it.</li>
          <li>Your CRM invitations and your replies go out from it.</li>
          <li>You can switch between it and the shared inbox{s.shared ? ` (${s.shared})` : ''} at any time.</li>
        </ul>
        {err && <p className="mailbox-gate-err" role="alert">{err}</p>}
        <button type="button" className="btn" disabled={busy} onClick={() => void approve()} data-testid="mailbox-approve">{busy ? 'Saving…' : 'Approve this address'}</button>
        <p className="muted">Something wrong with it? Approve it to get started, then ask an admin to change it under Users &amp; access.</p>
      </div>
    </div>
  );
}
