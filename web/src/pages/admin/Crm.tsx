/**
 * /admin/crm — the managers' CRM. Every comic shop and publisher being
 * courted, from the first note to a confirmed applicant.
 *
 * Three ways to look at the same contacts: the pipeline board (drag a card to
 * move it), the list, and the follow-up agenda. The last two stages of the
 * pipeline (Applied, Confirmed) are not set by hand: they follow the real
 * application, which the invitation link ties back to the contact.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Store, BookOpen, Plus, Search, Phone, Mail, Users, MapPin, StickyNote, MessageSquare, Send, Copy, Check, CalendarClock, Flame, Trash2, Pencil,
  LayoutGrid, List as ListIcon, AlarmClock, Upload, Download, Globe, ArrowRight, CheckCircle2, Lock, Sparkles, X, ExternalLink, CircleDot, Footprints, UserRound, Tag,
} from 'lucide-react';
import { api } from '../../api/client';
import { Avatar, Drawer, Empty, errText, useFlash, useLoad } from '../../components/pod/ui';
import { useConfirm } from '../../components/admin/ui';
import { Help } from '../../components/Tips';
import '../../styles/crm.css';

type Stage = 'lead' | 'contacted' | 'interested' | 'invited' | 'applied' | 'confirmed' | 'lost';
type Kind = 'shop' | 'publisher';

interface Contact {
  id: string; kind: Kind; company: string; contactName: string | null; role: string | null; email: string | null; phone: string | null; website: string | null; address: string | null; postalCode: string | null;
  city: string | null; region: string | null; country: string | null; stage: Stage; priority: 'low' | 'normal' | 'high'; source: string | null; posSystem: string | null;
  tags: string[]; notes: string | null; lostReason: string | null; ownerId: string | null; ownerName: string | null; nextFollowUpAt: string | null; lastContactedAt: string | null;
  invited: boolean; invitedAt: string | null; appliedAt: string | null; confirmedAt: string | null; createdAt: string; updatedAt: string; canEdit: boolean; canReopen?: boolean; due: boolean; openTasks: number;
}
interface Activity { id: string; kind: string; summary: string; outcome: string | null; at: string; userName: string | null; mine: boolean }
interface Task { id: string; title: string; dueAt: string | null; doneAt: string | null; ownerName?: string; mine?: boolean; contact?: { id: string; company: string; kind: Kind } | null }
interface Detail extends Contact { inviteLink: string | null; account: { type: Kind; name: string; status: string; at: string; href: string; managerName: string | null } | null; activities: Activity[]; tasks: Task[] }
interface Person { id: string; name: string; email: string; isManager: boolean; admin: boolean }
interface Board {
  contacts: Contact[]; people: Person[]; me: string; admin: boolean; tags: string[]; states: string[]; regions: { key: string; states: string[] }[];
  stages: { key: Stage; label: string; manual: boolean }[];
  stats: { total: number; mine: number; open: number; leads: number; unclaimed: number; due: number; applied: number; confirmed: number; confirmedRecently: number; myConfirmed: number };
}

const STAGES: { key: Stage; label: string; hint: string }[] = [
  { key: 'lead', label: 'Lead', hint: 'On the list, not yet spoken to' },
  { key: 'contacted', label: 'Contacted', hint: 'You have reached out' },
  { key: 'interested', label: 'Interested', hint: 'They want to hear more' },
  { key: 'invited', label: 'Invited', hint: 'The application link is in their hands' },
  { key: 'applied', label: 'Applied', hint: 'Application received, waiting for review' },
  { key: 'confirmed', label: 'Confirmed', hint: 'Approved, account open' },
];
const LABEL: Record<Stage, string> = { lead: 'Lead', contacted: 'Contacted', interested: 'Interested', invited: 'Invited', applied: 'Applied', confirmed: 'Confirmed', lost: 'Lost' };
const AUTO = new Set<Stage>(['applied', 'confirmed']);
const LOG_KINDS = [
  { key: 'call', label: 'Call', icon: Phone }, { key: 'email', label: 'Email', icon: Mail }, { key: 'meeting', label: 'Meeting', icon: Users },
  { key: 'visit', label: 'Visit', icon: Footprints }, { key: 'text', label: 'Text', icon: MessageSquare }, { key: 'note', label: 'Note', icon: StickyNote },
] as const;
const kindIcon = (k: string) => LOG_KINDS.find((x) => x.key === k)?.icon ?? CircleDot;

const dayMs = 86_400_000;
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const inDays = (n: number) => { const d = startOfDay(); d.setDate(d.getDate() + n); d.setHours(9); return d.toISOString(); };
const toInput = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fromInput = (v: string) => (v ? new Date(`${v}T09:00`).toISOString() : null);
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(iso).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
function ago(iso: string | null): string {
  if (!iso) return 'never';
  const days = Math.round((startOfDay().getTime() - startOfDay(new Date(iso)).getTime()) / dayMs);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 30 ? `${days} days ago` : shortDate(iso);
}
/** How a follow-up date reads, and how loudly. */
function followUp(iso: string | null): { text: string; tone: 'late' | 'today' | 'soon' | 'later' } | null {
  if (!iso) return null;
  const days = Math.round((startOfDay(new Date(iso)).getTime() - startOfDay().getTime()) / dayMs);
  if (days < 0) return { text: days === -1 ? 'Due yesterday' : `${-days} days overdue`, tone: 'late' };
  if (days === 0) return { text: 'Follow up today', tone: 'today' };
  if (days === 1) return { text: 'Tomorrow', tone: 'soon' };
  return { text: days < 7 ? new Date(iso).toLocaleDateString(undefined, { weekday: 'long' }) : shortDate(iso), tone: days < 7 ? 'soon' : 'later' };
}
const place = (c: { city: string | null; region: string | null }) => [c.city, c.region].filter(Boolean).join(', ');
const KindMark = ({ kind, size = 13 }: { kind: Kind; size?: number }) => (kind === 'shop' ? <Store size={size} /> : <BookOpen size={size} />);

export function AdminCrm() {
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'board' | 'list' | 'agenda'>(() => (localStorage.getItem('crm.view') as 'board' | 'list' | 'agenda') || 'board');
  const [kind, setKind] = useState<'' | Kind>('');
  const [owner, setOwner] = useState<string>(() => localStorage.getItem('crm.owner') || 'all');
  const [tag, setTag] = useState('');
  const [stateF, setStateF] = useState('');
  const [area, setArea] = useState('');
  const [letter, setLetter] = useState('');
  const [has, setHas] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const t = window.setTimeout(() => setQuery(q.trim()), 250); return () => window.clearTimeout(t); }, [q]);
  useEffect(() => { localStorage.setItem('crm.view', view); localStorage.setItem('crm.owner', owner); }, [view, owner]);

  const path = useMemo(() => { const p = new URLSearchParams(); if (owner !== 'all') p.set('owner', owner); if (tag) p.set('tag', tag); if (stateF) p.set('state', stateF); if (area) p.set('region', area); if (letter) p.set('letter', letter); if (has) p.set('has', has); if (query) p.set('q', query); return `/admin/crm?${p}`; }, [owner, tag, stateF, area, letter, has, query]);
  const { data, error, loading, reload } = useLoad<Board>(path);
  const flash = useFlash();
  const openId = params.get('contact');
  const open = useCallback((id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('contact', id); else n.delete('contact'); return n; }, { replace: true }), [setParams]);
  const [adding, setAdding] = useState<null | { stage?: Stage }>(null);
  const [importing, setImporting] = useState(false);
  const [inviting, setInviting] = useState<Contact | null>(null);
  const [losing, setLosing] = useState<Contact | null>(null);

  // Both types are loaded together so each tab can count its shops and its publishers; the choice narrows what is shown.
  const everyone = data?.contacts ?? [];
  const contacts = useMemo(() => (kind ? everyone.filter((c) => c.kind === kind) : everyone), [everyone, kind]);
  const byStage = useMemo(() => { const m = new Map<Stage, Contact[]>(); for (const c of everyone) { const l = m.get(c.stage); if (l) l.push(c); else m.set(c.stage, [c]); } return m; }, [everyone]);

  /** Move a card. The last two stages belong to the application, so those are explained instead. */
  const move = useCallback(async (c: Contact, to: Stage) => {
    if (c.stage === to) return;
    if (!c.canEdit) return flash.show(`${c.company} belongs to ${c.ownerName}.`, true);
    if (AUTO.has(c.stage)) return flash.show(`${c.company} has ${c.stage === 'applied' ? 'applied' : 'been confirmed'}. From here the pipeline follows the application.`, true);
    if (AUTO.has(to)) return flash.show('A contact moves to Applied and Confirmed on its own once they apply. Send the invitation and the rest follows.', true);
    if (to === 'invited') return setInviting(c);
    if (to === 'lost') return setLosing(c);
    try { await api.patch(`/admin/crm/${c.id}`, { stage: to }); flash.show(`${c.company} → ${LABEL[to]}`); await reload(); } catch (e) { flash.show(errText(e), true); }
  }, [flash, reload]);

  const s = data?.stats;
  const exportHref = `/api${path.replace('/admin/crm?', `/admin/crm/export.csv?${kind ? `kind=${kind}&` : ''}`)}`;

  return (
    <div className="pod pod-admin crm">
      <header className="deck crm-deck">
        <div className="deck-top">
          <div>
            <div className="crm-eyebrow">Sales</div>
            <h1>The pipeline</h1>
            <div className="deck-sub">Every comic shop and publisher you are courting, from the first note to a confirmed applicant.</div>
          </div>
          <div className="crm-deck-actions">
            <button className="pbtn ghost sm" onClick={() => setImporting(true)} data-testid="crm-import" data-tip="Add many leads at once from a CSV file. Rows already on file are skipped."><Upload size={14} /> Import</button>
            <a className="pbtn ghost sm" href={exportHref} data-testid="crm-export" data-tip="Download the contacts that match the current filters as a CSV file."><Download size={14} /> Export</a>
            <button className="pbtn glow" onClick={() => setAdding({})} data-testid="crm-new" data-tip="Add one shop or publisher. It is yours unless you set the owner to Unclaimed."><Plus size={16} /> New contact</button>
          </div>
        </div>
        <Funnel byStage={byStage} lost={byStage.get('lost')?.length ?? 0} />
        <div className="crm-figures">
          <Figure tip="Your open contacts whose follow-up date is today or past. Click to see them in the Follow-ups view." n={s?.due ?? 0} label="follow-ups due" hot={!!s?.due} onClick={() => { setOwner('me'); setView('agenda'); }} />
          <Figure tip="Open contacts with no owner. The first manager to work one takes it. Click to list them." n={s?.unclaimed ?? 0} label="unclaimed leads" onClick={() => { setOwner('none'); setView('list'); }} />
          <Figure tip="Contacts in the Contacted, Interested or Invited stage." n={s?.open ?? 0} label="in conversation" />
          <Figure tip="Contacts who have applied and are waiting for staff to approve or decline." n={s?.applied ?? 0} label="waiting for review" />
          <Figure tip="Contacts whose application was approved and whose account is open." n={s?.confirmed ?? 0} label="confirmed" sub={s?.confirmedRecently ? `${s.confirmedRecently} in the last 30 days` : undefined} />
        </div>
      </header>

      <div className="crm-bar">
        <label className="crm-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shops, publishers, people, towns" aria-label="Search contacts" data-testid="crm-search" />{q && <button onClick={() => setQ('')} aria-label="Clear search" data-tip="Clear the search."><X size={14} /></button>}</label>
        <div className="seg">
          <button className={kind === '' ? 'on' : ''} onClick={() => setKind('')} data-tip="Show both comic shops and publishers.">All</button>
          <button className={kind === 'shop' ? 'on' : ''} onClick={() => setKind('shop')} data-tip="Show only comic shops. This also narrows the export."><Store size={14} /> Comic shops</button>
          <button className={kind === 'publisher' ? 'on' : ''} onClick={() => setKind('publisher')} data-tip="Show only publishers. This also narrows the export."><BookOpen size={14} /> Publishers</button>
        </div>
        <select className="inp crm-select" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Whose contacts" data-testid="crm-owner" data-tip="Whose leads to show. Everyone can see every contact, but only its owner or an admin can change it.">
          <option value="all">Everyone's contacts</option>
          <option value="me">My contacts</option>
          <option value="none">Unclaimed</option>
          {data?.people.filter((p) => p.id !== data.me).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {!!data?.tags.length && (
          <select className="inp crm-select" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag" data-tip="Show only contacts carrying this tag.">
            <option value="">Any tag</option>
            {data.tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        {(data?.states.length ?? 0) > 1 && (
          <>
            <select className="inp crm-select" value={area} onChange={(e) => { setArea(e.target.value); setStateF(''); }} aria-label="Region" data-testid="crm-region" data-tip="Filter by part of the country. The region is worked out from the contact's state.">
              <option value="">Any region</option>
              {data!.regions.map((r) => <option key={r.key} value={r.key}>{r.key === 'other' ? 'Outside these' : r.key}</option>)}
            </select>
            <select className="inp crm-select" value={stateF} onChange={(e) => setStateF(e.target.value)} aria-label="State" data-testid="crm-state" data-tip="Filter by state. Pick a region first to shorten this list.">
              <option value="">Any state</option>
              {data!.states.filter((t) => { const r = data!.regions.find((x) => x.key === area); return !r || (r.states.length ? r.states.includes(t) : !data!.regions.some((x) => x.states.includes(t))); }).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </>
        )}
        <select className="inp crm-select" value={letter} onChange={(e) => setLetter(e.target.value)} aria-label="Name starts with" data-testid="crm-letter" data-tip="Show only contacts whose name starts with this letter or a digit.">
          <option value="">Any name</option>
          {'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => <option key={l} value={l}>Name: {l}</option>)}
          <option value="0">Name: 0–9</option>
        </select>
        <select className="inp crm-select" value={has} onChange={(e) => setHas(e.target.value)} aria-label="Contact details" data-testid="crm-has" data-tip="Filter by whether an email or phone number is on file, for example to find leads you can email.">
          <option value="">Any contact details</option>
          <option value="email">Has an email</option>
          <option value="phone">Has a phone number</option>
          <option value="noemail">No email</option>
          <option value="none">No email or phone</option>
        </select>
        {(kind || owner !== 'all' || tag || stateF || area || letter || has || q) && <button className="crm-linkish" onClick={() => { setKind(''); setOwner('all'); setTag(''); setStateF(''); setArea(''); setLetter(''); setHas(''); setQ(''); }} data-testid="crm-clear" data-tip="Reset the search and every filter.">Clear filters</button>}
        <div className="seg crm-views">
          <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')} data-testid="view-board" data-tip="One stage at a time as cards. Drag a card onto a stage tab to move it."><LayoutGrid size={14} /> Board</button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} data-testid="view-list" data-tip="A table for working a long lead sheet: tick rows and change them together, 50 a page."><ListIcon size={14} /> List</button>
          <button className={view === 'agenda' ? 'on' : ''} onClick={() => setView('agenda')} data-testid="view-agenda" data-tip="Contacts grouped by when their follow-up is due, plus your task list. The number counts your follow-ups due."><AlarmClock size={14} /> Follow-ups{s?.due ? <span className="n">{s.due}</span> : null}</button>
        </div>
      </div>

      <div className="crm-body">
        {error && <div className="panel" style={{ color: '#c81e24' }}>{error}</div>}
        {!data && loading && <div className="crm-skeleton">{STAGES.map((x) => <div key={x.key} />)}</div>}
        {data && !s?.total && <Welcome onAdd={() => setAdding({})} onImport={() => setImporting(true)} />}
        {data && !!s?.total && view === 'board' && <BoardView byStage={byStage} kind={kind} setKind={setKind} onOpen={open} onMove={move} onAdd={(stage) => setAdding({ stage })} />}
        {data && !!s?.total && view === 'list' && <ListView contacts={contacts} board={data} onOpen={open} onChanged={reload} flash={flash.show} />}
        {data && !!s?.total && view === 'agenda' && <Agenda contacts={contacts} me={data.me} onOpen={open} flash={flash.show} />}
      </div>

      {openId && data && <ContactDrawer id={openId} board={data} onClose={() => open(null)} onChanged={reload} onInvite={setInviting} onLose={setLosing} flash={flash.show} />}
      {adding && data && <ContactForm board={data} stage={adding.stage} defaultKind={kind || 'shop'} onClose={() => setAdding(null)} onSaved={async (id) => { setAdding(null); await reload(); open(id); }} onOpen={(id) => { setAdding(null); open(id); }} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={async (msg) => { setImporting(false); flash.show(msg); await reload(); }} defaultKind={kind || null} />}
      {inviting && <InviteDialog contact={inviting} onClose={() => setInviting(null)} onDone={async (msg, bad) => { setInviting(null); flash.show(msg, bad); await reload(); }} />}
      {losing && <LostDialog contact={losing} onClose={() => setLosing(null)} onDone={async () => { const c = losing; setLosing(null); flash.show(`${c.company} marked lost`); await reload(); }} />}
      {flash.node}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The funnel ribbon in the header
// ---------------------------------------------------------------------------

function Funnel({ byStage, lost }: { byStage: Map<Stage, Contact[]>; lost: number }) {
  const counts = STAGES.map((s) => byStage.get(s.key)?.length ?? 0);
  const max = Math.max(1, ...counts);
  return (
    <div className="crm-funnel" aria-label="Pipeline by stage">
      {STAGES.map((s, i) => (
        <div key={s.key} className={`crm-funnel-step s-${s.key}`} title={s.hint}>
          <div className="crm-funnel-bar"><i style={{ height: `${Math.max(8, Math.round(((counts[i] ?? 0) / max) * 100))}%` }} /></div>
          <div className="crm-funnel-n mono">{counts[i]}</div>
          <div className="crm-funnel-l">{s.label}{AUTO.has(s.key) && <Lock size={10} />}</div>
        </div>
      ))}
      {lost > 0 && <div className="crm-funnel-lost" data-tip="Contacts set aside as lost. They can be reopened."><span className="mono">{lost}</span> lost</div>}
    </div>
  );
}

function Figure({ n, label, sub, hot, onClick, tip }: { n: number; label: string; sub?: string; hot?: boolean; onClick?: () => void; tip?: string }) {
  const body = <><b className="mono">{n.toLocaleString()}</b><span>{label}{sub && <em>{sub}</em>}</span></>;
  return onClick ? <button className={`crm-figure${hot ? ' hot' : ''}`} onClick={onClick} data-tip={tip}>{body}</button> : <div className="crm-figure" data-tip={tip}>{body}</div>;
}

function Welcome({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  return (
    <div className="crm-welcome">
      <Sparkles size={28} />
      <h2>Start your pipeline</h2>
      <p>Add the first shop or publisher you want to bring in. Log each call, set a follow-up, and send the invitation when they are ready. Once they apply, their card moves to Applied and then Confirmed on its own.</p>
      <div><button className="pbtn primary" onClick={onAdd} data-tip="Add one shop or publisher by hand."><Plus size={16} /> Add a contact</button><button className="pbtn ghost" onClick={onImport} data-tip="Add many leads at once from a CSV file."><Upload size={15} /> Import a spreadsheet</button></div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------

function Card({ c, onOpen, draggable }: { c: Contact; onOpen: (id: string) => void; draggable: boolean }) {
  const f = AUTO.has(c.stage) || c.stage === 'lost' ? null : followUp(c.nextFollowUpAt);
  return (
    <article className={`crm-card k-${c.kind}${c.priority === 'high' ? ' high' : ''}`} draggable={draggable} tabIndex={0} role="button" data-testid="crm-card" data-company={c.company}
      onDragStart={(e) => { e.dataTransfer.setData('text/crm', c.id); e.dataTransfer.effectAllowed = 'move'; (e.currentTarget as HTMLElement).classList.add('dragging'); }}
      onDragEnd={(e) => (e.currentTarget as HTMLElement).classList.remove('dragging')}
      onClick={() => onOpen(c.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(c.id); } }}>
      <div className="crm-card-top"><span className="crm-kind"><KindMark kind={c.kind} /> {c.kind === 'shop' ? 'Comic shop' : 'Publisher'}</span>{c.priority === 'high' && <span className="crm-flame" title="High priority"><Flame size={13} /></span>}</div>
      <h4>{c.company}</h4>
      {(c.contactName || place(c)) && <div className="crm-card-sub">{[c.contactName, place(c)].filter(Boolean).join(' · ')}</div>}
      {!!c.tags.length && <div className="crm-tags">{c.tags.slice(0, 3).map((t) => <span key={t}>{t}</span>)}</div>}
      <div className="crm-card-foot">
        {c.stage === 'confirmed' ? <span className="crm-chip good"> data-tip="Their application was approved and the account is open."<CheckCircle2 size={12} /> Account open</span>
          : c.stage === 'applied' ? <span className="crm-chip wait"> data-tip="They have applied. Staff review the application under Distribution; the card moves on its own."<CalendarClock size={12} /> In review</span>
          : f ? <span className={`crm-chip ${f.tone}`}><CalendarClock size={12} /> {f.text}</span>
          : c.stage === 'lost' ? <span className="crm-chip later">{c.lostReason || 'Lost'}</span>
          : <span className="crm-chip none"> data-tip="No follow-up date. Open the contact to set one so it shows in Follow-ups."No follow-up set</span>}
        <span className={`crm-card-owner${!c.canEdit ? ' theirs' : ''}`} title={c.ownerName ? (c.canEdit ? `Owner: ${c.ownerName}` : `${c.ownerName}'s lead`) : 'Unclaimed: the first to work it takes it'}>{!c.canEdit && <Lock size={11} />}{c.ownerName ? <Avatar name={c.ownerName} /> : <span className="crm-unowned"><UserRound size={13} /></span>}</span>
      </div>
    </article>
  );
}

const TABS: { key: Stage; label: string; hint: string }[] = [...STAGES, { key: 'lost' as Stage, label: 'Lost', hint: 'Not now. Set aside, and can be reopened' }];
const TAB_PAGE = 60;

/** One stage at a time, across the full width. The tabs are also where a dragged card is dropped. */
function BoardView({ byStage, kind, setKind, onOpen, onMove, onAdd }: { byStage: Map<Stage, Contact[]>; kind: '' | Kind; setKind: (k: '' | Kind) => void; onOpen: (id: string) => void; onMove: (c: Contact, to: Stage) => void; onAdd: (s: Stage) => void }) {
  const [over, setOver] = useState<Stage | null>(null);
  const [tab, setTab] = useState<Stage>(() => TABS.find((t) => (byStage.get(t.key) ?? []).length)?.key ?? 'lead');
  const [more, setMore] = useState<Record<string, number>>({});
  const [sort, setSort] = useState<'follow' | 'name' | 'place' | 'recent'>('follow');
  const all = useMemo(() => [...byStage.values()].flat(), [byStage]);
  const drop = (to: Stage) => (e: DragEvent) => { e.preventDefault(); setOver(null); const c = all.find((x) => x.id === e.dataTransfer.getData('text/crm')); if (c && c.stage !== to) onMove(c, to); };
  const allow = (to: Stage) => (e: DragEvent) => { if (e.dataTransfer.types.includes('text/crm')) { e.preventDefault(); setOver(to); } };
  const here = byStage.get(tab) ?? [];
  const nShops = useMemo(() => here.filter((c) => c.kind === 'shop').length, [here]);
  const rows = useMemo(() => here.filter((c) => !kind || c.kind === kind).sort((a, b) => sort === 'name' ? a.company.localeCompare(b.company) : sort === 'place' ? (a.region ?? '~').localeCompare(b.region ?? '~') || (a.city ?? '~').localeCompare(b.city ?? '~') || a.company.localeCompare(b.company) : sort === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : Number(b.due) - Number(a.due) || (a.nextFollowUpAt ?? '9').localeCompare(b.nextFollowUpAt ?? '9') || b.updatedAt.localeCompare(a.updatedAt)), [here, kind, sort]);
  const now = TABS.find((t) => t.key === tab)!;
  const cap = more[tab] ?? TAB_PAGE;
  return (
    <div className="crm-board" data-testid="crm-board">
      <div className="crm-tabs" role="tablist" aria-label="Pipeline stages">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={`crm-tab s-${t.key}${tab === t.key ? ' on' : ''}${over === t.key ? ' over' : ''}`} data-stage={t.key} data-testid={`crm-tab-${t.key}`} data-tip={AUTO.has(t.key) ? `${t.hint}. Automatic: cards arrive here when the real application changes, never by hand.` : t.key === 'invited' ? `${t.hint}. Dropping a card here opens the invitation.` : t.key === 'lost' ? `${t.hint}. Dropping a card here asks for a reason.` : `${t.hint}. Drop a card here to move it to this stage.`} onClick={() => setTab(t.key)} onDragOver={allow(t.key)} onDragLeave={() => setOver((o) => (o === t.key ? null : o))} onDrop={drop(t.key)}>
            <span className="crm-tab-name">{AUTO.has(t.key) && <Lock size={11} />}{t.label}</span>
            <span className="crm-tab-n mono">{(byStage.get(t.key) ?? []).filter((c) => !kind || c.kind === kind).length.toLocaleString()}</span>
          </button>
        ))}
      </div>
      <section className={`crm-panel s-${tab}`} role="tabpanel" data-stage={tab}>
        <header>
          <div><h3>{now.label} <span className="mono">{rows.length.toLocaleString()}</span></h3><p>{now.hint}{AUTO.has(tab) ? '. This stage follows the real application; cards arrive here on their own.' : '. Drag a card onto a tab above to move it.'}</p></div>
          <div className="crm-panel-tools">
            <div className="seg crm-kinds" role="group" aria-label="Show comic shops or publishers" data-testid="crm-kinds">
              <button className={kind === 'shop' ? 'on' : ''} onClick={() => setKind(kind === 'shop' ? '' : 'shop')} aria-pressed={kind === 'shop'} data-testid="crm-kind-shop" data-tip="Show only the comic shops in this stage. Click again to show both."><Store size={14} /> Comic shops <span className="mono">{nShops.toLocaleString()}</span></button>
              <button className={kind === 'publisher' ? 'on' : ''} onClick={() => setKind(kind === 'publisher' ? '' : 'publisher')} aria-pressed={kind === 'publisher'} data-testid="crm-kind-publisher" data-tip="Show only the publishers in this stage. Click again to show both."><BookOpen size={14} /> Publishers <span className="mono">{(here.length - nShops).toLocaleString()}</span></button>
            </div>
            <select className="inp crm-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort the cards" data-testid="crm-sort" data-tip="The order of the cards in this stage.">
              <option value="follow">Sort: follow-up due first</option>
              <option value="name">Sort: name A to Z</option>
              <option value="place">Sort: state, then city</option>
              <option value="recent">Sort: recently changed</option>
            </select>
            {!AUTO.has(tab) && tab !== 'invited' && tab !== 'lost' && <button className="pbtn soft sm" onClick={() => onAdd(tab)} data-tip="Add a new contact that starts in this stage."><Plus size={14} /> Add to {now.label}</button>}
          </div>
        </header>
        {rows.length ? (
          <div className="crm-panel-cards">
            {rows.slice(0, cap).map((c) => <Card key={c.id} c={c} onOpen={onOpen} draggable={c.canEdit && !AUTO.has(c.stage)} />)}
          </div>
        ) : <div className="crm-col-empty">{tab === 'applied' ? 'Cards land here when an invited contact applies.' : tab === 'confirmed' ? 'Approved applicants land here.' : tab === 'lost' ? 'Nothing set aside.' : `No ${kind === 'shop' ? 'comic shops' : kind === 'publisher' ? 'publishers' : 'contacts'} in ${now.label} yet.`}</div>}
        {rows.length > cap && <button className="crm-more" data-tip="Show the next 60 cards in this stage." onClick={() => setMore((m) => ({ ...m, [tab]: cap + TAB_PAGE }))}>Show more <span className="mono">({(rows.length - cap).toLocaleString()} left)</span></button>}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

function StagePill({ stage }: { stage: Stage }) { return <span className={`crm-stage s-${stage}`}>{LABEL[stage]}</span>; }

const PAGE = 50;
const LIST_STAGES: ('' | Stage)[] = ['', 'lead', 'contacted', 'interested', 'invited', 'applied', 'confirmed', 'lost'];

/** The list: built for working a long lead sheet. Filter to a stage, tick rows, and mark them off together. */
function ListView({ contacts, board, onOpen, onChanged, flash }: { contacts: Contact[]; board: Board; onOpen: (id: string) => void; onChanged: () => unknown; flash: (t: string, bad?: boolean) => void }) {
  const [sort, setSort] = useState<'company' | 'place' | 'stage' | 'follow' | 'touched'>('company');
  const [stage, setStage] = useState<'' | Stage>('');
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const rank = (s: Stage) => ['lead', 'contacted', 'interested', 'invited', 'applied', 'confirmed', 'lost'].indexOf(s);
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const c of contacts) m.set(c.stage, (m.get(c.stage) ?? 0) + 1); return m; }, [contacts]);
  const rows = useMemo(() => contacts.filter((c) => !stage || c.stage === stage).sort((x, y) => sort === 'company' ? x.company.localeCompare(y.company) : sort === 'place' ? (x.region ?? '~').localeCompare(y.region ?? '~') || (x.city ?? '~').localeCompare(y.city ?? '~') || x.company.localeCompare(y.company) : sort === 'stage' ? rank(x.stage) - rank(y.stage) || x.company.localeCompare(y.company) : sort === 'follow' ? (x.nextFollowUpAt ?? '9').localeCompare(y.nextFollowUpAt ?? '9') : (y.lastContactedAt ?? '').localeCompare(x.lastContactedAt ?? '')), [contacts, sort, stage]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  useEffect(() => { setPage(0); }, [stage, sort, contacts.length]);
  // A selection only ever holds rows that are still in view.
  useEffect(() => { setPicked((p) => { const live = new Set(rows.map((r) => r.id)); const n = new Set([...p].filter((id) => live.has(id))); return n.size === p.size ? p : n; }); }, [rows]);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pageAll = shown.length > 0 && shown.every((c) => picked.has(c.id));
  const togglePage = () => setPicked((p) => { const n = new Set(p); for (const c of shown) { if (pageAll) n.delete(c.id); else n.add(c.id); } return n; });
  const bulk = async (body: Record<string, unknown>, done: (n: number) => string) => {
    setBusy(true);
    try {
      const out = await api.post<{ changed: number; refused: number; held?: number; message?: string }>('/admin/crm/bulk', { ids: [...picked], ...body });
      flash(`${done(out.changed)}${out.refused ? `. ${out.refused} belong to another manager and were left alone` : ''}${out.held ? `. ${out.message}` : ''}`, !out.changed && (!!out.refused || !!out.held));
      setPicked(new Set()); await onChanged();
    } catch (e) { flash(errText(e), true); } finally { setBusy(false); }
  };
  const n = picked.size;
  const s = (k: number) => (k === 1 ? '' : 's');
  const Th = ({ k, children }: { k: typeof sort; children: ReactNode }) => <th><button className={`crm-th${sort === k ? ' on' : ''}`} onClick={() => setSort(k)} data-tip={k === 'follow' ? 'Sort by follow-up date, soonest first.' : k === 'touched' ? 'When a call, email, meeting, visit or text was last logged. Click to sort, most recent first.' : k === 'stage' ? 'Sort by pipeline stage, from Lead to Lost.' : k === 'place' ? 'Sort by state, then city.' : 'Sort by name, A to Z.'}>{children}</button></th>;
  return (
    <>
      <div className="crm-list-stages" data-testid="crm-stage-filter">
        {LIST_STAGES.map((k) => <button key={k || 'all'} className={`${stage === k ? 'on' : ''}${k ? ` s-${k}` : ''}`} onClick={() => setStage(k)} data-stage={k || 'all'} data-tip="Show only contacts in this stage. The number counts contacts matching the filters above.">{k ? LABEL[k] : 'All stages'} <span className="mono">{k ? counts.get(k) ?? 0 : contacts.length}</span></button>)}
      </div>
      {n > 0 && (
        <div className="crm-bulk" data-testid="crm-bulk" role="toolbar" aria-label="Change the selected contacts">
          <b>{n} selected</b>
          {board.admin && rows.length > n && <button className="crm-linkish" onClick={() => setPicked(new Set(rows.map((r) => r.id)))} data-tip="Select every matching contact, not just this page.">Select all {rows.length.toLocaleString()}</button>}
          <span className="crm-bulk-sep" />
          <span className="dim">Mark as</span>
          <button className="pbtn sm s-contacted" disabled={busy} onClick={() => bulk({ action: 'stage', stage: 'contacted' }, (k) => `${k} contact${s(k)} marked Contacted`)} data-testid="bulk-contacted" data-tip="Mark the selected leads Contacted. Unclaimed ones become yours; other managers' leads are left alone.">Contacted</button>
          <button className="pbtn sm s-interested" disabled={busy} onClick={() => bulk({ action: 'stage', stage: 'interested' }, (k) => `${k} contact${s(k)} marked Interested`)} data-testid="bulk-interested" data-tip="Mark the selected leads Interested. Unclaimed ones become yours; other managers' leads are left alone.">Interested</button>
          <button className="pbtn sm s-lost" disabled={busy} onClick={() => bulk({ action: 'stage', stage: 'lost', lostReason: 'Not interested' }, (k) => `${k} contact${s(k)} marked Lost`)} data-testid="bulk-lost" data-tip="Set the selected leads aside as lost with the reason Not interested. They can be reopened.">Not interested</button>
          <button className="pbtn sm s-lead" disabled={busy} onClick={() => bulk({ action: 'stage', stage: 'lead' }, (k) => `${k} contact${s(k)} moved back to Lead`)} data-tip="Move the selected contacts back to the Lead stage.">Back to Lead</button>
          <span className="crm-bulk-sep" />
          <button className="pbtn soft sm" disabled={busy} onClick={() => bulk({ action: 'claim' }, (k) => `${k} contact${s(k)} are now yours`)} data-testid="bulk-claim" data-tip="Take the selected unclaimed leads. A manager can hold at most 100 leads they have not contacted yet.">Make them mine</button>
          {board.admin && <select className="inp" value="" disabled={busy} onChange={(e) => { const to = board.people.find((p) => p.id === e.target.value); if (to) void bulk({ action: 'assign', ownerId: to.id }, (k) => `${k} contact${s(k)} handed to ${to.name}`); }} aria-label="Hand to a manager" data-testid="bulk-assign" data-tip="Admins only: give the selected leads to one manager."><option value="">Hand to…</option>{board.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          <button className="pbtn ghost sm" disabled={busy} onClick={() => bulk({ action: 'release' }, (k) => `${k} contact${s(k)} released`)} data-tip="Give up the selected leads so they are unclaimed and anyone can take them.">Release</button>
          <button className="pbtn danger sm" disabled={busy} onClick={async () => { if (await confirm({ title: `Delete ${n} contact${s(n)}?`, body: 'The contacts, their history and their tasks are removed for good.', confirmLabel: 'Delete', danger: true })) void bulk({ action: 'delete' }, (k) => `${k} contact${s(k)} deleted`); }} data-tip="Delete the selected contacts with their history and tasks. This cannot be undone."><Trash2 size={13} /> Delete</button>
          <button className="crm-x" onClick={() => setPicked(new Set())} aria-label="Clear the selection" data-tip="Untick everything."><X size={15} /></button>
        </div>
      )}
      {!rows.length ? <Empty title="Nothing matches" body="Try a different search, stage or filter." /> : (
        <div className="panel flush crm-table-wrap">
          <table className="ptable" data-testid="crm-list">
            <thead><tr><th className="crm-tick"><input type="checkbox" checked={pageAll} onChange={togglePage} aria-label="Select this page" data-testid="crm-pick-page" data-tip="Tick or untick every row on this page." /></th><Th k="company">Contact</Th><th data-tip="Phone and email. Click one to call or write.">Reach them</th><Th k="place">Where</Th><Th k="stage">Stage</Th><Th k="follow">Next follow-up</Th><Th k="touched">Last contact</Th><th data-tip="The one manager working this lead. Unclaimed leads go to whoever works them first.">Owner</th></tr></thead>
            <tbody>
              {shown.map((c) => { const f = AUTO.has(c.stage) || c.stage === 'lost' ? null : followUp(c.nextFollowUpAt); return (
                <tr key={c.id} className={`click${picked.has(c.id) ? ' picked' : ''}`} onClick={() => onOpen(c.id)} data-company={c.company}>
                  <td className="crm-tick" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.company}`} /></td>
                  <td><div className="crm-cell-co"><span className={`crm-dot k-${c.kind}`}><KindMark kind={c.kind} size={14} /></span><div><b>{c.company}</b>{c.priority === 'high' && <Flame size={12} className="crm-flame-inline" />}{(c.contactName || c.tags.length > 0) && <div className="dim">{[c.contactName, ...c.tags.slice(0, 3)].filter(Boolean).join(' · ')}</div>}</div></div></td>
                  <td onClick={(e) => e.stopPropagation()}>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : <span className="dim">—</span>}{c.email && <div className="dim"><a href={`mailto:${c.email}`}>{c.email}</a></div>}</td>
                  <td>{place(c) || <span className="dim">—</span>}</td>
                  <td><StagePill stage={c.stage} /></td>
                  <td>{f ? <span className={`crm-chip ${f.tone}`}>{f.text}</span> : <span className="dim">—</span>}</td>
                  <td className="dim">{ago(c.lastContactedAt)}</td>
                  <td>{c.ownerName ?? <span className="dim">Unclaimed</span>}</td>
                </tr>
              ); })}
            </tbody>
          </table>
          <div className="crm-pager">
            <span className="dim">{at * PAGE + 1}–{Math.min(rows.length, at * PAGE + PAGE)} of {rows.length.toLocaleString()}</span>
            <button className="pbtn ghost xs" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button>
            <span className="dim">Page {at + 1} of {pages}</span>
            <button className="pbtn ghost xs" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} data-testid="crm-next-page">Next</button>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Follow-up agenda
// ---------------------------------------------------------------------------

function Agenda({ contacts, me, onOpen, flash }: { contacts: Contact[]; me: string; onOpen: (id: string) => void; flash: (t: string, bad?: boolean) => void }) {
  const tasks = useLoad<{ tasks: Task[] }>('/admin/crm/tasks');
  const [title, setTitle] = useState('');
  const open = contacts.filter((c) => !AUTO.has(c.stage) && c.stage !== 'lost');
  const groups: { key: string; label: string; rows: Contact[] }[] = [
    { key: 'late', label: 'Overdue', rows: [] }, { key: 'today', label: 'Today', rows: [] }, { key: 'soon', label: 'This week', rows: [] }, { key: 'later', label: 'Later', rows: [] },
  ];
  const unset: Contact[] = [];
  for (const c of open) { const f = followUp(c.nextFollowUpAt); if (!f) { if (c.ownerId === me) unset.push(c); } else groups.find((g) => g.key === f.tone)!.rows.push(c); }
  for (const g of groups) g.rows.sort((a, b) => (a.nextFollowUpAt ?? '').localeCompare(b.nextFollowUpAt ?? ''));
  const addTask = async (e: FormEvent) => { e.preventDefault(); if (!title.trim()) return; try { await api.post('/admin/crm/tasks', { title }); setTitle(''); await tasks.reload(); } catch (x) { flash(errText(x), true); } };
  const Row = ({ c }: { c: Contact }) => { const f = followUp(c.nextFollowUpAt); return (
    <button className="crm-agenda-row" onClick={() => onOpen(c.id)}>
      <span className={`crm-dot k-${c.kind}`}><KindMark kind={c.kind} size={14} /></span>
      <span className="crm-agenda-main"><b>{c.company}</b><span className="dim">{[c.contactName, c.phone ?? c.email].filter(Boolean).join(' · ') || 'No contact details yet'}</span></span>
      <StagePill stage={c.stage} />
      {f && <span className={`crm-chip ${f.tone}`}>{f.text}</span>}
      <span className="dim crm-agenda-owner">{c.ownerName ?? 'Unclaimed'}</span>
      <ArrowRight size={15} className="dim" />
    </button>
  ); };
  const any = groups.some((g) => g.rows.length);
  return (
    <div className="crm-agenda">
      <div>
        {!any && <Empty title="No follow-ups on the calendar" body="Open a contact and pick a date under Next follow-up. It will show up here when it is due." />}
        {groups.filter((g) => g.rows.length).map((g) => (
          <section key={g.key} className={`crm-agenda-group g-${g.key}`}><h3>{g.label} <span className="mono">{g.rows.length}</span></h3>{g.rows.map((c) => <Row key={c.id} c={c} />)}</section>
        ))}
        {!!unset.length && <section className="crm-agenda-group g-unset"><h3>Yours, with no follow-up set <span className="mono">{unset.length}</span></h3>{unset.map((c) => <Row key={c.id} c={c} />)}</section>}
      </div>
      <aside className="panel crm-mytasks">
        <h3 data-tip="Your own to-do list. Tasks due today or earlier count toward the number on the CRM menu item.">My tasks</h3>
        <form onSubmit={addTask} className="crm-inline-add"><input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="New task" /><button className="pbtn primary sm" disabled={!title.trim()} data-tip="Add the task to your list."><Plus size={14} /></button></form>
        <TaskList tasks={tasks.data?.tasks ?? []} onChange={tasks.reload} onOpen={onOpen} flash={flash} />
        {tasks.data && !tasks.data.tasks.length && <p className="dim" style={{ fontSize: '.86rem', margin: '.5rem 0 0' }}>Nothing to do. Tasks you add on a contact show here too.</p>}
      </aside>
    </div>
  );
}

function TaskList({ tasks, onChange, onOpen, flash }: { tasks: Task[]; onChange: () => unknown; onOpen?: (id: string) => void; flash: (t: string, bad?: boolean) => void }) {
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await onChange(); } catch (e) { flash(errText(e), true); } };
  return (
    <ul className="crm-tasks">
      {tasks.map((t) => { const f = t.doneAt ? null : followUp(t.dueAt); const locked = t.mine === false; return (
        <li key={t.id} className={t.doneAt ? 'done' : ''}>
          <button className="crm-check" disabled={locked} aria-label={t.doneAt ? 'Mark not done' : 'Mark done'} data-tip={locked ? 'This task belongs to another manager.' : t.doneAt ? 'Mark not done.' : 'Mark done. Finished tasks stay listed for a week.'} onClick={() => act(() => api.patch(`/admin/crm/tasks/${t.id}`, { done: !t.doneAt }))}>{t.doneAt && <Check size={12} />}</button>
          <div><span>{t.title}</span>
            <small>{t.contact && onOpen ? <button className="crm-linkish" onClick={() => onOpen(t.contact!.id)}>{t.contact.company}</button> : null}{f && <span className={`crm-chip ${f.tone}`}>{f.text}</span>}{locked && t.ownerName ? <span className="dim">{t.ownerName}</span> : null}</small>
          </div>
          {!locked && <button className="crm-x" aria-label="Delete task" data-tip="Delete this task." onClick={() => act(() => api.del(`/admin/crm/tasks/${t.id}`))}><X size={13} /></button>}
        </li>
      ); })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// The contact drawer
// ---------------------------------------------------------------------------

function ContactDrawer({ id, board, onClose, onChanged, onInvite, onLose, flash }: { id: string; board: Board; onClose: () => void; onChanged: () => unknown; onInvite: (c: Contact) => void; onLose: (c: Contact) => void; flash: (t: string, bad?: boolean) => void }) {
  const { data, error, setData, reload } = useLoad<{ contact: Detail }>(`/admin/crm/${id}`, [board]);
  const c = data?.contact;
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [logKind, setLogKind] = useState<string>('call');
  const [logText, setLogText] = useState('');
  const [logNext, setLogNext] = useState<string | null | undefined>(undefined);
  const [task, setTask] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setEditing(false); setLogText(''); setLogNext(undefined); }, [id]);

  const run = async (fn: () => Promise<{ contact: Detail } | unknown>, done?: string) => {
    setBusy(true);
    try { const out = await fn(); if (out && typeof out === 'object' && 'contact' in out) setData(out as { contact: Detail }); else await reload(); if (done) flash(done); await onChanged(); }
    catch (e) { flash(errText(e), true); } finally { setBusy(false); }
  };
  const patch = (body: Record<string, unknown>, done?: string) => run(() => api.patch(`/admin/crm/${id}`, body), done);
  const log = (e: FormEvent) => { e.preventDefault(); if (!logText.trim()) return; void run(async () => { const out = await api.post(`/admin/crm/${id}/activities`, { kind: logKind, summary: logText, ...(logNext !== undefined ? { nextFollowUpAt: logNext } : {}) }); setLogText(''); setLogNext(undefined); return out; }, 'Logged'); };
  const addTask = (e: FormEvent) => { e.preventDefault(); if (!task.trim()) return; void run(async () => { const out = await api.post(`/admin/crm/${id}/tasks`, { title: task, dueAt: fromInput(taskDue) }); setTask(''); setTaskDue(''); return out; }); };
  const remove = async () => { if (!c) return; if (!(await confirm({ title: `Delete ${c.company}?`, body: 'The contact, its history and its tasks are removed for good. An application or account they already have is not touched.', confirmLabel: 'Delete contact', danger: true }))) return; try { await api.del(`/admin/crm/${id}`); flash(`${c.company} deleted`); onClose(); await onChanged(); } catch (e) { flash(errText(e), true); } };
  const copy = async () => { if (!c?.inviteLink) return; try { await navigator.clipboard.writeText(c.inviteLink); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { flash('Could not copy. Select the link and copy it by hand.', true); } };

  const idx = c ? STAGES.findIndex((s) => s.key === c.stage) : -1;
  const locked = !!c && AUTO.has(c.stage);
  const f = c && !locked && c.stage !== 'lost' ? followUp(c.nextFollowUpAt) : null;

  return (
    <Drawer open onClose={onClose} width={640} title={c ? <span className="crm-d-title"><span className={`crm-dot lg k-${c.kind}`}><KindMark kind={c.kind} size={18} /></span><span>{c.company}<small>{c.kind === 'shop' ? 'Comic shop' : 'Publisher'}{place(c) ? ` · ${place(c)}` : ''}</small></span></span> : 'Contact'}>
      {error && <div className="panel" style={{ color: '#c81e24' }}>{error}</div>}
      {c && editing && <ContactForm board={board} contact={c} inline onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await reload(); await onChanged(); flash('Saved'); }} />}
      {c && !editing && (
        <div className="crm-d" data-testid="crm-drawer">
          {/* Where they are */}
          <ol className={`crm-stepper${c.stage === 'lost' ? ' lost' : ''}`} data-testid="crm-stepper" data-stage={c.stage}>
            {STAGES.map((s, i) => {
              const state = c.stage === 'lost' ? 'off' : i < idx ? 'done' : i === idx ? 'now' : 'todo';
              const can = c.canEdit && !locked && !AUTO.has(s.key) && s.key !== c.stage;
              return <li key={s.key} className={state}><button disabled={!can || busy} title={AUTO.has(s.key) ? 'Happens on its own when they apply' : s.hint} onClick={() => (s.key === 'invited' ? onInvite(c) : patch({ stage: s.key }, `Moved to ${s.label}`))} data-step={s.key}><i>{state === 'done' ? <Check size={12} /> : AUTO.has(s.key) && state !== 'now' ? <Lock size={10} /> : i + 1}</i><span>{s.label}</span></button></li>;
            })}
          </ol>
          {c.stage === 'lost' && <div className="crm-note bad"><b>Lost{c.lostReason ? `: ${c.lostReason}` : ''}</b>{c.canReopen && <button className="pbtn soft xs" onClick={() => patch({ stage: 'contacted' }, c.canEdit ? 'Reopened' : 'Reopened. This lead is yours now')} data-testid="crm-reopen" data-tip={c.canEdit ? 'Put this lead back in the pipeline at Contacted.' : 'Put this lead back in the pipeline at Contacted. It becomes your lead.'}>{c.canEdit ? 'Reopen' : 'Reopen and take it'}</button>}</div>}

          {/* The application */}
          {c.account ? (
            <div className={`crm-app ${c.stage === 'confirmed' ? 'good' : c.stage === 'lost' ? 'bad' : 'wait'}`} data-testid="crm-application">
              <div><b>{c.stage === 'confirmed' ? 'Confirmed applicant' : c.account.status === 'PENDING' ? 'Application in review' : 'Application not approved'}</b>
                <span>{c.account.status === 'PENDING' ? `Applied ${ago(c.appliedAt ?? c.account.at)} as ${c.account.name}. Staff review it under Distribution.` : c.stage === 'confirmed' ? `Approved ${ago(c.confirmedAt)}. ${c.kind === 'shop' ? 'They can order from the catalog' : 'They can list their books'}.${c.account.managerName ? ` Manager: ${c.account.managerName}.` : ''}` : 'The application was turned down.'}</span></div>
              <Link to={c.account.href} className="pbtn soft sm" data-tip="Open the real application or account under Distribution.">Open the record <ExternalLink size={13} /></Link>
            </div>
          ) : c.stage !== 'lost' && (
            <div className="crm-app invite" data-testid="crm-invite-panel">
              <div><b>{c.invited ? 'Invitation sent' : 'Ready to apply?'}</b><span>{c.invited ? `Sent ${ago(c.invitedAt)}. When they apply through this link the card moves to Applied on its own${c.kind === 'shop' ? ', and the shop is yours' : ''}.` : `Send ${c.contactName?.split(' ')[0] ?? 'them'} a personal link to the ${c.kind === 'shop' ? 'wholesale account' : 'publisher'} application, already filled in with what you know.`}</span>
                {c.inviteLink && <div className="crm-link"><input readOnly value={c.inviteLink} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" data-testid="crm-invite-link" /><button className="pbtn soft xs" onClick={copy} data-tip="Copy the personal application link to send it yourself.">{copied ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}</button></div>}
              </div>
              {c.canEdit && <button className="pbtn primary sm" onClick={() => onInvite(c)} data-testid="crm-invite" data-tip="Email or copy a personal application link. This moves the contact to Invited."><Send size={14} /> {c.invited ? 'Send again' : 'Send invitation'}</button>}
            </div>
          )}

          {/* Who and how */}
          <div className="crm-facts">
            <div className="crm-person"><b>{c.contactName ?? 'No contact name yet'}</b>{c.role && <span>{c.role}</span>}</div>
            <div className="crm-reach">
              {c.phone && <a href={`tel:${c.phone}`}><Phone size={14} /> {c.phone}</a>}
              {c.email && <a href={`mailto:${c.email}`}><Mail size={14} /> {c.email}</a>}
              {c.website && <a href={/^https?:/.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noreferrer"><Globe size={14} /> {c.website.replace(/^https?:\/\//, '')}</a>}
              {(place(c) || c.address) && <span><MapPin size={14} /> {[c.address, place(c), c.postalCode].filter(Boolean).join(', ')}</span>}
            </div>
            <dl>
              <div><dt>Owner <Help tip="One lead, one manager. It belongs to whoever begins contact until it is confirmed, marked lost or released." /></dt><dd>{c.ownerName ?? 'Unclaimed'}{!c.ownerId && <button className="crm-linkish" onClick={() => patch({ ownerId: board.me }, 'This lead is yours')} data-testid="crm-take" data-tip="Make this lead yours. Nobody else can change it while you hold it.">Take it</button>}{c.ownerId === board.me && !locked && <button className="crm-linkish" onClick={() => patch({ ownerId: null }, 'Released. Anyone can take this lead now')} data-testid="crm-release" data-tip="Give this lead up. It becomes unclaimed and any manager can take it.">Release</button>}</dd></div>
              <div><dt>Last contact <Help tip="When a call, email, meeting, visit or text was last logged. Notes do not count." /></dt><dd>{ago(c.lastContactedAt)}</dd></div>
              {c.source && <div><dt>Source</dt><dd>{c.source}</dd></div>}
              {c.posSystem && <div><dt>POS</dt><dd>{c.posSystem}</dd></div>}
              <div><dt>Priority</dt><dd>{c.priority === 'high' ? <span className="crm-flame-text"><Flame size={13} /> High</span> : c.priority === 'low' ? 'Low' : 'Normal'}</dd></div>
            </dl>
            {!!c.tags.length && <div className="crm-tags lg"><Tag size={13} />{c.tags.map((t) => <span key={t}>{t}</span>)}</div>}
            {c.notes && <p className="crm-notes">{c.notes}</p>}
            {c.canEdit ? <div className="crm-fact-actions"><button className="pbtn ghost xs" onClick={() => setEditing(true)} data-testid="crm-edit" data-tip="Change the name, contact details, tags, priority and notes."><Pencil size={12} /> Edit details</button>{c.stage !== 'lost' && !locked && <button className="pbtn ghost xs" onClick={() => onLose(c)} data-tip="Set this lead aside with a reason. Nothing is deleted and it can be reopened.">Mark lost</button>}<button className="pbtn danger xs" onClick={remove} data-testid="crm-delete" data-tip="Remove the contact, its history and tasks for good. An application or account they have is not touched."><Trash2 size={12} /> Delete</button></div>
              : <div className="crm-note"><Lock size={13} /> {c.stage === 'lost' ? `${c.ownerName} gave this lead up. Reopen it above and it becomes yours.` : `This is ${c.ownerName}'s lead. It stays theirs until it is confirmed or they give it up; you can read it but not change it.`}</div>}
          </div>

          {!c.ownerId && c.stage !== 'lost' && <div className="crm-note free" data-testid="crm-free"><span><b>Nobody has this lead yet.</b> Log a call, move it, or send the invitation and it becomes yours, and stays yours until it is confirmed or you give it up.</span></div>}

          {/* Next follow-up */}
          {c.canEdit && !locked && c.stage !== 'lost' && (
            <section className="crm-sec">
              <h4><CalendarClock size={15} /> Next follow-up <Help tip="The day you plan to reach out again. On that day the contact shows under Follow-ups and counts on the CRM menu badge." /> {f && <span className={`crm-chip ${f.tone}`}>{f.text}</span>}</h4>
              <div className="crm-quick">
                {[['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14], ['In a month', 30]].map(([l, n]) => <button key={l} onClick={() => patch({ nextFollowUpAt: inDays(n as number) }, `Follow-up set: ${String(l).toLowerCase()}`)} disabled={busy}>{l}</button>)}
                <input type="date" className="inp" value={toInput(c.nextFollowUpAt)} onChange={(e) => patch({ nextFollowUpAt: fromInput(e.target.value) })} aria-label="Follow-up date" data-testid="crm-followup" />
                {c.nextFollowUpAt && <button className="clear" onClick={() => patch({ nextFollowUpAt: null }, 'Follow-up cleared')} data-tip="Remove the follow-up date.">Clear</button>}
              </div>
            </section>
          )}

          {/* Log a touch */}
          {c.canEdit && (
            <section className="crm-sec">
              <h4><MessageSquare size={15} /> Log what happened <Help tip="Record each call, email, meeting, visit or text. Logging the first touch on an unclaimed lead makes it yours." /></h4>
              <form onSubmit={log} className="crm-log">
                <div className="crm-log-kinds">{LOG_KINDS.map((k) => <button type="button" key={k.key} className={logKind === k.key ? 'on' : ''} onClick={() => setLogKind(k.key)}><k.icon size={13} /> {k.label}</button>)}</div>
                <textarea className="inp" rows={3} value={logText} onChange={(e) => setLogText(e.target.value)} placeholder={logKind === 'note' ? 'A note for yourself or the team' : 'What was said, and what comes next'} data-testid="crm-log-text" />
                <div className="crm-log-foot">
                  {!locked && c.stage !== 'lost' && <label>Then follow up <select className="inp" data-tip="Set the next follow-up date as you save this entry." value={logNext === undefined ? '' : logNext === null ? 'none' : 'set'} onChange={(e) => { const v = e.target.value; setLogNext(v === '' ? undefined : v === 'none' ? null : inDays(Number(v))); }}><option value="">{c.nextFollowUpAt ? 'as planned' : 'no date'}</option><option value="1">tomorrow</option><option value="3">in 3 days</option><option value="7">in a week</option><option value="14">in 2 weeks</option><option value="30">in a month</option></select></label>}
                  <button className="pbtn primary sm" disabled={busy || !logText.trim()} data-testid="crm-log-save">Save</button>
                </div>
              </form>
            </section>
          )}

          {/* Tasks */}
          <section className="crm-sec">
            <h4><CheckCircle2 size={15} /> Tasks <Help tip="To-dos tied to this contact. Yours also show under Follow-ups, My tasks." /></h4>
            <TaskList tasks={c.tasks} onChange={async () => { await reload(); await onChanged(); }} flash={flash} />
            <form onSubmit={addTask} className="crm-inline-add"><input className="inp" value={task} onChange={(e) => setTask(e.target.value)} placeholder="Send the catalog PDF, call back about terms…" aria-label="New task" data-testid="crm-task" /><input type="date" className="inp" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} aria-label="Task due date" /><button className="pbtn primary sm" disabled={!task.trim()} data-tip="Add the task. The date is optional."><Plus size={14} /></button></form>
          </section>

          {/* History */}
          <section className="crm-sec">
            <h4>History</h4>
            <ol className="crm-timeline" data-testid="crm-timeline">
              {c.activities.map((a) => { const Icon = a.kind === 'stage' ? ArrowRight : kindIcon(a.kind); return (
                <li key={a.id} className={`t-${a.kind}`}>
                  <i><Icon size={13} /></i>
                  <div><p>{a.summary}</p><small>{a.kind !== 'stage' && <b>{LOG_KINDS.find((k) => k.key === a.kind)?.label ?? a.kind}</b>} {a.userName ?? ''} · {new Date(a.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{a.mine && <button className="crm-linkish" onClick={() => run(() => api.del(`/admin/crm/activities/${a.id}`))} data-tip="Delete this entry from the history.">Remove</button>}</small></div>
                </li>
              ); })}
            </ol>
          </section>
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Add / edit
// ---------------------------------------------------------------------------

function ContactForm({ board, contact, stage, defaultKind, inline, onClose, onSaved, onOpen }: { board: Board; contact?: Detail; stage?: Stage; defaultKind?: Kind; inline?: boolean; onClose: () => void; onSaved: (id: string) => unknown; onOpen?: (id: string) => void }) {
  const [f, setF] = useState({
    kind: contact?.kind ?? defaultKind ?? 'shop', company: contact?.company ?? '', contactName: contact?.contactName ?? '', role: contact?.role ?? '', email: contact?.email ?? '', phone: contact?.phone ?? '', website: contact?.website ?? '', address: contact?.address ?? '', postalCode: contact?.postalCode ?? '',
    city: contact?.city ?? '', region: contact?.region ?? '', country: contact?.country ?? '', priority: contact?.priority ?? 'normal', source: contact?.source ?? '', posSystem: contact?.posSystem ?? '', tags: contact?.tags.join(', ') ?? '', notes: contact?.notes ?? '',
    ownerId: contact ? contact.ownerId ?? '' : board.me, nextFollowUpAt: toInput(contact?.nextFollowUpAt ?? null),
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dup, setDup] = useState<{ id: string; company: string } | null>(null);
  const [lockedDup, setLockedDup] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const tied = !!contact?.account;
  const save = async (e: FormEvent | null, force = false) => {
    e?.preventDefault(); setBusy(true); setErr(null);
    const body: Record<string, unknown> = { ...f, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), nextFollowUpAt: fromInput(f.nextFollowUpAt), ownerId: f.ownerId || null };
    if (contact) { if (!board.admin && f.ownerId === (contact.ownerId ?? '')) delete body.ownerId; if (tied) delete body.kind; }
    else { if (stage && stage !== 'lead') body.stage = stage; if (force) body.force = true; }
    try {
      const out = contact ? await api.patch<{ contact: Detail }>(`/admin/crm/${contact.id}`, body) : await api.post<{ contact: Detail }>('/admin/crm', body);
      await onSaved(out.contact.id);
    } catch (x) {
      const det = (x as { details?: { duplicate?: { id: string; company: string }; locked?: boolean } }).details;
      const d = det?.duplicate; setLockedDup(!!det?.locked);
      if (d && !contact) setDup(d);
      setErr(errText(x));
    } finally { setBusy(false); }
  };
  const form = (
    <form onSubmit={save} className="crm-form" data-testid="crm-form">
      {!tied && <div className="crm-kind-pick">
        <button type="button" className={f.kind === 'shop' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'shop' }))}><Store size={18} /><b>Comic shop</b><span>A store that would order from the catalog</span></button>
        <button type="button" className={f.kind === 'publisher' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'publisher' }))}><BookOpen size={18} /><b>Publisher</b><span>A creator or press that would list books</span></button>
      </div>}
      <div className="field"><label>{f.kind === 'shop' ? 'Shop name' : 'Publisher name'}</label><input ref={first} value={f.company} onChange={set('company')} required maxLength={160} name="company" /></div>
      <div className="grid cols-2">
        <div className="field"><label>Contact person</label><input value={f.contactName} onChange={set('contactName')} name="contactName" /></div>
        <div className="field"><label>Role</label><input value={f.role} onChange={set('role')} placeholder={f.kind === 'shop' ? 'Owner, buyer, manager' : 'Publisher, writer, editor'} /></div>
        <div className="field"><label>Email</label><input type="email" value={f.email} onChange={set('email')} name="email" /></div>
        <div className="field"><label>Phone</label><input value={f.phone} onChange={set('phone')} name="phone" /></div>
        <div className="field"><label>Website</label><input value={f.website} onChange={set('website')} /></div>
        <div className="field"><label>Street address</label><input value={f.address} onChange={set('address')} name="address" /></div>
        <div className="field"><label>City</label><input value={f.city} onChange={set('city')} name="city" /></div>
        <div className="field"><label>State</label><input value={f.region} onChange={set('region')} name="region" /></div>
        <div className="field"><label>Zip</label><input value={f.postalCode} onChange={set('postalCode')} name="postalCode" /></div>
        <div className="field"><label>Where they came from <Help tip="How you found this lead, for example a convention or a referral." /></label><input value={f.source} onChange={set('source')} placeholder="Convention, referral, cold call" list="crm-sources" /><datalist id="crm-sources">{['Convention', 'Referral', 'Cold call', 'Walk-in', 'Social media', 'Website'].map((s) => <option key={s} value={s} />)}</datalist></div>
        {f.kind === 'shop' && <div className="field"><label>POS system <Help tip="The point-of-sale software the shop runs, if you know it." /></label><input value={f.posSystem} onChange={set('posSystem')} placeholder="ComicHub, Lightspeed, Shopify" /></div>}
        <div className="field"><label>Priority <Help tip="High priority leads show a flame on their card and in the list." /></label><select value={f.priority} onChange={set('priority')}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select></div>
        <div className="field"><label>Next follow-up</label><input type="date" value={f.nextFollowUpAt} onChange={set('nextFollowUpAt')} /></div>
        <div className="field"><label>Owner <Help tip="The one manager working this lead. Only an admin can hand a lead to someone else; Unclaimed leaves it for anyone to take." /></label><select value={f.ownerId} onChange={set('ownerId')} disabled={!board.admin && !!contact && contact.ownerId !== board.me && !!contact.ownerId}>
          {(board.admin ? board.people : board.people.filter((p) => p.id === board.me || p.id === contact?.ownerId)).map((p) => <option key={p.id} value={p.id}>{p.id === board.me ? `${p.name} (me)` : p.name}</option>)}
          <option value="">Unclaimed</option>
        </select></div>
      </div>
      <div className="field"><label>Tags <span className="hint">separate with commas</span> <Help tip="Short labels you can filter the pipeline by." /></label><input value={f.tags} onChange={set('tags')} placeholder="midwest, indie-friendly, C2E2" /></div>
      <div className="field"><label>Notes</label><textarea rows={3} value={f.notes} onChange={set('notes')} /></div>
      {err && <div className="crm-note bad" role="alert"><span>{err}</span>{dup && <span className="crm-dup"><button type="button" className="pbtn soft xs" onClick={() => onOpen?.(dup.id)} data-tip="Open the contact that is already on file.">Open it</button>{!lockedDup && <button type="button" className="pbtn ghost xs" onClick={() => save(null, true)} data-tip="Save this as a second contact even though one looks the same.">Add anyway</button>}</span>}</div>}
      <div className="crm-form-foot"><button type="button" className="pbtn ghost" onClick={onClose}>Cancel</button><button className="pbtn primary" disabled={busy} data-testid="crm-save">{busy ? 'Saving…' : contact ? 'Save changes' : 'Add contact'}</button></div>
    </form>
  );
  return inline ? form : <Drawer open onClose={onClose} width={640} title="New contact">{form}</Drawer>;
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return <div className="crm-modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="crm-modal" role="dialog" aria-modal="true" aria-label={title}><header><h3>{title}</h3><button className="crm-x" onClick={onClose} aria-label="Close"><X size={16} /></button></header>{children}</div></div>;
}

function InviteDialog({ contact, onClose, onDone }: { contact: Contact; onClose: () => void; onDone: (msg: string, bad?: boolean) => unknown }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const what = contact.kind === 'shop' ? 'wholesale account' : 'publisher';
  const go = async (send: boolean) => {
    setBusy(true); setErr(null);
    try {
      const out = await api.post<{ link: string; mail: { sent: boolean; error?: string } | null }>(`/admin/crm/${contact.id}/invite`, { send, message });
      if (send && out.mail && !out.mail.sent) { setErr(`The email could not be sent (${out.mail.error ?? 'unknown reason'}). You can copy the link instead.`); return; }
      if (!send) { try { await navigator.clipboard.writeText(out.link); } catch { /* the link is on the contact either way */ } }
      await onDone(send ? `Invitation sent to ${contact.email}` : 'Invitation link copied. It is on the contact too.');
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Invite ${contact.company} to apply`} onClose={onClose}>
      <p className="dim">They get a personal link to the {what} application, filled in with what you have on file. When they apply through it, this contact moves to Applied on its own and you are told{contact.kind === 'shop' ? ', and the shop is credited to you' : ''}.</p>
      <div className="field"><label>A personal note <span className="hint">optional; goes at the top of the email</span></label><textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Great talking with you today${contact.contactName ? `, ${contact.contactName.split(' ')[0]}` : ''}. Here is the link we spoke about.`} data-testid="invite-message" /></div>
      {!contact.email && <div className="crm-note">There is no email address on this contact, so copy the link and send it yourself.</div>}
      {err && <div className="crm-note bad" role="alert">{err}</div>}
      <div className="crm-form-foot"><button className="pbtn ghost" onClick={() => go(false)} disabled={busy} data-testid="invite-copy" data-tip="Make the link and copy it without sending an email. The contact still moves to Invited."><Copy size={14} /> Copy the link only</button><button className="pbtn primary" onClick={() => go(true)} disabled={busy || !contact.email} data-testid="invite-send" data-tip={contact.email ? 'Email the application link with your note. The contact moves to Invited.' : 'Disabled: this contact has no email address. Copy the link instead.'}><Send size={14} /> {busy ? 'Sending…' : `Email ${contact.email ?? 'the invitation'}`}</button></div>
    </Modal>
  );
}

function LostDialog({ contact, onClose, onDone }: { contact: Contact; onClose: () => void; onDone: () => unknown }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => { e.preventDefault(); try { await api.patch(`/admin/crm/${contact.id}`, { stage: 'lost', lostReason: reason }); await onDone(); } catch (x) { setErr(errText(x)); } };
  return (
    <Modal title={`Set ${contact.company} aside`} onClose={onClose}>
      <form onSubmit={save}>
        <p className="dim">Nothing is deleted. The history stays, and you can reopen the contact any time.</p>
        <div className="crm-quick reasons">{['Not interested', 'No reply', 'Bad timing', 'Not a fit', 'Closed down'].map((r) => <button type="button" key={r} className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>{r}</button>)}</div>
        <div className="field"><label>Why</label><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="A word on why, for next time" data-testid="lost-reason" /></div>
        {err && <div className="crm-note bad">{err}</div>}
        <div className="crm-form-foot"><button type="button" className="pbtn ghost" onClick={onClose}>Cancel</button><button className="pbtn primary" data-testid="lost-save" data-tip="Set the contact aside. Nothing is deleted, and it can be reopened later.">Mark lost</button></div>
      </form>
    </Modal>
  );
}

function ImportDialog({ onClose, onDone, defaultKind }: { onClose: () => void; onDone: (msg: string) => unknown; defaultKind: Kind | null }) {
  const [csv, setCsv] = useState('');
  const [name, setName] = useState('');
  // Asked every time: a list filed under the wrong type is a mess to undo.
  const [kind, setKind] = useState<Kind | null>(defaultKind);
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (file: File | undefined) => { if (!file) return; setName(file.name); setCsv(await file.text()); };
  const go = async () => {
    setBusy(true); setErr(null);
    try { const out = await api.post<{ added: number; skipped: number; lost: number }>('/admin/crm/import', { csv, kind, mine }); await onDone(`${out.added} contact${out.added === 1 ? '' : 's'} added${out.skipped ? `, ${out.skipped} already on file` : ''}${out.lost ? `, ${out.lost} closed shops set aside as lost` : ''}`); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Import a list of leads" onClose={onClose}>
      <p className="dim">A CSV with a heading row. It needs a <b>Company</b> (or Name) column; Contact, Email, Phone, Website, Address, City, State, Zip, Region, Status, Source, Tags and Notes are read when present. Rows already in the CRM are skipped. A shop whose status is Closed comes in as lost.</p>
      <div className="crm-import-kind" data-testid="import-kind">
        <b>What is in this file?</b>
        <div>
          <button type="button" className={kind === 'shop' ? 'on k-shop' : 'k-shop'} onClick={() => setKind('shop')} aria-pressed={kind === 'shop'} data-testid="import-shops"><Store size={18} /> Comic shops</button>
          <button type="button" className={kind === 'publisher' ? 'on k-publisher' : 'k-publisher'} onClick={() => setKind('publisher')} aria-pressed={kind === 'publisher'} data-testid="import-publishers"><BookOpen size={18} /> Publishers</button>
        </div>
        <span className="dim">{kind ? `Every row is filed as a ${kind === 'shop' ? 'comic shop' : 'publisher'}, unless the file has a Type column that says otherwise.` : 'Choose one before importing.'}</span>
      </div>
      <div className="seg" style={{ marginBottom: '.8rem' }}><button className={!mine ? 'on' : ''} onClick={() => setMine(false)} data-testid="import-unclaimed" data-tip="Imported leads have no owner. Any manager can take one by working it."><Users size={14} /> A shared list: leave them unclaimed</button><button className={mine ? 'on' : ''} onClick={() => setMine(true)} data-tip="Imported leads are assigned to you."><UserRound size={14} /> They are my leads</button></div>
      <label className="crm-file"><Upload size={18} /><span>{name || 'Choose a .csv file'}</span><input type="file" accept=".csv,text/csv" onChange={(e) => pick(e.target.files?.[0])} data-testid="import-file" /></label>
      <div className="field" style={{ marginTop: '.8rem' }}><label>Or paste it</label><textarea rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'Company,Contact,Email,City,State\nSample Comic Shop,Shop Owner,owner@example.com,Chicago,IL'} data-testid="import-text" /></div>
      {err && <div className="crm-note bad" role="alert">{err}</div>}
      <div className="crm-form-foot"><button className="pbtn ghost" onClick={onClose}>Cancel</button><button className="pbtn primary" disabled={busy || !csv.trim() || !kind} onClick={go} data-testid="import-go" data-tip={!csv.trim() ? 'Disabled: choose a file or paste the rows first.' : !kind ? 'Disabled: say whether the file holds comic shops or publishers.' : 'Add every new row as a contact. Up to 10,000 rows at a time.'}>{busy ? 'Importing…' : kind ? `Import as ${kind === 'shop' ? 'comic shops' : 'publishers'}` : 'Import'}</button></div>
    </Modal>
  );
}
