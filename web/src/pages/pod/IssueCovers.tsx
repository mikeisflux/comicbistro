/**
 * The covers of one issue, managed from the issue's own page. A publisher
 * adds a cover by naming it and choosing its picture; the story details and
 * the interior pages are shared with the main cover, so nothing is typed or
 * uploaded twice. Each cover is still ordered by shops on its own.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ImagePlus, Plus, Send, Trash2, FileUp, ChevronDown, ChevronUp, Check } from 'lucide-react';
import { api } from '../../api/client';
import { money } from '../../lib/pod';
import { StatusPill, Thumb, errText } from '../../components/pod/ui';
import { Help } from '../../components/Tips';

export interface IssueCover {
  id: string; catalogKey: string; coverDescription: string | null; upc: string | null; upcLocked: boolean; status: string; statusLabel: string; coverImageUrl: string | null;
  msrpCents: number; incentiveRatio: string | null; coverArtist: string | null; printedByUs: boolean; hasCoverPdf: boolean; editable: boolean; needs: string[]; removable: boolean;
}
interface Props {
  listingId: string; thisCover: IssueCover; formDirty?: boolean;
  covers: IssueCover[]; max: number; onChanged: () => Promise<void> | void; show: (text: string, bad?: boolean) => void;
}
const RATIOS = ['1:5', '1:10', '1:15', '1:20', '1:25', '1:50', '1:100'];
const dollars = (c: number) => (c / 100).toFixed(2);
const cents = (s: string) => Math.round((parseFloat(s) || 0) * 100);
const letter = (n: number) => `Cover ${String.fromCharCode(66 + Math.min(n, 24))}`;

async function sendFile(listingId: string, kind: 'cover_image' | 'cover', file: File): Promise<string | null> {
  const fd = new FormData(); fd.append('kind', kind); fd.append('file', file);
  const r = await api.postForm<{ preflight: { status: string; headline: string } | null }>(`/pod/publisher/listings/${listingId}/files`, fd);
  return r.preflight?.status === 'changes_required' ? r.preflight.headline : null;
}

function FilePick({ label, accept, file, onPick, testid, icon }: { label: string; accept: string; file: File | null; onPick: (f: File | null) => void; testid: string; icon: 'image' | 'pdf' }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <input ref={ref} type="file" accept={accept} hidden data-testid={testid} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
      <button type="button" className={`pbtn ${file ? 'soft' : 'ghost'} sm`} onClick={() => ref.current?.click()} style={{ maxWidth: '100%' }}>
        {file ? <Check size={14} /> : icon === 'image' ? <ImagePlus size={14} /> : <FileUp size={14} />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file ? file.name : label}</span>
      </button>
    </div>
  );
}

/** One of the other covers: a summary line that opens into its few own details. */
function CoverRow({ c, open, onToggle, onChanged, show, self, formDirty }: { c: IssueCover; open: boolean; onToggle: () => void; onChanged: Props['onChanged']; show: Props['show']; self?: boolean; formDirty?: boolean }) {
  const [f, setF] = useState({ name: c.coverDescription ?? '', upc: c.upc ?? '', price: dollars(c.msrpCents) });
  const [busy, setBusy] = useState<string | null>(null);
  const dirty = f.name !== (c.coverDescription ?? '') || f.upc !== (c.upc ?? '') || cents(f.price) !== c.msrpCents;
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn(); await onChanged(); } catch (x) { show(errText(x), true); } finally { setBusy(null); } };
  const save = () => run('save', async () => { await api.patch(`/pod/publisher/listings/${c.id}`, { coverDescription: f.name.trim(), msrpCents: cents(f.price), ...(c.upcLocked ? {} : { upc: f.upc.trim() || null }) }); show('Cover saved'); });
  const upload = (kind: 'cover_image' | 'cover', file: File) => run(kind, async () => { const bad = await sendFile(c.id, kind, file); show(bad ?? (kind === 'cover' ? 'Cover PDF uploaded' : 'Picture uploaded'), Boolean(bad)); });
  const submit = () => run('submit', async () => { await api.post(`/pod/publisher/listings/${c.id}/submit`); show(`${c.coverDescription ?? 'Cover'} sent for review`); });
  const remove = () => { if (!window.confirm(`Remove ${c.coverDescription ?? 'this cover'}? Its picture and files are deleted.`)) return; void run('remove', async () => { await api.del(`/pod/publisher/listings/${c.id}`); show('Cover removed'); }); };
  const imgRef = useRef<HTMLInputElement>(null); const pdfRef = useRef<HTMLInputElement>(null);
  return (
    <div data-testid={self ? 'cover-row-self' : 'cover-row'} data-cover={c.coverDescription ?? ''} style={{ borderTop: self ? 'none' : '1px solid var(--p-line, #e3dccb)', padding: '.65rem 0' }}>
      <button type="button" onClick={onToggle} data-testid="cover-toggle" style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: '.65rem', alignItems: 'center', width: '100%' }} data-tip={c.editable ? 'Open to change this cover’s name, UPC, price, picture or print file.' : 'Open to see this cover.'}>
        <Thumb url={c.coverImageUrl} title={c.coverDescription ?? 'Cover'} size={40} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: 'block' }}>{c.coverDescription ?? 'Cover'}{c.incentiveRatio ? <span className="dim" style={{ fontWeight: 600 }}> · {c.incentiveRatio} incentive</span> : null}</b>
          <span className="dim" style={{ fontSize: '.78rem' }}>{money(c.msrpCents)} · {c.upc ? `UPC ${c.upc}` : 'No UPC yet'}{self ? ' · the cover on this page' : ''}</span>
          {c.editable && c.needs.length > 0 && <span data-testid="cover-needs" style={{ display: 'block', fontSize: '.78rem', color: '#a35a00', fontWeight: 600 }}>Still needs {c.needs.join(' and ')}</span>}
        </span>
        <StatusPill status={c.status} />
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && (
        <div style={{ marginTop: '.7rem', display: 'grid', gap: '.6rem' }}>
          {c.editable && self && formDirty ? <p className="dim" style={{ margin: 0, fontSize: '.85rem' }}>You have unsaved changes in the form. Press “Save changes” at the top first, then edit this cover here.</p> : c.editable ? <>
            <div className="field"><label>Cover name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="cover-name" /></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: '.6rem' }}>
              <div className="field"><label>UPC <Help tip={c.upcLocked ? 'This cover carries one of our barcodes. Open its full page to release it.' : 'This cover’s own barcode number. Every cover needs a different one.'} /></label><input value={f.upc} disabled={c.upcLocked} onChange={(e) => setF({ ...f, upc: e.target.value })} data-testid="cover-upc" /></div>
              <div className="field"><label>Cover price</label><input value={f.price} inputMode="decimal" onChange={(e) => setF({ ...f, price: e.target.value })} data-testid="cover-price" /></div>
            </div>
            <input ref={imgRef} type="file" accept="image/*" hidden data-testid="cover-row-image" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload('cover_image', x); e.target.value = ''; }} />
            <input ref={pdfRef} type="file" accept="application/pdf" hidden data-testid="cover-row-pdf" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload('cover', x); e.target.value = ''; }} />
            <div className="row" style={{ flexWrap: 'wrap', gap: '.4rem' }}>
              <button type="button" className="pbtn ghost sm" disabled={busy !== null} onClick={() => imgRef.current?.click()} data-tip="The picture shops see for this cover."><ImagePlus size={14} /> {busy === 'cover_image' ? 'Uploading…' : c.coverImageUrl ? 'Replace picture' : 'Add picture'}</button>
              {c.printedByUs && <button type="button" className="pbtn ghost sm" disabled={busy !== null} onClick={() => pdfRef.current?.click()} data-tip="The print-ready cover file for this cover: front, spine and back as one spread, with bleed."><FileUp size={14} /> {busy === 'cover' ? 'Checking…' : c.hasCoverPdf ? 'Replace cover PDF' : 'Add cover PDF'}</button>}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: '.4rem' }}>
              <button type="button" className="pbtn primary sm" disabled={!dirty || !f.name.trim() || busy !== null} onClick={() => void save()} data-testid="cover-save">{busy === 'save' ? 'Saving…' : 'Save'}</button>
              {!self && <button type="button" className="pbtn glow sm" disabled={dirty || c.needs.length > 0 || busy !== null} onClick={() => void submit()} data-testid="cover-submit" data-tip={dirty ? 'Save your changes first.' : c.needs.length ? `This cover still needs ${c.needs.join(' and ')}.` : 'Sends this cover to us for review.'}><Send size={14} /> {busy === 'submit' ? 'Sending…' : 'Send for review'}</button>}
              {c.removable && !self && <button type="button" className="pbtn ghost sm" disabled={busy !== null} onClick={remove} data-testid="cover-remove" data-tip="Deletes this cover. The other covers are not touched."><Trash2 size={14} /> Remove</button>}
            </div>
            {self && <span className="dim" style={{ fontSize: '.8rem' }}>The same name, UPC and price are in the form on this page. When everything is ready, use “Submit for review” at the top.</span>}
          </> : <p className="dim" style={{ margin: 0, fontSize: '.85rem' }}>This cover is {c.statusLabel.toLowerCase()}, so its details are locked{c.status === 'SUBMITTED' ? (self ? '. Use “Withdraw” at the top of this page to take it back and edit it' : '. Open its own page and withdraw it to take it back and edit it') : ''}. Catalog id {c.catalogKey}.</p>}
          {!self && <Link to={`/publisher/listings/${c.id}`} className="dim" style={{ fontSize: '.8rem' }} data-tip="Opens this cover on a page of its own, with its history, files and barcode.">Open this cover’s own page</Link>}
        </div>
      )}
    </div>
  );
}

export function IssueCovers({ listingId, thisCover, formDirty, covers, max, onChanged, show }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | { name: string; upc: string; price: string; image: File | null; pdf: File | null; incentive: boolean; ratio: string }>(null);
  const [step, setStep] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // arriving from "Add a cover" elsewhere: bring the panel into view with the form open
  useEffect(() => {
    if (window.location.hash !== '#add-cover' || covers.length >= max) return;
    setAdding({ name: letter(covers.length), upc: '', price: dollars(thisCover.msrpCents), image: null, pdf: null, incentive: false, ratio: '1:10' });
    box.current?.scrollIntoView({ block: 'center' });
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = covers.filter((c) => c.editable && c.needs.length === 0);

  const add = async () => {
    if (!adding) return;
    let createdId: string | null = null;
    try {
      setStep('Adding the cover…');
      const r = await api.post<{ listing: { id: string } }>(`/pod/publisher/listings/${listingId}/duplicate`, { coverDescription: adding.name.trim(), upc: adding.upc.trim() || null, msrpCents: cents(adding.price), incentiveRatio: adding.incentive ? adding.ratio : null });
      createdId = r.listing.id;
      if (adding.image) { setStep('Uploading the picture…'); await sendFile(createdId, 'cover_image', adding.image); }
      let pdfNote: string | null = null;
      if (adding.pdf) { setStep('Checking the cover PDF…'); pdfNote = await sendFile(createdId, 'cover', adding.pdf); }
      setAdding(null); setOpenId(pdfNote ? createdId : null);
      show(pdfNote ? `${adding.name} added, but its cover PDF needs fixing: ${pdfNote}` : `${adding.name} added`, Boolean(pdfNote));
    } catch (x) {
      // the cover may exist with a file still missing: keep it, open it, and say what happened
      if (createdId) { setAdding(null); setOpenId(createdId); show(`${adding.name} was added, but a file did not upload: ${errText(x)} Add it on the cover below.`, true); }
      else show(errText(x), true);
    } finally { setStep(null); await onChanged(); }
  };
  const sendAll = async () => {
    setBusyAll(true); let sent = 0; const failed: string[] = [];
    for (const c of ready) { try { await api.post(`/pod/publisher/listings/${c.id}/submit`); sent++; } catch (x) { failed.push(`${c.coverDescription ?? 'A cover'}: ${errText(x)}`); } }
    setBusyAll(false); await onChanged();
    show(failed.length ? `${sent} sent. ${failed.join(' ')}` : `${sent} ${sent === 1 ? 'cover' : 'covers'} sent for review`, failed.length > 0);
  };

  return (
    <div className="panel" data-testid="variant-covers" ref={box}>
      <div className="between"><h3 style={{ margin: 0 }}>Covers of this issue <Help tip="An issue can have a main cover and up to 10 more. Shops order each cover separately, so each has its own picture, UPC and price. Everything else is shared." /></h3><span className="dim" style={{ fontSize: '.8rem' }}>{covers.length + 1} {covers.length ? 'covers' : 'cover'}</span></div>

      <CoverRow self key={`${thisCover.id}:${thisCover.coverDescription}:${thisCover.upc}:${thisCover.msrpCents}`} c={thisCover} formDirty={formDirty} open={openId === thisCover.id} onToggle={() => setOpenId(openId === thisCover.id ? null : thisCover.id)} onChanged={onChanged} show={show} />

      {covers.map((c) => <CoverRow key={`${c.id}:${c.coverDescription}:${c.upc}:${c.msrpCents}`} c={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} onChanged={onChanged} show={show} />)}

      {ready.length > 0 && <div className="notice" style={{ marginTop: '.6rem', alignItems: 'center' }}><div style={{ flex: 1, fontSize: '.86rem' }}><b>{ready.length} {ready.length === 1 ? 'cover is' : 'covers are'} ready</b> and not sent for review yet.</div><button type="button" className="pbtn glow sm" disabled={busyAll} onClick={() => void sendAll()} data-testid="covers-send-all"><Send size={14} /> {busyAll ? 'Sending…' : ready.length === 1 ? 'Send it' : 'Send them all'}</button></div>}

      {covers.length < max && (adding ? (
        <div data-testid="cover-add-form" style={{ marginTop: '.8rem', padding: '.9rem', border: '2px solid #1a1613', borderRadius: 10, display: 'grid', gap: '.65rem', background: '#fffaf0' }}>
          <b>Add another cover</b>
          <div className="field"><label>1. What is this cover called?</label><input autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Cover B · Virgin variant" data-testid="variant-name" /></div>
          <div className="field"><label>2. Its picture</label><FilePick label="Choose the cover picture" accept="image/*" file={adding.image} onPick={(x) => setAdding({ ...adding, image: x })} testid="variant-image" icon="image" /></div>
          {thisCover.printedByUs && <div className="field"><label>3. Its print file <Help tip="The print-ready cover for this cover: front, spine and back as one spread, with bleed. You can add it later." /></label><FilePick label="Choose the cover PDF" accept="application/pdf" file={adding.pdf} onPick={(x) => setAdding({ ...adding, pdf: x })} testid="variant-pdf" icon="pdf" /></div>}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: '.6rem' }}>
            <div className="field"><label>UPC <span className="dim">optional</span> <Help tip="This cover’s own barcode number. Leave it empty to add it later." /></label><input value={adding.upc} onChange={(e) => setAdding({ ...adding, upc: e.target.value })} data-testid="variant-upc" /></div>
            <div className="field"><label>Cover price</label><input value={adding.price} inputMode="decimal" onChange={(e) => setAdding({ ...adding, price: e.target.value })} data-testid="variant-price" /></div>
          </div>
          <label className="field inline" style={{ cursor: 'pointer' }} data-tip="An incentive cover is earned, not ordered freely: a shop may order one copy for every so many copies of the main cover."><input type="checkbox" checked={adding.incentive} onChange={(e) => setAdding({ ...adding, incentive: e.target.checked })} data-testid="variant-incentive" /><span>Shops earn this cover by ordering the main cover</span></label>
          {adding.incentive && <div className="field"><label>One copy for every</label><select value={adding.ratio} onChange={(e) => setAdding({ ...adding, ratio: e.target.value })} data-testid="variant-ratio">{RATIOS.map((r) => <option key={r} value={r}>{r.split(':')[1]} copies of the main cover ({r})</option>)}</select></div>}
          <span className="hint dim" style={{ fontSize: '.8rem' }}>The story, credits, page count and interior pages are shared with the main cover. You do not enter or upload them again.</span>
          <div className="row"><button type="button" className="pbtn primary sm" disabled={!adding.name.trim() || !adding.image || step !== null} onClick={() => void add()} data-testid="variant-create" data-tip={!adding.image ? 'Choose the cover picture first.' : 'Adds this cover to the issue.'}>{step ?? 'Add this cover'}</button><button type="button" className="pbtn ghost sm" disabled={step !== null} onClick={() => setAdding(null)}>Cancel</button></div>
        </div>
      ) : <button type="button" className="pbtn soft sm" style={{ marginTop: '.75rem' }} onClick={() => setAdding({ name: letter(covers.length), upc: '', price: dollars(thisCover.msrpCents), image: null, pdf: null, incentive: false, ratio: '1:10' })} data-testid="variant-add" data-tip="Adds another cover of this issue. You stay on this page."><Plus size={14} /> Add another cover</button>)}
      {covers.length >= max && <p className="dim" style={{ fontSize: '.82rem', margin: '.7rem 0 0' }}>This issue has the most covers it can have ({max + 1}).</p>}
    </div>
  );
}
