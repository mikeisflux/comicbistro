/**
 * /admin/pod/catalog-export — Catalog export: turns everything offered in a
 * catalog into a print-ready order catalog (cover, how to order, contents,
 * every book by publisher, order form). Upload this edition's cover art here.
 */
import { useEffect, useRef, useState } from 'react';
import { BookOpen, Download, Eye, FileDown, ImagePlus, Paperclip, Trash2 } from 'lucide-react';
import { api } from '../../../api/client';
import { dateShort } from '../../../lib/pod';
import { DropZone, Empty, errText, useFlash, useLoad } from '../../../components/pod/ui';

interface ExCycle { id: string; name: string; status: string; catalogDate: string; focDate: string; inStoreDate: string; coverUrl: string | null; live: number; accepted: number; publishers: number }
interface Job { id: string; cycleId: string; cycleName: string; state: 'working' | 'done' | 'failed'; step: string; done: number; total: number; error?: string; name?: string; pages?: number; titles?: number; publishers?: number; missingCovers?: number; bytes?: number; print: boolean; startedAt: number }
interface Opts { size: 'letter' | 'comic'; print: boolean; include: 'live' | 'accepted'; spotlights: boolean; orderForm: boolean; roundToFour: boolean; plainCoverArt: boolean; issueLabel: string }
interface Data { cycles: ExCycle[]; jobs: Job[]; defaults: Omit<Opts, 'issueLabel'> }

const mb = (n?: number) => (n ? `${(n / 1048576).toFixed(1)} MB` : '');

function Check({ label, tip, checked, onChange, testid }: { label: string; tip: string; checked: boolean; onChange: (v: boolean) => void; testid?: string }) {
  return <label className="field inline" data-tip={tip} style={{ cursor: 'pointer' }}><input type="checkbox" data-testid={testid} checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>;
}

export function PodCatalogExport() {
  const { data, reload } = useLoad<Data>('/admin/pod/catalog-export');
  const { node, show } = useFlash();
  const [cycleId, setCycleId] = useState('');
  const [o, setO] = useState<Opts>({ size: 'letter', print: true, include: 'accepted', spotlights: true, orderForm: true, roundToFour: true, plainCoverArt: false, issueLabel: '' });
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!data || cycleId) return;
    const pick = data.cycles.find((c) => c.accepted > 0 && c.status === 'PUBLISHED') ?? data.cycles.find((c) => c.accepted > 0) ?? data.cycles[0];
    if (pick) setCycleId(pick.id);
    const running = data.jobs.find((j) => j.state === 'working');
    if (running) setJob(running);
  }, [data, cycleId]);

  // while a catalog is being built, ask how it is getting on
  useEffect(() => {
    if (job?.state !== 'working') return;
    timer.current = window.setInterval(() => {
      void api.get<{ job: Job }>(`/admin/pod/catalog-export/jobs/${job.id}`).then((r) => { setJob(r.job); if (r.job.state !== 'working') void reload(); }).catch((x) => { setJob({ ...job, state: 'failed', error: errText(x) }); });
    }, 1200);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [job?.id, job?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <p className="dim">Loading…</p>;
  const c = data.cycles.find((x) => x.id === cycleId) ?? null;
  const count = c ? (o.include === 'live' ? c.live : c.accepted) : 0;
  const set = <K extends keyof Opts>(k: K, v: Opts[K]) => setO((p) => ({ ...p, [k]: v }));

  const uploadCover = async (f: File) => {
    if (!c) return;
    setBusy('cover');
    try { const fd = new FormData(); fd.append('kind', 'cover'); fd.append('file', f); await api.postForm(`/admin/pod/cycles/${c.id}/catalog-file`, fd); show('Cover art saved'); await reload(); } catch (x) { show(errText(x), true); } finally { setBusy(null); }
  };
  const removeCover = async () => {
    if (!c) return;
    setBusy('cover');
    try { await api.patch(`/admin/pod/cycles/${c.id}`, { catalogCoverUrl: null }); show('Cover art removed'); await reload(); } catch (x) { show(errText(x), true); } finally { setBusy(null); }
  };
  const build = async () => {
    if (!c) return;
    setBusy('build');
    try { const r = await api.post<{ job: Job }>('/admin/pod/catalog-export', { cycleId: c.id, ...o }); setJob(r.job); } catch (x) { show(errText(x), true); } finally { setBusy(null); }
  };
  const attach = async (j: Job) => {
    setBusy('attach');
    try { await api.post(`/admin/pod/catalog-export/jobs/${j.id}/attach`); show('Shops can now download this catalog from the wholesale catalog page'); } catch (x) { show(errText(x), true); } finally { setBusy(null); }
  };
  const fileUrl = (j: Job, view = false) => `/api/admin/pod/catalog-export/jobs/${j.id}/file${view ? '?view=1' : ''}`;

  return (
    <>
      {node}
      <div className="toolbar" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2 className="display-md" style={{ margin: 0 }}><BookOpen size={22} style={{ verticalAlign: '-3px' }} /> Catalog export</h2>
          <p className="dim" style={{ margin: '.35rem 0 0', maxWidth: 720 }}>Builds a print-ready order catalog from everything offered in a catalog: a cover, how to order, a contents page, every book by publisher with its order code and cover price, and an order form at the back.</p>
        </div>
      </div>

      {!data.cycles.length ? <Empty title="No catalogs yet" body="Catalogs are created for each quarter automatically. Once one has books in it, export it here." /> : (
        <div className="split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', gap: '1.25rem', alignItems: 'start' }}>
          <div>
            <div className="panel" style={{ marginBottom: '1.25rem' }}>
              <h3 style={{ marginTop: 0 }}>1. Which catalog</h3>
              <div className="field">
                <label>Catalog</label>
                <select data-testid="export-cycle" value={cycleId} onChange={(e) => setCycleId(e.target.value)} data-tip="The catalog whose books go into the export.">
                  {data.cycles.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.accepted} {x.accepted === 1 ? 'book' : 'books'} · orders due {dateShort(x.focDate)}</option>)}
                </select>
              </div>
              <div className="field" style={{ marginTop: '.9rem' }}>
                <label>Which books</label>
                <select data-testid="export-include" value={o.include} onChange={(e) => set('include', e.target.value as Opts['include'])} data-tip="Everything approved puts in every book accepted for this catalog, including ones not yet published to shops. Live only keeps to books shops can order right now.">
                  <option value="accepted">Everything approved for this catalog ({c?.accepted ?? 0})</option>
                  <option value="live">Only books that are live for shops ({c?.live ?? 0})</option>
                </select>
              </div>
              <div className="field" style={{ marginTop: '.9rem' }}>
                <label>Edition name on the cover</label>
                <input data-testid="export-label" value={o.issueLabel} maxLength={40} placeholder={c?.name ?? ''} onChange={(e) => set('issueLabel', e.target.value)} data-tip="What this edition is called on the cover and in the page headers, such as January 2027. Leave empty to use the catalog's own name." />
                <span className="hint">For a monthly edition, type the month, such as January 2027. Empty uses “{c?.name}”.</span>
              </div>
            </div>

            <div className="panel" style={{ marginBottom: '1.25rem' }}>
              <h3 style={{ marginTop: 0 }}>2. This edition's cover</h3>
              <div style={{ display: 'grid', gridTemplateColumns: c?.coverUrl ? '120px minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: '1rem', alignItems: 'start' }}>
                {c?.coverUrl && <img data-testid="export-cover-art" src={c.coverUrl} alt="Cover art for this edition" style={{ width: 120, aspectRatio: '8.5 / 11', objectFit: 'cover', border: '2px solid #1a1613', borderRadius: 4 }} />}
                <div>
                  <DropZone compact accept="image/jpeg,image/png,image/webp" busy={busy === 'cover'} onFile={(f) => void uploadCover(f)} title={<><ImagePlus size={15} /> {c?.coverUrl ? 'Replace the cover art' : 'Upload cover art'}</>} hint="JPG, PNG or WebP. Upload a new one for each edition. Best at 2625 × 3375 pixels (8.75 × 11.25 in at 300 dpi), which includes the trim margin." />
                  {c?.coverUrl ? <>
                    <div style={{ marginTop: '.7rem' }}><Check testid="export-plain" label="Print my art untouched" tip="On: your art is the whole cover and nothing is printed over it, so put the name and dates in the art yourself. Off: the Comic Bistro masthead, the book count and the order dates are printed over your art." checked={o.plainCoverArt} onChange={(v) => set('plainCoverArt', v)} /></div>
                    <button className="pbtn ghost xs" style={{ marginTop: '.5rem' }} disabled={busy !== null} onClick={() => void removeCover()} data-tip="Takes this art off the catalog. The export then designs a cover from the books inside."><Trash2 size={13} /> Remove art</button>
                  </> : <p className="hint dim" style={{ margin: '.6rem 0 0', fontSize: '.8rem' }}>With no art uploaded, the export designs a cover from the books inside.</p>}
                </div>
              </div>
            </div>

            <div className="panel">
              <h3 style={{ marginTop: 0 }}>3. Layout</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '.9rem' }}>
                <div className="field">
                  <label>Page size</label>
                  <select data-testid="export-size" value={o.size} onChange={(e) => set('size', e.target.value as Opts['size'])} data-tip="Magazine is the size of a traditional order catalog. Comic matches a standard comic book, so it can be printed on the same press as the books.">
                    <option value="letter">Magazine, 8.5 × 11 in</option>
                    <option value="comic">Comic, 6.625 × 10.25 in</option>
                  </select>
                </div>
                <div className="field">
                  <label>Made for</label>
                  <select data-testid="export-print" value={o.print ? 'print' : 'screen'} onChange={(e) => set('print', e.target.value === 'print')} data-tip="A print shop needs bleed and crop marks. The screen copy leaves them off, for emailing to shops or reading on a screen.">
                    <option value="print">A print shop (bleed and crop marks)</option>
                    <option value="screen">Email and screens (no marks)</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gap: '.45rem', marginTop: '1rem' }}>
                <Check label="Spotlight each publisher's lead book" tip="The first book of each publisher gets a large feature at the top of its section. Turn off to fit more books on each page." checked={o.spotlights} onChange={(v) => set('spotlights', v)} />
                <Check label="Order form at the back" tip="A list of every order code with a box for the quantity, for shops that like to fill it in on paper first." checked={o.orderForm} onChange={(v) => set('orderForm', v)} />
                <Check label="Round up to a multiple of 4 pages" tip="Stapled booklets must have a page count that divides by four. Any extra pages needed are added as lined notes pages before the back cover." checked={o.roundToFour} onChange={(v) => set('roundToFour', v)} />
              </div>
            </div>
          </div>

          <div>
            <div className="panel" style={{ marginBottom: '1.25rem' }}>
              <h3 style={{ marginTop: 0 }}>4. Build it</h3>
              {c && <p style={{ margin: '0 0 .9rem' }}><b>{o.issueLabel.trim() || c.name}</b>: {count} {count === 1 ? 'book' : 'books'} from {c.publishers} {c.publishers === 1 ? 'publisher' : 'publishers'}. Final orders due {dateShort(c.focDate)}, in stores {dateShort(c.inStoreDate)}.</p>}
              <button data-testid="export-build" className="pbtn glow" disabled={!c || !count || busy !== null || job?.state === 'working'} onClick={() => void build()} data-tip={!count ? 'There are no books in this catalog to export yet.' : 'Builds the catalog PDF. A large catalog takes a minute or two.'}><FileDown size={16} /> {job?.state === 'working' ? 'Building…' : 'Build the catalog PDF'}</button>
              {!count && c && <p className="dim" style={{ margin: '.7rem 0 0', fontSize: '.85rem' }}>This catalog has no approved books yet, so there is nothing to export.</p>}

              {job && <div data-testid="export-job" data-state={job.state} style={{ marginTop: '1.1rem', paddingTop: '1rem', borderTop: '1px solid var(--p-line, #e3dccb)' }}>
                {job.state === 'working' && <>
                  <b>{job.step}{job.total ? `: ${job.done} of ${job.total}` : ''}</b>
                  <div style={{ height: 8, background: '#eee4cd', borderRadius: 99, overflow: 'hidden', marginTop: '.5rem' }}><div style={{ height: '100%', width: `${job.total ? Math.max(4, (job.done / job.total) * 100) : 8}%`, background: '#c8871a', transition: 'width .4s' }} /></div>
                  <p className="dim" style={{ margin: '.5rem 0 0', fontSize: '.82rem' }}>You can leave this page; it carries on and the result is kept below for six hours.</p>
                </>}
                {job.state === 'failed' && <p style={{ color: '#c81e24', fontWeight: 600, margin: 0 }}>The catalog could not be built: {job.error}</p>}
                {job.state === 'done' && <>
                  <b data-testid="export-done">Ready: {job.pages} pages, {job.titles} books, {mb(job.bytes)}</b>
                  {job.missingCovers ? <p style={{ color: '#a35a00', margin: '.4rem 0 0', fontSize: '.85rem' }}>{job.missingCovers} {job.missingCovers === 1 ? 'book has' : 'books have'} no cover picture, so a placeholder with the title was printed. Add the covers on the listings and build again.</p> : null}
                  <div className="row" style={{ marginTop: '.8rem', flexWrap: 'wrap' }}>
                    <a className="pbtn glow sm" href={fileUrl(job)} data-testid="export-download" data-tip="Saves the PDF to your computer, ready to send to a print shop."><Download size={14} /> Download PDF</a>
                    <a className="pbtn ghost sm" href={fileUrl(job, true)} target="_blank" rel="noreferrer" data-tip="Opens the PDF in a new tab to look through it."><Eye size={14} /> Look through it</a>
                    {!job.print && <button className="pbtn ghost sm" disabled={busy !== null} onClick={() => void attach(job)} data-testid="export-attach" data-tip="Makes this the catalog PDF shops download from their wholesale catalog page. It replaces the one there now."><Paperclip size={14} /> Give it to shops</button>}
                  </div>
                  {job.print && <p className="dim" style={{ margin: '.7rem 0 0', fontSize: '.82rem' }}>This is the print-shop version, with crop marks. To give shops a copy to read, build it again made for “Email and screens”.</p>}
                </>}
              </div>}
            </div>

            <div className="panel" style={{ marginBottom: '1.25rem' }}>
              <h3 style={{ marginTop: 0 }}>For the print shop</h3>
              <ul className="dim" style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '.86rem', lineHeight: 1.55 }}>
                <li>Trim size {o.size === 'letter' ? '8.5 × 11 in' : '6.625 × 10.25 in'}, with 0.125 in bleed on every side and crop marks.</li>
                <li>Everything the export draws is CMYK, with the fonts embedded. Cover pictures go in as the publishers uploaded them.</li>
                <li>Page 1 is the front cover and the last page is the back cover. Inside pages run in reading order.</li>
              </ul>
            </div>

            {data.jobs.filter((j) => j.state === 'done' && j.id !== job?.id).length > 0 && <div className="panel">
              <h3 style={{ marginTop: 0 }}>Built earlier today</h3>
              {data.jobs.filter((j) => j.state === 'done' && j.id !== job?.id).map((j) => (
                <div key={j.id} className="between" style={{ padding: '.45rem 0', borderTop: '1px solid var(--p-line, #e3dccb)' }}>
                  <span><b>{j.cycleName}</b> <span className="dim">· {j.pages} pages · {j.print ? 'print' : 'screen'} · {new Date(j.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></span>
                  <a className="pbtn ghost xs" href={fileUrl(j)} data-tip="Saves this PDF to your computer."><Download size={13} /> Download</a>
                </div>
              ))}
            </div>}
          </div>
        </div>
      )}
    </>
  );
}
