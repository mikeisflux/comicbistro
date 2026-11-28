import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { errorMessage, useConfirm, usePrompt, useToast } from '../../components/admin/ui';

type Section = 'store' | 'payments' | 'email' | 'storage' | 'backup';
const SECTIONS: Section[] = ['store', 'payments', 'email', 'storage', 'backup'];
const SECTION_LABEL: Partial<Record<Section, string>> = { store: 'Brand & contact' };

interface SettingsMap {
  [key: string]: unknown;
}

export function AdminSettings() {
  // ?section=costs deep-links a tab (the order page links straight to Print costs).
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('section') as Section | null;
  const section: Section = fromUrl && SECTIONS.includes(fromUrl) ? fromUrl : 'store';
  const setSection = (s: Section) => setParams(s === 'store' ? {} : { section: s }, { replace: true });

  return (
    <div>
      <h1>Settings</h1>
      <div className="admin-card" style={{ padding: 0, marginBottom: '1rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', borderBottom: '1px solid var(--border)', padding: '0 .5rem' }}>
          {SECTIONS.map((s) => (
            <button
              key={s}
              onClick={() => setSection(s)}
              style={{
                padding: '.85rem 1rem',
                background: 'transparent',
                border: 'none',
                borderBottom: section === s ? '3px solid var(--brand)' : '3px solid transparent',
                color: section === s ? 'var(--brand)' : 'var(--ink)',
                fontWeight: 600,
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {SECTION_LABEL[s] ?? s}
            </button>
          ))}
        </div>
      </div>
      {section === 'store' && <StoreSection />}
      {section === 'payments' && <PaymentsSection />}
      {section === 'email' && <EmailSection />}
      {section === 'storage' && <StorageSection />}
      {section === 'backup' && <BackupSection />}
    </div>
  );
}

function useSettings() {
  const [settings, setSettings] = useState<SettingsMap>({});
  const [secretKeys, setSecretKeys] = useState<string[]>([]);
  const load = () =>
    api.get<{ settings: SettingsMap; secretKeys: string[] }>('/admin/settings').then((r) => {
      setSettings(r.settings);
      setSecretKeys(r.secretKeys);
    });
  useEffect(() => { void load(); }, []);
  const save = async (key: string, value: unknown) => {
    await api.put('/admin/settings', { key, value });
    void load();
  };
  const saveBulk = async (entries: { key: string; value: unknown }[]) => {
    await api.put('/admin/settings/bulk', { entries });
    void load();
  };
  return { settings, secretKeys, save, saveBulk, reload: load };
}

function Field({
  value, onSave, label, type = 'text', placeholder, autoComplete, name,
}: {
  value: unknown; onSave: (v: string) => void; label: string; type?: string; placeholder?: string;
  autoComplete?: string; name?: string;
}) {
  const saved = String(value ?? '');
  const [editing, setEditing] = useState(false);
  const [local, setLocal] = useState('');
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  // When a save finishes and fresh data flows down via props, drop back to
  // read-only so the user sees the canonical stored value.
  useEffect(() => {
    if (!editing) setLocal('');
  }, [saved, editing]);

  const ac = autoComplete ?? (type === 'password' ? 'new-password' : 'off');
  const fieldName = name ?? `pc-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${type}`;

  const startEdit = () => { setLocal(''); setEditing(true); setJustSaved(false); };
  const cancel = () => { setLocal(''); setEditing(false); };
  const commit = async () => {
    if (local === '') { cancel(); return; }
    setSaving(true);
    try {
      await onSave(local);
      setEditing(false);
      setLocal('');
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const rowStyle: CSSProperties = { display: 'flex', gap: '.5rem', alignItems: 'stretch' };
  const inputStyle: CSSProperties = { flex: 1 };
  const btnBase: CSSProperties = { width: 'auto', padding: '.5rem .9rem', whiteSpace: 'nowrap' };

  return (
    <div>
      <label>{label} {justSaved && <span style={{ color: 'var(--brand, #16a34a)', fontSize: '.8rem', marginLeft: '.4rem' }}>✓ saved</span>}</label>
      {editing ? (
        <div style={rowStyle}>
          <input
            style={inputStyle}
            type={type}
            value={local}
            name={fieldName}
            autoFocus
            autoComplete={ac}
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            placeholder={placeholder ?? 'Paste value'}
            onChange={(e) => setLocal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void commit(); }
              else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
            }}
          />
          <button type="button" className="btn" style={btnBase} onClick={commit} disabled={saving || local === ''}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="btn secondary" style={btnBase} onClick={cancel} disabled={saving}>
            Cancel
          </button>
        </div>
      ) : (
        <div style={rowStyle}>
          <input
            style={{ ...inputStyle, opacity: 0.75, cursor: 'default' }}
            type={type}
            value={saved}
            disabled
            name={fieldName}
            autoComplete={ac}
            data-lpignore="true"
            data-1p-ignore="true"
            data-form-type="other"
            tabIndex={-1}
          />
          <button type="button" className="btn secondary" style={btnBase} onClick={startEdit}>
            {saved ? 'Edit' : 'Set'}
          </button>
        </div>
      )}
    </div>
  );
}

/** The lines added under every reply sent from the inbox. */
function SignatureField({ value, onSave }: { value: unknown; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const current = typeof value === 'string' ? value : '';
  const shown = draft ?? current;
  return (
    <div style={{ marginTop: '.75rem' }}>
      <label htmlFor="email-signature">Signature on inbox replies</label>
      <textarea id="email-signature" rows={4} value={shown} onChange={(e) => setDraft(e.target.value)} placeholder={'Thanks,\nMike\nComic Bistro · (219) 238-6540'} />
      <div className="row" style={{ gap: '.5rem', marginTop: '.35rem' }}>
        {draft !== null && draft !== current && <button type="button" className="btn sm" onClick={() => { onSave(draft); setDraft(null); }}>Save signature</button>}
        <span className="muted" style={{ fontSize: '.8rem' }}>Added once under each reply and new email sent from Email → Inbox. Leave blank for none.</span>
      </div>
    </div>
  );
}

function Toggle({ value, onSave, label }: { value: unknown; onSave: (v: boolean) => void; label: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', margin: '.5rem 0' }}>
      <input
        type="checkbox"
        checked={Boolean(value)}
        onChange={(e) => onSave(e.target.checked)}
        style={{ width: 'auto' }}
      />
      {label}
    </label>
  );
}

function StoreSection() {
  const { settings, save } = useSettings();
  return (
    <div className="admin-card">
      <h3>Brand &amp; contact</h3>
      <p className="muted" style={{ fontSize: '.85rem', marginTop: '-.4rem' }}>The name on every email and page, where we are, and the address links and the contact form reach.</p>
      <Field label="Name" value={settings['store.name']} onSave={(v) => save('store.name', v)} placeholder="Comic Bistro" />
      <Field label="Public URL" value={settings['store.publicUrl']} onSave={(v) => save('store.publicUrl', v)} placeholder="https://comicbistro.com" />
      <Field label="Contact email (shown to publishers and shops)" value={settings['store.email']} onSave={(v) => save('store.email', v)} />
      <Field label="Contact form goes to" value={settings['contact.inboundEmail']} onSave={(v) => save('contact.inboundEmail', v)} placeholder="hello@comicbistro.com" />
      <Field label="Phone" value={settings['store.phone']} onSave={(v) => save('store.phone', v)} />
      <Field label="Address line 1" value={settings['store.addressLine1']} onSave={(v) => save('store.addressLine1', v)} />
      <Field label="Address line 2" value={settings['store.addressLine2']} onSave={(v) => save('store.addressLine2', v)} />
      <div className="grid-2">
        <Field label="City" value={settings['store.city']} onSave={(v) => save('store.city', v)} />
        <Field label="Region / State" value={settings['store.region']} onSave={(v) => save('store.region', v)} />
      </div>
      <div className="grid-2">
        <Field label="Postal code" value={settings['store.postalCode']} onSave={(v) => save('store.postalCode', v)} />
        <Field label="Country" value={settings['store.country']} onSave={(v) => save('store.country', v)} />
      </div>
      <Field label="Logo URL" value={settings['store.logoUrl']} onSave={(v) => save('store.logoUrl', v)} />
    </div>
  );
}

function PaymentsSection() {
  const { settings, save } = useSettings();
  const set = (key: string) => Boolean(String(settings[key] ?? '').trim());
  const webhookUrl = `${window.location.origin}/api/webhooks/divinity`;
  return (
    <>
      <div className="admin-card">
        <h3>Card payments (Divinity)</h3>
        <p className="muted">
          Shops pay their invoices in a white-label checkout embedded on the order page. The card form is
          served by Divinity inside a frame, so no card data and no processor script touches this site.
          Credentials are stored encrypted (AES-GCM).
        </p>
        {/* Decoy fields: some browsers ignore autoComplete="off" but will dump
            saved logins into the FIRST email/password fields they see in a form.
            Sacrificing two hidden inputs spares the real fields below. */}
        <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
          <input type="text" name="username" autoComplete="username" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
          <input type="password" name="password" autoComplete="current-password" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
          <Field label="Partner ID" value={settings['divinity.partnerId']} onSave={(v) => save('divinity.partnerId', v)} />
          <Field label="API key" value={settings['divinity.apiKey']} onSave={(v) => save('divinity.apiKey', v)} type="password" placeholder="paste to update (encrypted)" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 .75rem' }}>
            {set('divinity.apiKey') ? '✓ API key saved (encrypted). Card payments are on.' : 'Not saved yet. Until it is, the order page says online payment is unavailable.'}
          </p>
          <Field label="Webhook secret" value={settings['divinity.webhookSecret']} onSave={(v) => save('divinity.webhookSecret', v)} type="password" placeholder="paste to update (encrypted)" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 .75rem' }}>
            {set('divinity.webhookSecret') ? '✓ Webhook secret saved (encrypted).' : 'Not saved yet.'} Webhook URL to register with Divinity: <code>{webhookUrl}</code>
          </p>
          <Field label="API URL (optional)" value={settings['divinity.apiUrl']} onSave={(v) => save('divinity.apiUrl', v)} placeholder="https://divinitycoin.com/internal" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 0' }}>
            The checkout shows the store logo (Store → Logo URL) and takes its colors from this site.
            Divinity must allow this site’s address to embed the checkout.
          </p>
        </form>
      </div>
    </>
  );
}

function EmailSection() {
  const { settings, save } = useSettings();
  const origin = window.location.origin;
  return (
    <>
      <div className="admin-card">
        <h3>SendGrid</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginBottom: '1rem' }}>
          All site email (receipts, invoices, sign-in links, campaigns) is sent through SendGrid. Create an
          API key in SendGrid under <em>Settings → API Keys</em> with at least the <strong>Mail Send</strong>
          permission and paste the full key (it starts with <code>SG.</code> and is shown only once).
          The <strong>From email</strong> must be an address SendGrid lets you send from: authenticate
          your domain under <em>Settings → Sender Authentication</em>, or verify the single address there.
        </p>
        <div className="grid-2">
          <Field label="API key" type="password" placeholder="SG.… paste to update (encrypted)" value={settings['sendgrid.apiKey']} onSave={(v) => save('sendgrid.apiKey', v)} />
          <Field label="From email" value={settings['sendgrid.fromEmail']} onSave={(v) => save('sendgrid.fromEmail', v)} placeholder="support@comicbistro.com" />
        </div>
        <div className="grid-2">
          <Field label="From name" value={settings['sendgrid.fromName']} onSave={(v) => save('sendgrid.fromName', v)} />
          <Field label="Reply-to (optional)" value={settings['sendgrid.replyTo']} onSave={(v) => save('sendgrid.replyTo', v)} />
        </div>
        <Toggle label="Test mode (log only, don't actually send)" value={settings['sendgrid.testMode']} onSave={(v) => save('sendgrid.testMode', v)} />
        <SignatureField value={settings['sendgrid.signature']} onSave={(v) => save('sendgrid.signature', v)} />
      </div>

      <div className="admin-card">
        <h3>Delivery tracking</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginBottom: '1rem' }}>
          So the admin can show delivered, opened, clicked and bounced: in SendGrid under
          <em> Settings → Mail Settings → Event Webhook</em>, add this URL and select every event:
          <br />
          <code>{origin}/api/webhooks/sendgrid</code>
          <br /><br />
          Turn on <strong>Signature Verification</strong> there and paste the <strong>Verification Key</strong> it
          shows into the box below. Events without a valid signature are refused.
        </p>
        <Field label="Event Webhook verification key" placeholder="paste the key SendGrid shows" value={settings['sendgrid.webhookPublicKey']} onSave={(v) => save('sendgrid.webhookPublicKey', v)} />
      </div>

      <div className="admin-card">
        <h3>Incoming mail (the inbox)</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginBottom: '1rem' }}>
          To have replies land in the admin inbox: choose any long random text as the secret below, then in
          SendGrid under <em>Settings → Inbound Parse</em> add your receiving domain (its MX record must point
          to <code>mx.sendgrid.net</code>) with this destination URL, ending in your secret:
          <br />
          <code>{origin}/api/webhooks/sendgrid/inbound?key=YOUR-SECRET</code>
          <br /><br />
          SendGrid does not sign incoming mail, so the secret in the URL is what proves a message came from it.
        </p>
        <Field label="Inbound secret" type="password" placeholder="paste to update (encrypted)" value={settings['sendgrid.inboundSecret']} onSave={(v) => save('sendgrid.inboundSecret', v)} />
      </div>
    </>
  );
}



function StorageSection() {
  const { settings, save } = useSettings();
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [status, setStatus] = useState<{ enabled: boolean; local: number; remote: number } | null>(null);

  const loadStatus = () => {
    void api.get<{ enabled: boolean; local: number; remote: number }>('/admin/settings/r2/status')
      .then(setStatus)
      .catch(() => setStatus(null));
  };
  useEffect(loadStatus, []);

  async function testConnection() {
    setTesting(true); setTestMsg(null);
    try {
      const r = await api.post<{ ok: boolean; message: string }>('/admin/settings/r2/test', {});
      setTestMsg(r);
    } catch (e: any) {
      setTestMsg({ ok: false, message: e?.message ?? 'Test failed' });
    } finally { setTesting(false); loadStatus(); }
  }

  return (
    <>
      <div className="admin-card">
        <h3>Cloudflare R2 storage</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginBottom: '1rem' }}>
          Serves uploads (artwork, proofs, media) from Cloudflare's edge instead of this
          server's disk — much faster downloads for customers. Create a bucket plus an
          <em> R2 API token</em> in the Cloudflare dashboard. While this is off, or if R2
          ever errors, files keep saving locally exactly as before.
        </p>
        <Toggle label="Use R2 for new uploads" value={settings['r2.enabled']} onSave={(v) => { save('r2.enabled', v); setTimeout(loadStatus, 300); }} />
        <Field label="Account ID" value={settings['r2.accountId']} onSave={(v) => save('r2.accountId', v)} />
        <Field label="Access key ID" type="password" placeholder="paste to update" value={settings['r2.accessKeyId']} onSave={(v) => save('r2.accessKeyId', v)} />
        <Field label="Secret access key" type="password" placeholder="paste to update" value={settings['r2.secretAccessKey']} onSave={(v) => save('r2.secretAccessKey', v)} />
        <Field label="Bucket name" value={settings['r2.bucket']} onSave={(v) => save('r2.bucket', v)} />
        <Field
          label="Public URL (bucket public domain or custom domain)"
          placeholder="https://files.comicbistro.com"
          value={settings['r2.publicBaseUrl']}
          onSave={(v) => save('r2.publicBaseUrl', v)}
        />
        <p className="muted" style={{ fontSize: '.8rem' }}>
          Leave the public URL blank for a private bucket — links become time-limited
          signed URLs instead. A public custom domain is faster and cacheable.
        </p>
        <Field label="S3 endpoint override (optional)" placeholder="https://<account>.r2.cloudflarestorage.com" value={settings['r2.endpoint']} onSave={(v) => save('r2.endpoint', v)} />

        <div style={{ display: 'flex', gap: '.6rem', alignItems: 'center', marginTop: '1rem', flexWrap: 'wrap' }}>
          <button className="btn secondary" onClick={testConnection} disabled={testing}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          {status && (
            <span className="muted" style={{ fontSize: '.85rem' }}>
              {status.remote} file(s) on R2 · {status.local} still local
            </span>
          )}
        </div>
        {testMsg && (
          <div className={testMsg.ok ? 'success' : 'error'} style={{ marginTop: '.6rem', fontSize: '.85rem' }}>
            {testMsg.message}
          </div>
        )}
      </div>
    </>
  );
}


/**
 * What the customer pays for shipping, in one place: the label price EasyPost
 * bills us (never the carrier's retail price), summed over the boxes, plus the
 * boxes themselves — adjustable up or down by a percentage.
 */





function BackupSection() {
  const [stats, setStats] = useState<any | null>(null);
  useEffect(() => { void api.get('/admin/backup/stats').then(setStats); }, []);
  return (
    <div className="admin-card">
      <h3>Site backup</h3>
      <p className="muted">
        Exports a JSON snapshot of all application data (publishers, shops, listings, catalogs, orders, email, settings).
        Secrets are not included. For a full database-level backup, run <code>pg_dump</code> against your Postgres instance on a schedule.
      </p>
      {stats && (
        <ul>
          <li>Listings: {stats.listings}</li>
          <li>Orders: {stats.orders}</li>
          <li>Users: {stats.users}</li>
          <li>Subscribers: {stats.subscribers}</li>
          <li>Templates: {stats.templates}</li>
          <li>Campaigns: {stats.campaigns}</li>
          <li>Sends: {stats.sends}</li>
        </ul>
      )}
      <a className="btn" href="/api/admin/backup/export">Download backup</a>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Print costs — what an order costs US in paper, clicks, metal and add-ons.
// Owner-only; the resulting estimate shows on every order page. Mirrors
// server/src/lib/print-costs.ts, which owns the arithmetic.
// ---------------------------------------------------------------------------

type SheetSize = '11x17' | '12x18';
const SHEET_SIZES: SheetSize[] = ['11x17', '12x18'];
const SHEET_LABEL: Record<SheetSize, string> = { '11x17': '11 × 17', '12x18': '12 × 18' };

interface PaperStock { code: string; name: string; sheet: SheetSize; costPerSheetCents: number | null; cartonCents: number | null; sheetsPerCarton: number | null }
type StockMap = Record<string, Partial<Record<SheetSize, string>>>;
interface PrintCostConfig {
  version: 1;
  clicks: { colorCents: number; grayscaleCents: number; perSide: Record<SheetSize, number> };
  coverSidesPrinted: 1 | 2;
  spoilagePct: number;
  pagesPerSheet: number;
  sheetSizeByTrim: Record<string, SheetSize>;
  stocks: PaperStock[];
  interiorStock: StockMap;
  coverStock: StockMap;
  metal: {
    sheetCostCents: number; coverTypes: string[]; paperCoverType: string;
    yields: { comicCover: number; tradingCard: number; print11x17: number; printComic: number };
    extraPerPieceCents: number;
    adhesive: { rollCents: number; rollFeet: number; inchesPerPiece: number };
  };
  paperPrints: { stock: string; perSheet: { full: number; comic: number } };
  addOnCents: Record<string, number>;
  productUnitCents: Record<string, number>;
}
interface PrintCostRefs {
  trims: { key: string; name: string }[];
  interiorPapers: string[];
  coverTypes: string[];
  addOnKeys: string[];
  products: { slug: string; name: string; kind: 'unit' | 'extra' }[];
}

const perSheetOf = (s: PaperStock): number | null =>
  s.costPerSheetCents !== null && s.costPerSheetCents > 0 ? s.costPerSheetCents
  : s.cartonCents && s.sheetsPerCarton ? s.cartonCents / s.sheetsPerCarton : null;


/** Dollars in the box, cents in the config. */


