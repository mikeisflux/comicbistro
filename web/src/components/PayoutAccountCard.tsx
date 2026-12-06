/**
 * How someone is paid: a publisher or a manager. Used by the person
 * themselves (publisher portal, a manager's My commission page) and by staff
 * on their behalf (the publisher's page, the manager's page).
 *
 * Once saved, nobody is shown full numbers here, the owner included: the
 * server keeps them encrypted and returns only the bank's name and the last
 * four digits. An admin can reveal them to send a payment; each look is logged.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { Help } from './Tips';

interface Summary {
  exists: boolean; method: string | null; methodLabel: string | null; payeeName: string; display: string; last4: string | null; bankName: string | null; accountType: string | null;
  address: { line1: string; line2: string; city: string; state: string; postalCode: string; country: string };
  taxName: string; taxClass: string; taxIdLast4: string | null; ready: boolean; updatedAt: string | null; updatedBy: string | null;
}
interface Details { method: string; payeeName: string; bankName: string; accountType: string; routingNumber: string; accountNumber: string; paypalEmail: string; zelleContact: string; otherInstructions: string; line1: string; line2: string; city: string; state: string; postalCode: string; country: string; taxName: string; taxClass: string; taxId: string }
interface LogRow { action: string; actorEmail: string | null; createdAt: string }

const METHODS: [string, string][] = [['bank', 'Bank transfer (ACH)'], ['paypal', 'PayPal'], ['zelle', 'Zelle'], ['check', 'Mailed check'], ['other', 'Other']];
const TAX_CLASSES = ['Individual / sole proprietor', 'LLC', 'C corporation', 'S corporation', 'Partnership', 'Nonprofit', 'Other'];
const blank = { method: '', payeeName: '', bankName: '', accountType: 'checking', routingNumber: '', accountNumber: '', accountNumber2: '', paypalEmail: '', zelleContact: '', otherInstructions: '', line1: '', line2: '', city: '', state: '', postalCode: '', taxName: '', taxClass: '', taxId: '' };
const msg = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'That did not work.');
const when = (s: string) => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const box: React.CSSProperties = { border: '1px solid rgba(0,0,0,.12)', borderRadius: 10, padding: '1rem 1.1rem', background: '#fff', color: '#1a1a1a' };
const inp: React.CSSProperties = { display: 'block', width: '100%', padding: '.55rem .65rem', border: '1px solid rgba(0,0,0,.2)', borderRadius: 6, font: 'inherit', background: '#fff', color: '#1a1a1a', boxSizing: 'border-box' };
const lab: React.CSSProperties = { display: 'block', fontSize: '.8rem', fontWeight: 600, margin: '0 0 .2rem', textTransform: 'none', letterSpacing: 0, color: '#3b3b3b' };
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '.7rem' };
const btnP: React.CSSProperties = { padding: '.55rem 1rem', borderRadius: 6, border: '1px solid #C8871A', background: '#C8871A', color: '#1A1208', fontWeight: 700, cursor: 'pointer', font: 'inherit' };
const btnS: React.CSSProperties = { ...btnP, background: '#fff', color: '#8a5a0c' };

/**
 * `path` is the API path for this account: GET reads the masked summary,
 * PUT saves. `reveal` adds the admin's "show full details" button (POST path/reveal).
 */
export function PayoutAccountCard({ path, who, reveal = false, onSaved }: { path: string; who: 'you' | string; reveal?: boolean; onSaved?: () => void }) {
  const [acct, setAcct] = useState<Summary | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [canReveal, setCanReveal] = useState(false);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState<Details | null>(null);
  const mine = who === 'you';

  const load = useCallback(async () => {
    try { const r = await api.get<{ account: Summary; log?: LogRow[]; canReveal?: boolean }>(path); setAcct(r.account); setLog(r.log ?? []); setCanReveal(Boolean(r.canReveal)); setErr(null); }
    catch (e) { setErr(msg(e)); }
  }, [path]);
  useEffect(() => { setFull(null); setEditing(false); void load(); }, [load]);

  const start = () => {
    setF({ ...blank, method: acct?.method ?? '', payeeName: acct?.payeeName ?? '', bankName: acct?.bankName ?? '', accountType: acct?.accountType ?? 'checking', line1: acct?.address.line1 ?? '', line2: acct?.address.line2 ?? '', city: acct?.address.city ?? '', state: acct?.address.state ?? '', postalCode: acct?.address.postalCode ?? '', taxName: acct?.taxName ?? '', taxClass: acct?.taxClass ?? '' });
    setErr(null); setNote(null); setEditing(true);
  };
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    if (f.method === 'bank' && f.accountNumber && f.accountNumber.replace(/\D/g, '') !== f.accountNumber2.replace(/\D/g, '')) { setErr('The two account numbers do not match.'); return; }
    setBusy(true); setErr(null);
    try {
      const { accountNumber2: _drop, ...body } = f; void _drop;
      const r = await api.put<{ account: Summary }>(path, body);
      setAcct(r.account); setEditing(false); setFull(null); setNote('Saved. The details are encrypted and only the last four digits are shown from now on.');
      await load(); onSaved?.();
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  const show = async () => {
    setBusy(true);
    try { const r = await api.post<{ details: Details }>(`${path}/reveal`); setFull(r.details); await load(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };

  if (!acct) return <div style={box} data-testid="payout-account">{err ? <span style={{ color: '#b91c1c' }}>{err}</span> : 'Loading…'}</div>;
  const keeps = acct.exists && acct.method === f.method;
  return (
    <div style={box} data-testid="payout-account">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '.75rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <h3 style={{ margin: 0 }}>{mine ? 'How you get paid' : 'Payout details'}</h3>
          <p style={{ margin: '.3rem 0 0', fontSize: '.85rem', color: '#555', maxWidth: 640 }}>{mine ? 'Tell us where to send your money. Your details are encrypted when you save them. After that nobody is shown the full numbers on this page, you included: to change them, type them again.' : `Where ${who}'s money goes. Stored encrypted; only the last four digits show here.`}</p>
        </div>
        {!editing && <button style={acct.exists ? btnS : btnP} onClick={start} data-testid="payout-edit" data-tip={acct.exists ? 'Replace what is on file. Saved numbers are never shown in full, so type any number you want to change.' : 'Enter where payouts should be sent. Nothing can be paid until this is on file.'}>{acct.exists ? 'Change' : 'Add payout details'}</button>}
      </div>

      {!editing && (acct.exists ? (
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '.3rem 1rem', margin: '.9rem 0 0', fontSize: '.92rem' }} data-testid="payout-summary">
          <dt style={{ color: '#666' }}>Paid by</dt><dd style={{ margin: 0 }}><strong>{acct.methodLabel}</strong></dd>
          <dt style={{ color: '#666' }}>Pay to</dt><dd style={{ margin: 0 }}>{acct.payeeName}</dd>
          <dt style={{ color: '#666' }} data-tip="Only the last four digits are shown once the details are saved.">Account</dt><dd style={{ margin: 0 }}>{acct.display}{acct.accountType ? ` (${acct.accountType})` : ''}</dd>
          {(acct.address.line1 || acct.address.city) && <><dt style={{ color: '#666' }}>Address</dt><dd style={{ margin: 0 }}>{[acct.address.line1, acct.address.line2, acct.address.city, acct.address.state, acct.address.postalCode].filter(Boolean).join(', ')}</dd></>}
          <dt style={{ color: '#666' }} data-tip="The name, classification and tax ID used for the year-end tax form.">Tax details</dt><dd style={{ margin: 0 }}>{acct.taxIdLast4 ? `${acct.taxName || acct.payeeName}${acct.taxClass ? `, ${acct.taxClass}` : ''}, tax ID ending ${acct.taxIdLast4}` : <span style={{ color: '#b45309' }}>No tax ID on file yet</span>}</dd>
          {!acct.ready && <><dt></dt><dd style={{ margin: 0, color: '#b45309' }}>Something is missing. Choose Change and complete it.</dd></>}
          {acct.updatedAt && <><dt style={{ color: '#666' }}>Last saved</dt><dd style={{ margin: 0, color: '#666' }}>{when(acct.updatedAt)}{!mine && acct.updatedBy ? ` by ${acct.updatedBy}` : ''}</dd></>}
        </dl>
      ) : <p style={{ margin: '.9rem 0 0', color: '#b45309' }} data-testid="payout-missing">{mine ? 'We have nothing on file yet, so we cannot pay you. Add your payout details.' : 'Nothing on file yet. They can enter it themselves, or you can enter it for them.'}</p>)}

      {note && !editing && <p style={{ margin: '.75rem 0 0', color: '#15803d', fontSize: '.88rem' }}>{note}</p>}

      {editing && (
        <div style={{ marginTop: '1rem', display: 'grid', gap: '.9rem' }} data-testid="payout-form">
          <div style={grid}>
            <div><label style={lab}>How to pay <Help tip="The fields below change with the method you choose." /></label><select style={inp} value={f.method} onChange={set('method')} aria-label="Payout method">{<option value="">Choose…</option>}{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div><label style={lab}>Pay to (name on the account or check)</label><input style={inp} value={f.payeeName} onChange={set('payeeName')} aria-label="Payee name" autoComplete="off" /></div>
          </div>
          {f.method === 'bank' && (
            <div style={grid}>
              <div><label style={lab}>Bank name</label><input style={inp} value={f.bankName} onChange={set('bankName')} aria-label="Bank name" autoComplete="off" /></div>
              <div><label style={lab}>Account type</label><select style={inp} value={f.accountType} onChange={set('accountType')} aria-label="Account type"><option value="checking">Checking</option><option value="savings">Savings</option></select></div>
              <div><label style={lab}>Routing number (9 digits) <Help tip="The 9-digit number that identifies the bank, printed at the bottom left of a check." /></label><input style={inp} inputMode="numeric" value={f.routingNumber} onChange={set('routingNumber')} placeholder={keeps ? 'Leave blank to keep the one on file' : ''} aria-label="Routing number" autoComplete="off" /></div>
              <div><label style={lab}>Account number <Help tip="Hidden as you type and stored encrypted. Only the last four digits are shown after saving." /></label><input style={inp} inputMode="numeric" type="password" value={f.accountNumber} onChange={set('accountNumber')} placeholder={keeps && acct.last4 ? `Leave blank to keep ····${acct.last4}` : ''} aria-label="Account number" autoComplete="new-password" /></div>
              <div><label style={lab}>Account number again <Help tip="Type it a second time. Saving is refused if the two numbers differ." /></label><input style={inp} inputMode="numeric" type="password" value={f.accountNumber2} onChange={set('accountNumber2')} aria-label="Confirm account number" autoComplete="new-password" /></div>
            </div>
          )}
          {f.method === 'paypal' && <div style={grid}><div><label style={lab}>PayPal email address</label><input style={inp} type="email" value={f.paypalEmail} onChange={set('paypalEmail')} placeholder={keeps ? 'Leave blank to keep the one on file' : ''} aria-label="PayPal email" autoComplete="off" /></div></div>}
          {f.method === 'zelle' && <div style={grid}><div><label style={lab}>Email or mobile number registered with Zelle</label><input style={inp} value={f.zelleContact} onChange={set('zelleContact')} placeholder={keeps ? 'Leave blank to keep the one on file' : ''} aria-label="Zelle contact" autoComplete="off" /></div></div>}
          {f.method === 'other' && <div><label style={lab}>How should we pay?</label><textarea style={{ ...inp, minHeight: 70 }} value={f.otherInstructions} onChange={set('otherInstructions')} placeholder={keeps ? 'Leave blank to keep what is on file' : ''} aria-label="Other instructions" /></div>}
          {f.method && (
            <>
              <div>
                <strong style={{ fontSize: '.9rem' }}>{f.method === 'check' ? 'Where to mail the check' : 'Mailing address'}</strong>
                <div style={{ ...grid, marginTop: '.4rem' }}>
                  <div><label style={lab}>Street address</label><input style={inp} value={f.line1} onChange={set('line1')} aria-label="Payout address line 1" /></div>
                  <div><label style={lab}>Suite, unit (optional)</label><input style={inp} value={f.line2} onChange={set('line2')} aria-label="Payout address line 2" /></div>
                  <div><label style={lab}>City</label><input style={inp} value={f.city} onChange={set('city')} aria-label="Payout city" /></div>
                  <div><label style={lab}>State</label><input style={inp} value={f.state} onChange={set('state')} aria-label="Payout state" /></div>
                  <div><label style={lab}>ZIP</label><input style={inp} value={f.postalCode} onChange={set('postalCode')} aria-label="Payout ZIP" /></div>
                </div>
              </div>
              <div>
                <strong style={{ fontSize: '.9rem' }}>For the tax form (1099) <Help tip="Used for the year-end tax form. Stored encrypted; only the last four digits of the tax ID are shown later." /></strong>
                <div style={{ ...grid, marginTop: '.4rem' }}>
                  <div><label style={lab}>Legal name <Help tip="The name the tax ID is registered to. It can differ from the payee name." /></label><input style={inp} value={f.taxName} onChange={set('taxName')} aria-label="Tax legal name" autoComplete="off" /></div>
                  <div><label style={lab}>Tax classification</label><select style={inp} value={f.taxClass} onChange={set('taxClass')} aria-label="Tax classification"><option value="">Choose…</option>{TAX_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
                  <div><label style={lab}>SSN or EIN <Help tip="Nine digits: a Social Security number for an individual, or an Employer Identification Number for a business." /></label><input style={inp} inputMode="numeric" type="password" value={f.taxId} onChange={set('taxId')} placeholder={acct.taxIdLast4 ? `Leave blank to keep ····${acct.taxIdLast4}` : 'Nine digits'} aria-label="Tax ID" autoComplete="new-password" /></div>
                </div>
              </div>
            </>
          )}
          {err && <div style={{ color: '#b91c1c', fontSize: '.9rem' }} data-testid="payout-error">{err}</div>}
          <div style={{ display: 'flex', gap: '.5rem' }}><button style={btnP} disabled={busy || !f.method} onClick={() => void save()} data-testid="payout-save" data-tip={!f.method ? 'Choose how to pay first.' : 'Encrypts and saves these details. Full numbers are not shown again on this page.'}>{busy ? 'Saving…' : 'Save payout details'}</button><button style={btnS} data-tip="Close the form without saving. What is on file stays as it is." onClick={() => { setEditing(false); setErr(null); }}>Cancel</button></div>
        </div>
      )}

      {reveal && canReveal && acct.exists && !editing && (
        <div style={{ marginTop: '1rem', paddingTop: '.9rem', borderTop: '1px dashed rgba(0,0,0,.15)' }}>
          {!full ? <button style={btnS} disabled={busy} onClick={() => void show()} data-testid="payout-reveal" data-tip="Shows the full account and tax numbers. Each look is logged with your name and the time.">Show full details to send a payment</button> : (
            <div data-testid="payout-full" style={{ background: '#fffbeb', border: '1px solid #f3d38a', borderRadius: 8, padding: '.8rem 1rem', fontSize: '.92rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '.5rem' }}><strong>Full details</strong><button style={{ ...btnS, padding: '.25rem .6rem' }} data-tip="Hide the full numbers again. The look stays in the log." onClick={() => setFull(null)}>Hide</button></div>
              <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '.25rem 1rem', margin: '.5rem 0 0' }}>
                <dt>Pay to</dt><dd style={{ margin: 0 }}>{full.payeeName}</dd>
                {full.method === 'bank' && <><dt>Bank</dt><dd style={{ margin: 0 }}>{full.bankName} ({full.accountType})</dd><dt>Routing</dt><dd style={{ margin: 0 }}><code>{full.routingNumber}</code></dd><dt>Account</dt><dd style={{ margin: 0 }}><code>{full.accountNumber}</code></dd></>}
                {full.method === 'paypal' && <><dt>PayPal</dt><dd style={{ margin: 0 }}>{full.paypalEmail}</dd></>}
                {full.method === 'zelle' && <><dt>Zelle</dt><dd style={{ margin: 0 }}>{full.zelleContact}</dd></>}
                {full.method === 'other' && <><dt>Instructions</dt><dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{full.otherInstructions}</dd></>}
                {full.line1 && <><dt>Address</dt><dd style={{ margin: 0 }}>{[full.line1, full.line2, full.city, full.state, full.postalCode].filter(Boolean).join(', ')}</dd></>}
                {full.taxId && <><dt>Tax ID</dt><dd style={{ margin: 0 }}><code>{full.taxId}</code> ({full.taxName || full.payeeName}{full.taxClass ? `, ${full.taxClass}` : ''})</dd></>}
              </dl>
              <p style={{ margin: '.5rem 0 0', fontSize: '.8rem', color: '#7c5a10' }}>This look has been recorded with your name and the time.</p>
            </div>
          )}
          {log.length > 0 && <details style={{ marginTop: '.6rem', fontSize: '.82rem', color: '#555' }}><summary style={{ cursor: 'pointer' }} data-tip="Every time these details were entered, changed or viewed in full, with who and when.">Who has saved or looked at these details ({log.length})</summary><ul style={{ margin: '.4rem 0 0', paddingLeft: '1.1rem' }}>{log.map((l, i) => <li key={i}>{when(l.createdAt)}: {l.actorEmail ?? 'unknown'} {l.action === 'viewed' ? 'looked at the full details' : l.action === 'created' ? 'entered them' : 'changed them'}</li>)}</ul></details>}
        </div>
      )}
    </div>
  );
}
