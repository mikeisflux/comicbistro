/**
 * /admin/managers: the managers under the joint venture agreement, in one
 * place. Who they are, where each stands in the rotation, what each has
 * earned and been paid, the monthly statements, how each is paid, and which
 * comic shops belong to whom. Owners (admins) and staff holding Accounting
 * see this; a manager never does, and sees only their own figures under
 * My commission.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatMoney } from '../../api/client';
import { errorMessage, useConfirm, useToast } from '../../components/admin/ui';
import { PayoutAccountCard } from '../../components/PayoutAccountCard';
import { ManagerPage, ShopsTab, accountingPresets } from './Accounting';
import { MonthlyStatements } from './AccountingExtras';
import { Help } from '../../components/Tips';

const TAB_TIP: Record<Tab, string> = {
  managers: 'Who the managers are, what each has earned and been paid, and adding a new one.',
  statements: 'One statement per manager per month, to pay by the 15th of the next month.',
  shops: 'The order new shops are dealt out in, the default manager and which manager each shop has.',
};
const BADGE_TIP: Record<string, string> = {
  'owner / admin': 'This person is also an admin of the site.',
  'default manager': 'Earns on any shop that has no manager of its own.',
  'account disabled': 'Their login is switched off under Users and access.',
  'has not signed in yet': 'They were invited and have not set a password yet.',
  'gets the next shop': 'The next shop that signs up on its own and is approved goes to them.',
  'not in the rotation': 'They get no new shops by rotation. They keep the shops they have.',
};

type Tab = 'managers' | 'statements' | 'shops';
const TABS: [Tab, string][] = [['managers', 'Managers'], ['statements', 'Monthly statements'], ['shops', 'Shops & rotation']];

interface Row {
  id: string | null; name: string; email: string | null; isDefault: boolean; shops: number;
  earnedCents: number; paidCents: number; balanceCents: number; pendingCents: number;
  role: string | null; active: boolean; isManager: boolean; activated: boolean; lastLoginAt: string | null;
  inRotation: boolean; rotationPosition: number; isNext: boolean;
  payoutDisplay: string; payoutReady: boolean; taxFormOnFile: boolean; statementDueCents: number; statementLateCents: number;
}
interface Person { id: string; firstName: string | null; lastName: string | null; email: string; role: string }
interface Detail {
  user: { id: string; firstName: string | null; lastName: string | null; email: string; role: string; active: boolean; isManager: boolean; passwordSetAt: string | null; lastLoginAt: string | null; createdAt: string };
  profile: { taxFormOnFile: boolean; startedOn: string; phone: string; notes: string };
  inRotation: boolean; rotationPosition: number; isDefault: boolean; shops: unknown[];
}
const nameOf = (p: { firstName: string | null; lastName: string | null; email: string }) => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email;
const badge = (text: string, tone: 'ok' | 'warn' | 'muted' = 'muted') => <span data-tip={BADGE_TIP[text] ?? (text.endsWith('in the rotation') ? 'Their place in the order new shops are dealt out in.' : undefined)} style={{ display: 'inline-block', fontSize: '.72rem', fontWeight: 700, padding: '.1rem .45rem', borderRadius: 999, marginRight: '.3rem', background: tone === 'ok' ? '#dcfce7' : tone === 'warn' ? '#fef3c7' : '#efe9dc', color: tone === 'ok' ? '#166534' : tone === 'warn' ? '#92400e' : '#5b5346' }}>{text}</span>;

export function AdminManagers() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'managers') as Tab;
  const openId = params.get('manager');
  const go = (t: Tab, extra: Record<string, string> = {}) => setParams(t === 'managers' ? extra : { tab: t, ...extra });
  return (
    <div data-testid="managers-page">
      <h1>Managers</h1>
      {!openId && (
        <div className="admin-card" style={{ padding: 0, marginBottom: '1rem' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', padding: '0 .5rem' }}>
            {TABS.map(([k, label]) => <button key={k} onClick={() => go(k)} data-tip={TAB_TIP[k]} data-testid={`mtab-${k}`} style={{ padding: '.85rem 1rem', background: 'transparent', border: 'none', borderBottom: tab === k ? '3px solid var(--brand)' : '3px solid transparent', color: tab === k ? 'var(--brand)' : 'var(--ink)', fontWeight: 600, cursor: 'pointer' }}>{label}</button>)}
          </div>
        </div>
      )}
      {openId ? <OneManager id={openId} back={() => go('managers')} />
        : tab === 'managers' ? <Directory open={(id) => go('managers', { manager: id })} />
        : tab === 'statements' ? <MonthlyStatements />
        : <ShopsTab />}
    </div>
  );
}

function Directory({ open }: { open: (id: string) => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ managers: Row[]; next: string | null } | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [nm, setNm] = useState({ firstName: '', lastName: '', email: '' });
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api.get('/admin/accounting/directory')); setPeople((await api.get<{ people: Person[] }>('/admin/accounting/people')).people); }
    catch (e) { toast.error(errorMessage(e)); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ manager: { email: string }; created: boolean; invited: boolean; inviteError: string | null }>('/admin/accounting/managers', nm);
      toast.success(r.created ? (r.invited ? `${r.manager.email} is now a manager. An email to set their password is on its way.` : `${r.manager.email} is now a manager, but the invitation email failed (${r.inviteError}). Use "Resend activation link" on their account.`) : `${r.manager.email} is now a manager and in the rotation.`);
      setNm({ firstName: '', lastName: '', email: '' }); await load();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const promote = async () => {
    if (!pick) return;
    setBusy(true);
    try { await api.put(`/admin/accounting/managers/${pick}/status`, { isManager: true, inRotation: true }); toast.success('They are now a manager, with access to Distribution, and in the rotation.'); setPick(''); await load(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  const rows = (data?.managers ?? []).filter((m) => m.id);
  const unassigned = (data?.managers ?? []).find((m) => !m.id);
  const sum = (k: 'earnedCents' | 'paidCents' | 'balanceCents' | 'pendingCents' | 'statementDueCents') => rows.reduce((n, r) => n + r[k], 0);
  const ids = new Set(rows.map((r) => r.id));
  return (
    <>
      <div className="stat-grid" style={{ marginBottom: '1rem' }}>
        <div className="stat"><div className="label">Managers <Help tip="People marked as a manager, plus anyone in the rotation, set as the default manager or holding shops." /></div><div className="value">{rows.length}</div></div>
        <div className="stat"><div className="label">Earned, all time <Help tip="Commission on every paid order from the managers' shops since the start." /></div><div className="value">{formatMoney(sum('earnedCents'))}</div></div>
        <div className="stat"><div className="label">Paid out <Help tip="All payouts recorded to managers." /></div><div className="value">{formatMoney(sum('paidCents'))}</div></div>
        <div className="stat"><div className="label">Owed now <Help tip="Earned less paid out. The line below is the part already on closed monthly statements." /></div><div className="value" style={{ color: sum('balanceCents') > 0 ? '#b45309' : 'inherit' }}>{formatMoney(sum('balanceCents'))}</div><div className="muted" style={{ fontSize: '.78rem' }}>{formatMoney(sum('statementDueCents'))} on closed statements</div></div>
        <div className="stat"><div className="label">Still to come <Help tip="Commission that will be earned once shops pay their open invoices." /></div><div className="value">{formatMoney(sum('pendingCents'))}</div><div className="muted" style={{ fontSize: '.78rem' }}>on invoices shops have not paid</div></div>
      </div>
      <div className="admin-card">
        <h3 style={{ marginTop: 0 }}>Every manager</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 860 }}>A manager earns the distribution charge on what their comic shops pay for books. Open one to see their statements, payouts, payout details and shops. Managers cannot see this page or each other's money; each sees only their own under My commission.</p>
        {!data ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">No managers yet. Add one below.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="admin-table"><thead><tr><th>Manager</th><th data-tip="Their place in the order new shops are dealt out in.">Rotation</th><th data-tip="Comic shops whose paid orders earn this manager commission.">Shops</th><th style={{ textAlign: 'right' }} data-tip="Commission on paid orders, all time.">Earned</th><th style={{ textAlign: 'right' }} data-tip="Payouts recorded to them.">Paid out</th><th style={{ textAlign: 'right' }} data-tip="Earned less paid out.">Owed now</th><th data-tip="What is due or late on their closed monthly statements.">Statement</th><th data-tip="How they are paid, from their payout details, and whether a W-9 is on file.">Paid by</th><th></th></tr></thead><tbody>
              {rows.map((m) => (
                <tr key={m.id} data-testid="directory-row">
                  <td><strong>{m.name}</strong><div className="muted" style={{ fontSize: '.76rem' }}>{m.email}</div><div style={{ marginTop: '.2rem' }}>{m.role === 'ADMIN' && badge('owner / admin')}{m.isDefault && badge('default manager')}{!m.active && badge('account disabled', 'warn')}{m.active && !m.activated && badge('has not signed in yet', 'warn')}</div></td>
                  <td>{m.inRotation ? <>#{m.rotationPosition}{m.isNext && <div>{badge('gets the next shop', 'ok')}</div>}</> : <span className="muted">not in rotation</span>}</td>
                  <td>{m.shops}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoney(m.earnedCents)}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoney(m.paidCents)}</td>
                  <td style={{ textAlign: 'right' }}><strong style={{ color: m.balanceCents > 0 ? '#b45309' : 'inherit' }}>{formatMoney(m.balanceCents)}</strong></td>
                  <td>{m.statementLateCents > 0 ? <strong style={{ color: '#b91c1c' }}>{formatMoney(m.statementLateCents)} late</strong> : m.statementDueCents > 0 ? <span style={{ color: '#b45309' }}>{formatMoney(m.statementDueCents)} due</span> : <span className="muted">nothing due</span>}</td>
                  <td>{m.payoutReady ? m.payoutDisplay : <span style={{ color: '#b45309' }} data-tip="Their payout details are missing or unfinished. They enter them under My commission, or you can on their page.">{m.payoutDisplay ? 'incomplete' : 'not on file'}</span>}{!m.taxFormOnFile && <div className="muted" style={{ fontSize: '.74rem' }}>no W-9 on file</div>}</td>
                  <td style={{ textAlign: 'right' }}><button className="btn secondary" data-tip="Their page: status, money, statements, payout details and shops." onClick={() => open(m.id!)} data-testid="open-manager">Open</button></td>
                </tr>
              ))}
            </tbody></table>
          </div>
        )}
        {unassigned && unassigned.shops > 0 && <p style={{ color: '#b45309', fontSize: '.88rem' }}>{unassigned.shops} comic shop{unassigned.shops === 1 ? ' has' : 's have'} no manager, so nobody earns on them. Assign them under Shops &amp; rotation.</p>}
      </div>
      <div className="admin-card" data-testid="add-manager-card">
        <h3 style={{ marginTop: 0 }}>Add a manager</h3>
        <p className="muted" style={{ fontSize: '.85rem', maxWidth: 860 }}>Either way they get a staff account with access to Distribution (publishers, listings, catalogs, comic shops, orders, fulfillment), go to the end of the rotation, and see their own commission. They do not get Accounting, Settings or Users, and cannot see other managers' money.</p>
        <h4 style={{ margin: '.75rem 0 .4rem' }}>Someone new</h4>
        <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label>First name<input className="inp" style={{ width: 150 }} value={nm.firstName} onChange={(e) => setNm({ ...nm, firstName: e.target.value })} /></label>
          <label>Last name<input className="inp" style={{ width: 150 }} value={nm.lastName} onChange={(e) => setNm({ ...nm, lastName: e.target.value })} /></label>
          <label>Email<input className="inp" type="email" style={{ width: 240 }} value={nm.email} onChange={(e) => setNm({ ...nm, email: e.target.value })} aria-label="New manager email" /></label>
          <button className="btn" disabled={busy || !/.+@.+\..+/.test(nm.email)} data-tip="Creates a staff account with Distribution access, adds them to the end of the rotation and emails a link to set a password." onClick={() => void add()} data-testid="add-manager">Add and invite</button>
        </div>
        <h4 style={{ margin: '1rem 0 .4rem' }}>Someone who already has a staff account</h4>
        <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select data-tip="Staff accounts that are not managers yet. A publisher or shop login cannot be made a manager." className="inp" style={{ maxWidth: 360 }} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Existing account to make a manager" data-testid="promote-pick">
            <option value="">Choose an account…</option>
            {people.filter((p) => !ids.has(p.id)).map((p) => <option key={p.id} value={p.id}>{nameOf(p)} ({p.email})</option>)}
          </select>
          <button className="btn" disabled={busy || !pick} data-tip="Marks the account as a manager, gives it Distribution access and adds it to the end of the rotation." onClick={() => void promote()} data-testid="promote">Make them a manager</button>
        </div>
        <p className="muted" style={{ fontSize: '.8rem', margin: '.5rem 0 0' }}>You can also do this from the person's page under <Link to="/admin/users">Users &amp; access</Link>.</p>
      </div>
    </>
  );
}

function OneManager({ id, back }: { id: string; back: () => void }) {
  const toast = useToast(); const confirm = useConfirm();
  const presets = accountingPresets();
  const [range, setRange] = useState(presets[5]!);
  const qs = `${range.from ? `from=${range.from}` : ''}${range.from && range.to ? '&' : ''}${range.to ? `to=${range.to}` : ''}`;
  const [d, setD] = useState<Detail | null>(null);
  const [pf, setPf] = useState({ taxFormOnFile: false, startedOn: '', phone: '', notes: '' });
  const [bump, setBump] = useState(0);
  const load = useCallback(async () => { try { const r = await api.get<Detail>(`/admin/accounting/managers/${id}`); setD(r); setPf(r.profile); } catch (e) { toast.error(errorMessage(e)); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  const saveProfile = async () => { try { await api.put(`/admin/accounting/managers/${id}/profile`, pf); toast.success('Saved.'); await load(); } catch (e) { toast.error(errorMessage(e)); } };
  const setRotation = async (inRotation: boolean) => { try { await api.put(`/admin/accounting/managers/${id}/status`, { isManager: true, inRotation }); toast.success(inRotation ? 'Added to the rotation: they will get new shops in turn.' : 'Taken out of the rotation. They keep the shops they have.'); await load(); } catch (e) { toast.error(errorMessage(e)); } };
  const handOff = async () => {
    if (!d || !(await confirm({ title: `Hand off ${nameOf(d.user)}'s shops?`, body: 'Use this when a manager leaves. They come out of the rotation and every shop they have is given to the remaining managers in turn. What they already earned on paid orders stays theirs until you pay it.', confirmLabel: 'Hand off their shops', danger: true }))) return;
    try { const r = await api.post<{ moved: number }>(`/admin/accounting/managers/${id}/reassign`); toast.success(`${r.moved} shop${r.moved === 1 ? '' : 's'} handed to the other managers.`); await load(); setBump((n) => n + 1); } catch (e) { toast.error(errorMessage(e)); }
  };
  const remove = async () => {
    if (!d || !(await confirm({ title: `Remove ${nameOf(d.user)} as a manager?`, body: 'They stop being a manager and come out of the rotation. Their account and what they already earned stay. Their Distribution access is not taken away here; change that under Users & access if they are leaving.', confirmLabel: 'Remove as manager', danger: true }))) return;
    try { await api.put(`/admin/accounting/managers/${id}/status`, { isManager: false }); toast.success('They are no longer a manager.'); back(); } catch (e) { toast.error(errorMessage(e)); }
  };

  return (
    <div data-testid="one-manager">
      {d && (
        <div className="admin-card" data-testid="manager-status">
          <div className="spread" style={{ flexWrap: 'wrap', gap: '.75rem', alignItems: 'flex-start' }}>
            <div>
              <div>{d.user.role === 'ADMIN' && badge('owner / admin')}{d.isDefault && badge('default manager')}{d.inRotation ? badge(`#${d.rotationPosition} in the rotation`, 'ok') : badge('not in the rotation', 'warn')}{!d.user.active && badge('account disabled', 'warn')}{d.user.active && !d.user.passwordSetAt && badge('has not signed in yet', 'warn')}</div>
              <div className="muted" style={{ fontSize: '.85rem', marginTop: '.35rem' }}>{d.shops.length} comic shop{d.shops.length === 1 ? '' : 's'} · last signed in {d.user.lastLoginAt ? new Date(d.user.lastLoginAt).toLocaleDateString() : 'never'} · <Link to={`/admin/users/${d.user.id}`}>Open their user account</Link></div>
            </div>
            <div className="row" style={{ gap: '.4rem', flexWrap: 'wrap' }}>
              {d.inRotation ? <button className="btn secondary" data-tip="Takes them out of the rotation. They keep their shops and what they earn on them." onClick={() => void setRotation(false)} data-testid="rotation-off">Stop giving them new shops</button> : <button className="btn secondary" data-tip="New shops that sign up on their own will go to them in turn." onClick={() => void setRotation(true)} data-testid="rotation-on">Add to the rotation</button>}
              <button className="btn secondary" data-tip="For a manager who is leaving: out of the rotation, and all their shops go to the other managers in turn." onClick={() => void handOff()} data-testid="hand-off">Leaving: hand off their shops</button>
              <button className="btn secondary danger" data-tip="Ends their manager status and takes them out of the rotation. Their login and what they earned stay." onClick={() => void remove()} data-testid="remove-manager">Remove as manager</button>
            </div>
          </div>
        </div>
      )}
      <div className="admin-card row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ marginRight: '.25rem' }}>Period <Help tip="Sets the dates for the period figures, their shops table and the order list. All-time figures do not change." /></strong>
        {presets.map((p) => <button key={p.key} className={`btn ${range.key === p.key ? '' : 'secondary'}`} onClick={() => setRange(p)}>{p.label}</button>)}
      </div>
      <ManagerPage key={`${id}-${bump}`} id={id} qs={qs} back={back} changed={load} />
      <MonthlyStatements key={`st-${bump}`} managerId={id} onChange={() => setBump((n) => n + 1)} />
      <div style={{ margin: '1rem 0' }}><PayoutAccountCard path={`/admin/accounting/payout-accounts/manager/${id}`} who={d ? nameOf(d.user) : 'this manager'} reveal /></div>
      <div className="admin-card" data-testid="manager-profile">
        <h3 style={{ marginTop: 0 }}>On file <Help tip="Record keeping for owners and accounting staff. The manager does not see this card." /></h3>
        <div className="row" style={{ gap: '.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label>Manager since<input className="inp" type="date" style={{ width: 'auto' }} value={pf.startedOn} onChange={(e) => setPf({ ...pf, startedOn: e.target.value })} aria-label="Manager since" /></label>
          <label>Phone<input className="inp" style={{ width: 180 }} value={pf.phone} onChange={(e) => setPf({ ...pf, phone: e.target.value })} aria-label="Manager phone" /></label>
          <label className="row" style={{ gap: '.4rem', alignItems: 'center' }}><input type="checkbox" checked={pf.taxFormOnFile} onChange={(e) => setPf({ ...pf, taxFormOnFile: e.target.checked })} data-testid="w9" /> Signed W-9 on file <Help tip="Tick once you hold their signed tax form. Until then the directory shows no W-9 on file." /></label>
        </div>
        <label style={{ display: 'block', marginTop: '.75rem' }}>Notes (only owners and accounting staff see these)<textarea className="inp" rows={3} style={{ display: 'block', width: '100%' }} value={pf.notes} onChange={(e) => setPf({ ...pf, notes: e.target.value })} aria-label="Manager notes" /></label>
        <button className="btn" style={{ marginTop: '.75rem' }} onClick={() => void saveProfile()} data-testid="save-manager-profile">Save</button>
      </div>
    </div>
  );
}
