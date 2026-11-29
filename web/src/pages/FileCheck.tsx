/**
 * /file-check: drop a PDF, pick the format and which file it is, and get the
 * checklist a print file is held to: a green tick or a red cross per rule,
 * with what to fix. The file is read on our server and deleted the moment the
 * check finishes; nothing is stored. The same content checks run on every
 * print PDF uploaded to a listing.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, ShieldCheck } from 'lucide-react';
import { BRAND, GuidePage, Section, Callout, RelatedLinks } from '../components/GuideParts';
import { useSeo } from '../lib/seo';
import { api, ApiError } from '../api/client';

interface Format { key: string; label: string; trimW: number; trimH: number; pageW: number; pageH: number }
interface Check { id: string; label: string; status: 'pass' | 'fail' | 'info'; detail: string; reason?: string }
interface Result {
  report: { ok: boolean; headline: string; pages: number | null; pageSize: string | null; version: string | null; checks: Check[]; reasons: string[] };
  file: { name: string; size: number };
  kind: string;
  format: { key: string; label: string } | null;
}

const KINDS = [
  { key: 'interior', label: 'Interior PDF', hint: 'every interior page, no covers' },
  { key: 'cover', label: 'Cover PDF', hint: '4 single pages, or one wrap for a trade' },
  { key: 'artwork', label: 'Single-page artwork', hint: 'one page' },
];

const fmt = (n: number) => String(Number(n.toFixed(3)));
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const FLAT_REASONS = ['transparency', 'masks', 'page_wrappers', 'pdf_version', 'image_format', 'fonts', 'low_resolution', 'corrupted', 'color_mode'];
const SIZE_REASONS = ['wrong_size', 'no_bleed', 'spreads', 'wrong_orientation', 'mixed_page_sizes', 'crop_marks'];

export function FileCheck() {
  useSeo({ title: 'File Checker: is my PDF print-ready?', description: 'Upload a cover or interior PDF and get a pass or fail checklist: page size and bleed, page count, flattened transparency, masks, RGB color, image resolution, fonts and PDF version. Free; your file is deleted after the check.' });
  const [formats, setFormats] = useState<Format[]>([]);
  const [format, setFormat] = useState('standard');
  const [custom, setCustom] = useState('');
  const [kind, setKind] = useState('interior');
  const [pages, setPages] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => { api.get<{ formats: Format[] }>('/file-check/formats').then((r) => setFormats(r.formats)).catch(() => undefined); }, []);
  const chosen = formats.find((f) => f.key === format) ?? null;

  async function send(file: File | null | undefined) {
    if (!file) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      fd.append('format', format);
      if (format === 'custom') fd.append('customSize', custom);
      if (kind === 'interior' && pages.trim()) fd.append('expectedPages', pages.trim());
      setResult(await api.postForm<Result>('/file-check', fd));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The check could not run. Please try again.');
    } finally { setBusy(false); }
  }

  const failed = result?.report.checks.filter((c) => c.status === 'fail') ?? [];
  const good = BRAND.leaf;
  const bad = BRAND.ember;

  return (
    <GuidePage
      eyebrow="For publishers · File Checker"
      title="Is my PDF print-ready?"
      intro="Drop your PDF here and get the checklist every print file is held to: page size and bleed, page count, flattened transparency, masks, RGB color, image resolution, fonts and PDF version. Green means it will clear; red tells you exactly what to fix."
    >
      <Section id="check" title="Check a file">
        <div className="form-grid" style={{ marginBottom: '1rem' }}>
          <div className="field">
            <label htmlFor="fc-kind">Which file is this?</label>
            <select id="fc-kind" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="fc-kind">
              {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}: {k.hint}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fc-format">Format (trim size)</label>
            <select id="fc-format" value={format} onChange={(e) => setFormat(e.target.value)} data-testid="fc-format">
              {formats.map((f) => <option key={f.key} value={f.key}>{f.label}: {fmt(f.trimW)} × {fmt(f.trimH)} in (page {fmt(f.pageW)} × {fmt(f.pageH)} with bleed)</option>)}
              <option value="custom">Another size…</option>
            </select>
          </div>
          {format === 'custom' && (
            <div className="field"><label htmlFor="fc-custom">Trim size (width × height, inches)</label><input id="fc-custom" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. 7 × 10" /></div>
          )}
          {kind === 'interior' && (
            <div className="field"><label htmlFor="fc-pages">Interior page count <span className="dim">optional</span></label><input id="fc-pages" type="number" min={1} value={pages} onChange={(e) => setPages(e.target.value)} placeholder="as on your listing, e.g. 24" /></div>
          )}
        </div>

        <label
          data-testid="fc-drop"
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void send(e.dataTransfer.files?.[0]); }}
          style={{ display: 'block', border: `2px dashed ${dragging ? BRAND.honey : '#CDB98F'}`, borderRadius: 16, padding: '2.25rem 1.25rem', textAlign: 'center', background: dragging ? BRAND.honeySoft : BRAND.safeSoft, cursor: busy ? 'wait' : 'pointer', transition: 'background .15s, border-color .15s' }}
        >
          <input type="file" accept=".pdf,application/pdf" style={{ display: 'none' }} disabled={busy} onChange={(e) => { void send(e.target.files?.[0]); e.currentTarget.value = ''; }} data-testid="fc-input" />
          <FileUp size={34} style={{ color: BRAND.safe }} />
          <div className="display-md" style={{ fontSize: '1.2rem', marginTop: '.4rem' }}>{busy ? 'Checking: uploading, then reading every page…' : 'Drop a PDF here, or click to choose one'}</div>
          <div className="dim" style={{ fontSize: '.9rem', marginTop: '.35rem' }}>
            {chosen ? `Checking as ${KINDS.find((k) => k.key === kind)?.label} for ${chosen.label}: every page ${fmt(chosen.pageW)} × ${fmt(chosen.pageH)} in.` : format === 'custom' ? 'Enter your trim size above.' : 'Pick the file type and format above.'}
          </div>
        </label>
        <p className="dim" style={{ fontSize: '.86rem', marginTop: '.7rem', display: 'flex', gap: '.45rem', alignItems: 'flex-start' }}>
          <ShieldCheck size={16} style={{ color: good, flex: 'none', marginTop: '.15rem' }} />
          <span><strong>Private.</strong> Your file is sent to our server only to be read, and is deleted the moment the check finishes. It is not saved, not attached to anything, and nobody looks at it.</span>
        </p>
        {error && <div className="notice bad" style={{ marginTop: '.75rem' }} data-testid="fc-error">{error}</div>}

        {result && (
          <div data-testid="fc-result" style={{ marginTop: '1.25rem', border: `2px solid ${result.report.ok ? good : bad}`, borderRadius: 14, overflow: 'hidden', background: BRAND.paper }}>
            <div style={{ padding: '1rem 1.15rem', background: result.report.ok ? '#EAF5ED' : BRAND.emberSoft, display: 'flex', gap: '.85rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <span aria-hidden="true" style={{ width: '2.4rem', height: '2.4rem', borderRadius: '50%', display: 'grid', placeItems: 'center', background: result.report.ok ? good : bad, color: '#fff', fontSize: '1.3rem', fontWeight: 800, flex: 'none' }}>{result.report.ok ? '✓' : '✗'}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: '1.08rem' }} data-testid="fc-headline">{result.report.headline}</div>
                <div className="dim" style={{ fontSize: '.86rem' }}>
                  {result.file.name} · {size(result.file.size)}{result.report.pages ? ` · ${result.report.pages} page${result.report.pages === 1 ? '' : 's'}` : ''}{result.report.pageSize ? ` · ${result.report.pageSize}` : ''}{result.report.version ? ` · PDF ${result.report.version}` : ''}
                </div>
              </div>
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {result.report.checks.map((c) => (
                <li key={c.id} data-testid={`fc-check-${c.id}`} data-status={c.status} style={{ display: 'grid', gridTemplateColumns: '2rem 1fr', gap: '.6rem', padding: '.75rem 1.15rem', borderTop: `1px solid ${BRAND.line}`, alignItems: 'start' }}>
                  <span aria-label={c.status} style={{ fontWeight: 800, fontSize: '1.15rem', lineHeight: 1.2, color: c.status === 'pass' ? good : c.status === 'fail' ? bad : BRAND.muted }}>
                    {c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : 'ⓘ'}
                  </span>
                  <div>
                    <div style={{ fontWeight: 700 }}>{c.label}</div>
                    <div style={{ fontSize: '.9rem', color: c.status === 'fail' ? '#7A2415' : 'var(--p-text-dim)', lineHeight: 1.55 }}>{c.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
            {failed.length > 0 && (
              <div style={{ padding: '.95rem 1.15rem', borderTop: `1px solid ${BRAND.line}`, background: BRAND.safeSoft, fontSize: '.92rem' }}>
                <strong>How to fix it:</strong>{' '}
                {failed.some((c) => FLAT_REASONS.includes(c.reason ?? '')) && <><Link to="/file-prep#flat">Flat files: no transparency, no masks</Link> · <Link to="/file-prep#color">Color: stay in RGB</Link> · </>}
                {failed.some((c) => SIZE_REASONS.includes(c.reason ?? '')) && <><Link to="/file-prep#page-size">Page sizes with bleed</Link> · </>}
                <Link to="/file-prep">The whole file prep guide</Link>
              </div>
            )}
          </div>
        )}
      </Section>

      <Section id="what" title="What the checker looks at">
        <p>Every one of these is a rule a file can fail on its own, so the checker is exact about them. The art itself is confirmed by a person at prepress.</p>
        <ul style={{ lineHeight: 1.7 }}>
          <li><strong>Page size and bleed.</strong> Every page is the trim plus 0.125 in on every side, upright, single pages, all the same size, no crop marks.</li>
          <li><strong>Page count.</strong> A Cover PDF is four single pages (or one wrap for a trade); an interior matches the count on your listing, or a multiple of 4.</li>
          <li><strong>Flat content.</strong> No soft masks, transparency groups, blend modes or partial opacity; no stencil or image masks; pages drawn directly, not wrapped in a form with a clipping mask.</li>
          <li><strong>Images.</strong> 300 ppi at the printed size (minimum 250), 8-bit, no JPEG 2000 or JBIG2.</li>
          <li><strong>Color.</strong> RGB (sRGB) throughout: no CMYK, no spot colors. Converting to CMYK yourself clips the colors to an offset-press gamut before the press ever sees them, so the result prints flat.</li>
          <li><strong>Fonts</strong> embedded or outlined. <strong>PDF version</strong> 1.4 or lower (the PDF/X-3 preset). Every resource a page draws is present in the file.</li>
        </ul>
        <Callout kind="tip" title="Make it pass first time">
          Build the page at the size for your format, keep it in RGB, and export with the PDF/X-3 preset, transparency flattened. The <Link to="/file-prep#export-pdf">file prep guide</Link> has the settings for each app.
        </Callout>
      </Section>

      <RelatedLinks links={[{ to: '/file-prep', label: 'File prep guide' }, { to: '/specs', label: 'File specs at a glance' }, { to: '/handbook', label: 'Publisher handbook' }, { to: '/contact', label: 'Ask a question' }]} />
    </GuidePage>
  );
}
