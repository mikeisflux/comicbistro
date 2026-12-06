import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { captchaToken, resetCaptcha } from '../../lib/captcha';
import { Help } from '../../components/Tips';
import { errorMessage, useConfirm, usePrompt, useToast } from '../../components/admin/ui';

type Section = 'store' | 'payments' | 'shipping' | 'email' | 'captcha' | 'storage' | 'backup';
const SECTIONS: Section[] = ['store', 'payments', 'shipping', 'email', 'captcha', 'storage', 'backup'];
const SECTION_LABEL: Partial<Record<Section, string>> = { store: 'Brand & contact', captcha: 'Spam protection' };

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
              data-tip={s === 'store' ? 'The site name, public address and contact details used on pages and emails.' : s === 'payments' ? 'Card processor keys for taking card payments on the order page.' : s === 'shipping' ? 'The label service key, the ship-from address and your box sizes.' : s === 'email' ? 'The email service key, sender address, delivery tracking and the inbox.' : s === 'captcha' ? 'Invisible robot check on the public forms.' : s === 'storage' ? 'Where uploaded files are kept: this server or cloud storage.' : 'Download a snapshot of the site data.'}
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
      {section === 'shipping' && <ShippingSection />}
      {section === 'email' && <EmailSection />}
      {section === 'captcha' && <CaptchaSection />}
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
  value, onSave, label, type = 'text', placeholder, autoComplete, name, help,
}: {
  value: unknown; onSave: (v: string) => void; label: string; type?: string; placeholder?: string;
  autoComplete?: string; name?: string; help?: string;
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
      <label>{label} {help && <Help tip={help} />} {justSaved && <span style={{ color: 'var(--brand, #16a34a)', fontSize: '.8rem', marginLeft: '.4rem' }}>✓ saved</span>}</label>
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
          <button type="button" className="btn secondary" style={btnBase} onClick={startEdit} data-tip={type === 'password' ? 'Paste a new value to replace the saved one. The saved value is never shown in full.' : 'Type a new value, then Save. Each field saves on its own.'}>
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
      <label htmlFor="email-signature">Signature on inbox replies <Help tip="Added once under each reply and new email sent from the inbox." /></label>
      <textarea id="email-signature" rows={4} value={shown} onChange={(e) => setDraft(e.target.value)} placeholder={'Thanks,\nMike\nComic Bistro · (219) 238-6540'} />
      <div className="row" style={{ gap: '.5rem', marginTop: '.35rem' }}>
        {draft !== null && draft !== current && <button type="button" className="btn sm" onClick={() => { onSave(draft); setDraft(null); }}>Save signature</button>}
        <span className="muted" style={{ fontSize: '.8rem' }}>Added once under each reply and new email sent from Email → Inbox. Leave blank for none.</span>
      </div>
    </div>
  );
}

function Toggle({ value, onSave, label, help }: { value: unknown; onSave: (v: boolean) => void; label: string; help?: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: '.5rem', margin: '.5rem 0' }}>
      <input
        type="checkbox"
        checked={Boolean(value)}
        onChange={(e) => onSave(e.target.checked)}
        style={{ width: 'auto' }}
      />
      {label}
      {help && <Help tip={help} />}
    </label>
  );
}

interface TestCheck { label: string; status: 'ok' | 'warn' | 'fail'; detail: string }
interface TestOutcome { ok: boolean; summary: string; checks: TestCheck[] }

/**
 * "Test connection" for a saved key: runs the server-side check and lists
 * what worked and what to fix. `emailTo` adds a field and a second button
 * that also sends one real test email.
 */
function ConnectionTest({ service, label, emailTo, extra }: { service: 'email' | 'payments' | 'shipping' | 'captcha'; label: string; emailTo?: boolean; extra?: () => Promise<Record<string, unknown>> }) {
  const [busy, setBusy] = useState<'check' | 'send' | null>(null);
  const [result, setResult] = useState<TestOutcome | null>(null);
  const [to, setTo] = useState('');
  const run = async (send: boolean) => {
    setBusy(send ? 'send' : 'check'); setResult(null);
    try { setResult(await api.post<TestOutcome>(`/admin/settings/test/${service}`, send ? { sendTo: to.trim() } : extra ? await extra() : {})); }
    catch (e) { setResult({ ok: false, summary: errorMessage(e), checks: [] }); }
    finally { setBusy(null); }
  };
  const icon = { ok: '✓', warn: '!', fail: '✕' } as const;
  const color = { ok: '#15803d', warn: '#b45309', fail: '#b91c1c' } as const;
  return (
    <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }} data-testid={`test-${service}`}>
      <div className="row" style={{ gap: '.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void run(false)} data-tip="Makes a harmless real call with the saved key and lists what worked and what to fix. Nothing is charged or sent.">{busy === 'check' ? 'Testing…' : label}</button>
        {emailTo && <>
          <input className="inp" type="email" style={{ maxWidth: 260 }} placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Send a test email to" />
          <button type="button" className="btn secondary" disabled={busy !== null || !/.+@.+\..+/.test(to.trim())} onClick={() => void run(true)} data-tip={/.+@.+\..+/.test(to.trim()) ? 'Runs the same checks, then sends one real test message to this address.' : 'Disabled: enter the address to send the test to.'}>{busy === 'send' ? 'Sending…' : 'Test and send me an email'}</button>
        </>}
        <span className="muted" style={{ fontSize: '.8rem' }}>Uses the saved values. Save a field first, then test.</span>
      </div>
      {result && (
        <div style={{ marginTop: '.75rem', border: `1px solid ${result.ok ? '#bbf7d0' : '#fecaca'}`, background: result.ok ? '#f0fdf4' : '#fef2f2', borderRadius: 8, padding: '.75rem 1rem' }} role="status" data-testid="test-result">
          <strong style={{ color: result.ok ? color.ok : color.fail }}>{result.ok ? '✓ ' : '✕ '}{result.summary}</strong>
          {result.checks.length > 0 && (
            <ul style={{ listStyle: 'none', margin: '.5rem 0 0', padding: 0, display: 'grid', gap: '.35rem', fontSize: '.9rem' }}>
              {result.checks.map((c, i) => <li key={i} style={{ display: 'flex', gap: '.5rem' }}><span style={{ color: color[c.status], fontWeight: 700, minWidth: '1rem' }}>{icon[c.status]}</span><span><strong>{c.label}:</strong> {c.detail}</span></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StoreSection() {
  const { settings, save } = useSettings();
  return (
    <div className="admin-card">
      <h3>Brand &amp; contact</h3>
      <p className="muted" style={{ fontSize: '.85rem', marginTop: '-.4rem' }}>The name on every email and page, where we are, and the address links and the contact form reach.</p>
      <Field help="The site name shown on pages and in every email." label="Name" value={settings['store.name']} onSave={(v) => save('store.name', v)} placeholder="Comic Bistro" />
      <Field help="The address of the live site. Links in emails are built from it." label="Public URL" value={settings['store.publicUrl']} onSave={(v) => save('store.publicUrl', v)} placeholder="https://comicbistro.com" />
      <Field label="Contact email (shown to publishers and shops)" value={settings['store.email']} onSave={(v) => save('store.email', v)} />
      <Field help="Messages sent through the public contact form are emailed to this address." label="Contact form goes to" value={settings['contact.inboundEmail']} onSave={(v) => save('contact.inboundEmail', v)} placeholder="hello@comicbistro.com" />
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
      <Field help="A full web address of the logo image. The card checkout also shows it." label="Logo URL" value={settings['store.logoUrl']} onSave={(v) => save('store.logoUrl', v)} />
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
          <Field help="The account ID the card processor issued for this site." label="Partner ID" value={settings['divinity.partnerId']} onSave={(v) => save('divinity.partnerId', v)} />
          <Field help="The secret key from the card processor. Until it is saved, the order page says online payment is unavailable." label="API key" value={settings['divinity.apiKey']} onSave={(v) => save('divinity.apiKey', v)} type="password" placeholder="paste to update (encrypted)" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 .75rem' }}>
            {set('divinity.apiKey') ? '✓ API key saved (encrypted). Card payments are on.' : 'Not saved yet. Until it is, the order page says online payment is unavailable.'}
          </p>
          <Field help="Proves payment notices really come from the card processor. Must match the secret set on their side." label="Webhook secret" value={settings['divinity.webhookSecret']} onSave={(v) => save('divinity.webhookSecret', v)} type="password" placeholder="paste to update (encrypted)" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 .75rem' }}>
            {set('divinity.webhookSecret') ? '✓ Webhook secret saved (encrypted).' : 'Not saved yet.'} Webhook URL to register with Divinity: <code>{webhookUrl}</code>
          </p>
          <Field help="Leave blank unless the card processor gave you a different address to call." label="API URL (optional)" value={settings['divinity.apiUrl']} onSave={(v) => save('divinity.apiUrl', v)} placeholder="https://divinitycoin.com/internal" />
          <p className="muted" style={{ fontSize: '.8rem', margin: '-.25rem 0 0' }}>
            The checkout shows the store logo (Store → Logo URL) and takes its colors from this site.
            Divinity must allow this site’s address to embed the checkout.
          </p>
        </form>
        <ConnectionTest service="payments" label="Test payment keys" />
      </div>
    </>
  );
}

interface ShipFrom { name: string; company: string; street1: string; street2: string; city: string; state: string; zip: string; country: string; phone: string; email: string }
interface ShipBox { id: string; name: string; lengthIn: number | string; widthIn: number | string; heightIn: number | string; weightOz: number | string; maxWeightOz: number | string }

/** EasyPost: the API key, where packages ship from, and the boxes we pack. Labels are bought on the orders themselves. */
function ShippingSection() {
  const { settings, save } = useSettings();
  const toast = useToast();
  const [mode, setMode] = useState<'off' | 'test' | 'live'>('off');
  const [from, setFrom] = useState<ShipFrom | null>(null);
  const [boxes, setBoxes] = useState<ShipBox[]>([]);
  const [saving, setSaving] = useState(false);
  const load = () => api.get<{ mode: 'off' | 'test' | 'live'; from: ShipFrom; boxes: ShipBox[] }>('/admin/shipping/config').then((r) => { setMode(r.mode); setFrom(r.from); setBoxes(r.boxes); });
  useEffect(() => { void load(); }, []);
  const saveSetup = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ from: ShipFrom; boxes: ShipBox[] }>('/admin/shipping/config', { from, boxes: boxes.map((b) => ({ ...b, lengthIn: Number(b.lengthIn), widthIn: Number(b.widthIn), heightIn: Number(b.heightIn), weightOz: Number(b.weightOz) || 0, maxWeightOz: Number(b.maxWeightOz) || 0 })) });
      setFrom(r.from); setBoxes(r.boxes); toast.success('Shipping setup saved');
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  const setF = (k: keyof ShipFrom) => (e: { target: { value: string } }) => setFrom((f) => (f ? { ...f, [k]: e.target.value } : f));
  const setBox = (i: number, patch: Partial<ShipBox>) => setBoxes((bs) => bs.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const origin = window.location.origin;
  return (
    <>
      <div className="admin-card" data-testid="shipping-settings">
        <h3>EasyPost</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginTop: '-.4rem' }}>
          Live carrier rates at shop checkout, and label buying on shop orders and wholesale shipments. Paste the API key from
          EasyPost under <em>Account → API Keys</em>. A <strong>test key</strong> (starts with <code>EZTK</code>) makes free practice labels
          that cannot be mailed; the <strong>production key</strong> (<code>EZAK</code>) buys real postage from your EasyPost balance.
        </p>
        <p style={{ margin: '.25rem 0 .75rem' }}>
          Status: <span className={`badge ${mode === 'live' ? 'paid' : mode === 'test' ? 'pending' : 'cancelled'}`} data-tip={mode === 'live' ? 'A production key is saved: labels cost real money.' : mode === 'test' ? 'A test key is saved: labels are free practice labels and cannot be mailed.' : 'No key saved: checkout uses the flat shipping rate and labels cannot be bought.'}>{mode === 'live' ? 'live: buying real postage' : mode === 'test' ? 'test mode' : 'not set up'}</span>
        </p>
        <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
          <input type="text" name="username" autoComplete="username" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
          <input type="password" name="password" autoComplete="current-password" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
          <Field help="A test key makes free practice labels. A production key buys real postage." label="API key" type="password" placeholder="EZTK… or EZAK… paste to update (encrypted)" value={settings['easypost.apiKey']} onSave={async (v) => { await save('easypost.apiKey', v); setTimeout(() => void load(), 400); }} />
          <Field help="Lets the label service tell the site when a package is delivered, so orders mark themselves delivered." label="Webhook secret (for delivery updates)" type="password" placeholder="paste to update (encrypted)" value={settings['easypost.webhookSecret']} onSave={(v) => save('easypost.webhookSecret', v)} />
        </form>
        <ConnectionTest service="shipping" label="Test shipping key" />
        <p className="muted" style={{ fontSize: '.8rem' }}>
          Delivery updates: in EasyPost under <em>Account → Webhooks</em>, add <code>{origin}/api/webhooks/easypost</code> with a secret of your
          choosing, and paste the same secret above. Orders then mark themselves delivered.
        </p>
      </div>

      <div className="admin-card">
        <h3>Ship from <Help tip="The return address on every label, and the starting point for rate quotes. Saved with the button under the boxes." /></h3>
        {!from ? <p className="muted">Loading…</p> : (
          <>
            <div className="grid-2">
              <div className="field"><label>Name</label><input value={from.name} onChange={setF('name')} /></div>
              <div className="field"><label>Company</label><input value={from.company} onChange={setF('company')} /></div>
              <div className="field"><label>Street</label><input value={from.street1} onChange={setF('street1')} /></div>
              <div className="field"><label>Suite, unit <span className="muted">optional</span></label><input value={from.street2} onChange={setF('street2')} /></div>
              <div className="field"><label>City</label><input value={from.city} onChange={setF('city')} /></div>
              <div className="field"><label>State and ZIP</label><div className="row" style={{ gap: '.5rem' }}><input value={from.state} maxLength={2} onChange={setF('state')} style={{ width: 80 }} aria-label="State" /><input value={from.zip} onChange={setF('zip')} aria-label="ZIP" /></div></div>
              <div className="field"><label>Phone <Help tip="Printed on labels. Some carriers will not quote a rate without it." /></label><input value={from.phone} onChange={setF('phone')} placeholder="needed by UPS and FedEx" /></div>
              <div className="field"><label>Email <span className="muted">optional</span></label><input value={from.email} onChange={setF('email')} /></div>
            </div>
          </>
        )}
      </div>

      <div className="admin-card">
        <h3>Boxes and mailers</h3>
        <p className="muted" style={{ fontSize: '.85rem', marginTop: '-.4rem' }}>
          The packaging you actually use. Checkout quotes the smallest box that can carry the order's weight; when you buy a label you can
          pick any of them or type a custom size. Until you add some, a 12×9×2 in mailer is assumed.
        </p>
        {boxes.length > 0 && (
          <table className="admin-table">
            <thead><tr><th>Name</th><th>Length (in)</th><th>Width (in)</th><th>Height (in)</th><th data-tip="The weight of the box itself. It is added to the contents when estimating the package weight.">Empty weight (oz)</th><th data-tip="The heaviest contents this box should carry. Leave blank for no limit.">Holds up to (oz)</th><th /></tr></thead>
            <tbody>
              {boxes.map((b, i) => (
                <tr key={b.id || i}>
                  <td><input value={b.name} onChange={(e) => setBox(i, { name: e.target.value })} aria-label="Box name" /></td>
                  {(['lengthIn', 'widthIn', 'heightIn', 'weightOz', 'maxWeightOz'] as const).map((k) => (
                    <td key={k}><input type="number" min="0" step="0.1" value={b[k]} placeholder={k === 'maxWeightOz' ? 'no limit' : ''} onChange={(e) => setBox(i, { [k]: e.target.value })} aria-label={k} style={{ width: 100 }} /></td>
                  ))}
                  <td><button type="button" className="btn secondary sm" onClick={() => setBoxes(boxes.filter((_, k) => k !== i))} data-tip="Takes this box off the list. Nothing changes until you save.">Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="row" style={{ gap: '.5rem', marginTop: '.75rem' }}>
          <button type="button" className="btn secondary sm" onClick={() => setBoxes([...boxes, { id: '', name: '', lengthIn: '', widthIn: '', heightIn: '', weightOz: '', maxWeightOz: '' }])} data-testid="add-box" data-tip="Adds an empty row. Fill it in, then save.">Add a box</button>
          <button type="button" className="btn sm" disabled={saving || !from} onClick={() => void saveSetup()} data-testid="save-shipping" data-tip="Saves the ship-from address and the whole box list together.">{saving ? 'Saving…' : 'Save address and boxes'}</button>
        </div>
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
          <Field help="The secret key from the email service. It is stored encrypted." label="API key" type="password" placeholder="SG.… paste to update (encrypted)" value={settings['sendgrid.apiKey']} onSave={(v) => save('sendgrid.apiKey', v)} />
          <Field help="The address every site email is sent from. The email service must have verified it." label="From email" value={settings['sendgrid.fromEmail']} onSave={(v) => save('sendgrid.fromEmail', v)} placeholder="support@comicbistro.com" />
        </div>
        <div className="grid-2">
          <Field help="The sender name people see in their inbox." label="From name" value={settings['sendgrid.fromName']} onSave={(v) => save('sendgrid.fromName', v)} />
          <Field help="Where replies go if it should differ from the From email." label="Reply-to (optional)" value={settings['sendgrid.replyTo']} onSave={(v) => save('sendgrid.replyTo', v)} />
        </div>
        <Toggle help="While on, emails are logged but not delivered to anyone. Turn off for real sending." label="Test mode (log only, don't actually send)" value={settings['sendgrid.testMode']} onSave={(v) => save('sendgrid.testMode', v)} />
        <SignatureField value={settings['sendgrid.signature']} onSave={(v) => save('sendgrid.signature', v)} />
        <ConnectionTest service="email" label="Test email key" emailTo />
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
        <Field help="Lets the site trust delivery reports, so sends can show delivered, opened, clicked and bounced." label="Event Webhook verification key" placeholder="paste the key SendGrid shows" value={settings['sendgrid.webhookPublicKey']} onSave={(v) => save('sendgrid.webhookPublicKey', v)} />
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
        <Field help="Any long random text. It goes at the end of the inbound address and proves incoming mail is genuine." label="Inbound secret" type="password" placeholder="paste to update (encrypted)" value={settings['sendgrid.inboundSecret']} onSave={(v) => save('sendgrid.inboundSecret', v)} />
      </div>
    </>
  );
}



function CaptchaSection() {
  const { settings, save } = useSettings();
  const has = (k: string) => Boolean(String(settings[k] ?? '').trim());
  const keys = has('recaptcha.siteKey') && has('recaptcha.secretKey');
  const on = keys && (settings['recaptcha.enabled'] === true || settings['recaptcha.enabled'] === 'true');
  const [switching, setSwitching] = useState(false);
  const [switchMsg, setSwitchMsg] = useState<string | null>(null);
  // Turning it on runs the live test first: a wrong key would lock everyone out of the sign-in form.
  const turnOn = async () => {
    setSwitching(true); setSwitchMsg(null);
    try {
      const token = await captchaToken('settings_test', String(settings['recaptcha.siteKey'] ?? '').trim() || undefined);
      const r = await api.post<TestOutcome>('/admin/settings/test/captcha', { token });
      const siteKeyProven = r.checks.some((c) => c.label === 'Site key' && c.status === 'ok');
      if (!r.ok || !siteKeyProven) { setSwitchMsg(`Not turned on: ${r.checks.find((c) => c.status !== 'ok')?.detail ?? r.summary}`); return; }
      await save('recaptcha.enabled', true); resetCaptcha(); setSwitchMsg('reCAPTCHA is on. The keys passed a live test first.');
    } catch (e) { setSwitchMsg(errorMessage(e)); } finally { setSwitching(false); }
  };
  const turnOff = async () => { await save('recaptcha.enabled', false); resetCaptcha(); setSwitchMsg('reCAPTCHA is off.'); };
  return (
    <div className="admin-card">
      <h3>Spam protection (Google reCAPTCHA)</h3>
      <p className="muted">
        Invisible reCAPTCHA v3 on the public forms: sign in, create account, forgot password, the publisher and comic shop
        applications, and the contact form. Visitors never see a puzzle; Google scores each submission from 0.0 (bot) to 1.0
        (person) and the site turns away low scores. {on ? <strong style={{ color: '#15803d' }}>It is on.</strong> : <strong>It is off.</strong>}
      </p>
      <ol className="muted" style={{ fontSize: '.88rem', paddingLeft: '1.1rem' }}>
        <li>Open <a href="https://www.google.com/recaptcha/admin/create" target="_blank" rel="noreferrer noopener">google.com/recaptcha/admin/create</a>.</li>
        <li>Choose <strong>Score based (v3)</strong> and add the domain <code>{window.location.hostname}</code>.</li>
        <li>Copy the <strong>site key</strong> and the <strong>secret key</strong> into the fields below and save each one.</li>
      </ol>
      <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
        <input type="text" name="username" autoComplete="username" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
        <input type="password" name="password" autoComplete="current-password" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
        <div className="grid-2">
          <Field help="The public key. It is loaded in visitors' browsers." label="Site key" value={settings['recaptcha.siteKey']} onSave={async (v) => { await save('recaptcha.siteKey', v); resetCaptcha(); }} placeholder="6L…" />
          <Field help="The private key the server uses to check each score. Stored encrypted." label="Secret key" type="password" placeholder="paste to update (encrypted)" value={settings['recaptcha.secretKey']} onSave={(v) => save('recaptcha.secretKey', v)} />
          <Field help="Submissions scoring below this are refused. Higher is stricter; 0.5 is the usual starting point." label="Minimum score (0.1 to 1.0)" value={settings['recaptcha.minScore']} onSave={(v) => save('recaptcha.minScore', Number(v) || 0.5)} placeholder="0.5" />
        </div>
      </form>
      <p className="muted" style={{ fontSize: '.8rem' }}>
        0.5 is Google's suggested minimum. Raise it if spam gets through; lower it if real people report being turned away.
        Refused submissions count as strikes in the bot blocker (Security).
      </p>
      <div className="row" style={{ gap: '.6rem', alignItems: 'center', flexWrap: 'wrap', margin: '.75rem 0' }}>
        {on
          ? <button type="button" className="btn secondary" onClick={() => void turnOff()} data-testid="captcha-off" data-tip="Stops the robot check on the public forms right away. The keys stay saved.">Turn reCAPTCHA off</button>
          : <button type="button" className="btn" disabled={!keys || switching} onClick={() => void turnOn()} data-testid="captcha-on" data-tip={!keys ? 'Disabled: save the site key and the secret key first.' : 'Runs a live test of the keys from this browser, and turns on only if it passes.'}>{switching ? 'Checking the keys…' : 'Turn reCAPTCHA on'}</button>}
        {!keys && <span className="muted" style={{ fontSize: '.85rem' }}>Save both keys first.</span>}
        {switchMsg && <span style={{ fontSize: '.88rem' }} role="status">{switchMsg}</span>}
      </div>
      <p className="muted" style={{ fontSize: '.8rem' }}>It only turns on after the keys pass a live test from this browser, so a mistyped key cannot lock you out of signing in. If you are ever locked out anyway, add <code>RECAPTCHA_DISABLED=1</code> to the server's <code>.env</code> and restart.</p>
      <ConnectionTest service="captcha" label="Test reCAPTCHA keys" extra={async () => ({ token: await captchaToken('settings_test', String(settings['recaptcha.siteKey'] ?? '').trim() || undefined) })} />
    </div>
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
        <Toggle help="On: new uploads go to cloud storage. Off, or if cloud storage errors, files save on this server." label="Use R2 for new uploads" value={settings['r2.enabled']} onSave={(v) => { save('r2.enabled', v); setTimeout(loadStatus, 300); }} />
        <Field label="Account ID" value={settings['r2.accountId']} onSave={(v) => save('r2.accountId', v)} />
        <Field label="Access key ID" type="password" placeholder="paste to update" value={settings['r2.accessKeyId']} onSave={(v) => save('r2.accessKeyId', v)} />
        <Field label="Secret access key" type="password" placeholder="paste to update" value={settings['r2.secretAccessKey']} onSave={(v) => save('r2.secretAccessKey', v)} />
        <Field help="The storage bucket new uploads are written to." label="Bucket name" value={settings['r2.bucket']} onSave={(v) => save('r2.bucket', v)} />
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
        <Field help="Leave blank unless your storage account needs a non-standard address." label="S3 endpoint override (optional)" placeholder="https://<account>.r2.cloudflarestorage.com" value={settings['r2.endpoint']} onSave={(v) => save('r2.endpoint', v)} />

        <div style={{ display: 'flex', gap: '.6rem', alignItems: 'center', marginTop: '1rem', flexWrap: 'wrap' }}>
          <button className="btn secondary" onClick={testConnection} disabled={testing} data-tip="Tries the saved storage keys and bucket and reports whether they work.">
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          {status && (
            <span className="muted" style={{ fontSize: '.85rem' }} data-tip="How many uploaded files are in cloud storage and how many are still on this server.">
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
      <a className="btn" href="/api/admin/backup/export" data-tip="Downloads one JSON file of the site data. Saved keys and passwords are left out.">Download backup</a>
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


