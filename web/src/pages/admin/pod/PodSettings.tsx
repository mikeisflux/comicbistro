/**
 * /admin/pod/settings — the program's rules: tiers, commissions, retailer
 * shipping and minimum, page-count rules, the words on the public page.
 */
import { useEffect, useState } from 'react';
import { Plus, Trash2, Save } from 'lucide-react';
import { api } from '../../../api/client';
import { money } from '../../../lib/pod';
import { TierLadder, errText, useFlash, useLoad } from '../../../components/pod/ui';
import { Help } from '../../../components/Tips';

interface Settings {
  enabled: boolean; programName: string; intro: string; tiers: { name: string; minCents: number; discountBps: number }[]; commissionBps: number; commissionBpsPrintedByUs: number; commissionBpsPartnerShips: number; commissionBpsConsignment: number; returnAllowanceByTier: number[]; publishersSelfAssignBarcodes: boolean; retailerMinOrderCents: number;
  retailerShipping: { mode: 'billed_later' | 'flat'; flatCents: number }; retailerTerms: string; publisherTerms: string; notifyEmail: string; listingFeeCents: number; minMsrpCents: number; pageCountStep: number; minPageCount: number; maxPageCount: number;
}

export function PodSettings() {
  const { data, reload } = useLoad<{ settings: Settings }>('/admin/pod/settings');
  const { show, node } = useFlash();
  const [s, setS] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!s) return <p className="dim">Loading…</p>;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });
  const tier = (i: number, patch: Partial<Settings['tiers'][number]>) => set('tiers', s.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const save = async () => { setBusy(true); try { await api.put('/admin/pod/settings', { settings: s }); show('Settings saved'); await reload(); } catch (e) { show(errText(e), true); } finally { setBusy(false); } };
  const dollars = (c: number) => (c / 100).toFixed(2);
  return (
    <>
      {node}
      <div className="toolbar"><div><h2 className="display-md" style={{ margin: 0 }}>Program settings</h2><div className="dim" style={{ fontSize: '.88rem' }}>Tiers and commissions apply to new orders and new FOC locks; nothing already locked changes.</div></div><button data-tip="Saves everything on this page except the POS connect apps, which have their own Save button." className="pbtn primary" disabled={busy} onClick={() => void save()}><Save size={16} /> {busy ? 'Saving…' : 'Save settings'}</button></div>
      <div className="split">
        <div className="stack">
          <div className="panel">
            <div className="panel-head"><h3>Retailer tiers</h3><button data-tip="Adds a tier above the highest one. Edit its name, threshold and discount, then save." className="pbtn soft xs" onClick={() => set('tiers', [...s.tiers, { name: `Tier ${s.tiers.length + 1}`, minCents: (s.tiers[s.tiers.length - 1]?.minCents ?? 0) + 15000, discountBps: Math.min(9000, (s.tiers[s.tiers.length - 1]?.discountBps ?? 4000) + 500) }])}><Plus size={12} /> Add tier</button></div>
            <p className="dim" style={{ fontSize: '.86rem', marginTop: 0 }}>The tier is picked by the order's total at cover price. Every line gets the same discount off cover.</p>
            <table className="ptable"><thead><tr><th data-tip="What shops see the tier called.">Name</th><th data-tip="An order reaches this tier when its total at cover price is at least this many dollars.">From (order at cover, $)</th><th data-tip="Percent off cover price on every line of an order at this tier.">Discount %</th><th></th></tr></thead><tbody>
              {s.tiers.map((t, i) => <tr key={i}><td><input className="inp" value={t.name} onChange={(e) => tier(i, { name: e.target.value })} /></td><td><input className="inp mono" type="number" step="1" min={0} value={dollars(t.minCents)} onChange={(e) => tier(i, { minCents: Math.round(Number(e.target.value) * 100) })} /></td><td><input className="inp mono" type="number" step="0.5" min={0} max={99} value={t.discountBps / 100} onChange={(e) => tier(i, { discountBps: Math.round(Number(e.target.value) * 100) })} /></td><td><button className="pbtn ghost xs" disabled={s.tiers.length <= 1} data-tip={s.tiers.length <= 1 ? 'At least one tier is needed.' : 'Remove this tier. Takes effect when you save.'} onClick={() => set('tiers', s.tiers.filter((_, j) => j !== i))}><Trash2 size={12} /></button></td></tr>)}
            </tbody></table>
            <div style={{ marginTop: '1rem' }}><TierLadder tiers={[...s.tiers].sort((a, b) => a.minCents - b.minCents)} /></div>
          </div>
          <div className="grid cols-2">
            <div className="panel"><h3>Commission</h3><p className="dim" style={{ fontSize: '.84rem', marginTop: 0 }}>Our share of what shops pay at wholesale. A publisher can be given its own rate (Payouts → Set commission).</p>
              <div className="field"><label>Commission on wholesale <Help tip="Percent of the wholesale total kept on each sale. Example: at 15, a $6.00 wholesale copy leaves the publisher $5.10 before printing." /></label><div className="row"><input className="inp mono" type="number" step="0.5" min={0} max={99} style={{ width: 100 }} value={s.commissionBps / 100} onChange={(e) => set('commissionBps', Math.round(Number(e.target.value) * 100))} aria-label="Commission percent" /><span>%</span></div><span className="hint">One rate on what shops pay, whether we print or the publisher ships. Printing is charged separately, per copy, and does not change it.</span></div>
            </div>
            <div className="panel"><h3>Returns &amp; barcodes</h3>
              
              <label data-tip="On: a publisher can put a free barcode on its own listing from the portal. Off: only staff assign them." className="switch" style={{ marginTop: '.9rem' }}><input type="checkbox" checked={s.publishersSelfAssignBarcodes} onChange={(e) => set('publishersSelfAssignBarcodes', e.target.checked)} /> Publishers may take a barcode from the shared pool themselves</label></div>
            <div className="panel"><h3>Retailer orders</h3>
              <div className="field"><label>Minimum order (at cover, $; 0 = none) <Help tip="A shop order must total at least this much at cover price before it can be placed." /></label><input className="inp mono" type="number" step="1" min={0} value={dollars(s.retailerMinOrderCents)} onChange={(e) => set('retailerMinOrderCents', Math.round(Number(e.target.value) * 100))} /></div>
              <div className="field" style={{ marginTop: '.75rem' }}><label>Shipping <Help tip="How shipping is charged on new shop orders." /></label><div className="seg"><button data-tip="Orders are placed with no shipping. The real cost is added to the invoice when the box ships." className={s.retailerShipping.mode === 'billed_later' ? 'on' : ''} onClick={() => set('retailerShipping', { ...s.retailerShipping, mode: 'billed_later' })}>Billed at cost when shipped</button><button data-tip="Every order is charged the same shipping amount when it is placed." className={s.retailerShipping.mode === 'flat' ? 'on' : ''} onClick={() => set('retailerShipping', { ...s.retailerShipping, mode: 'flat' })}>Flat per order</button></div>{s.retailerShipping.mode === 'flat' && <div className="row" style={{ marginTop: '.5rem' }}><span>$</span><input className="inp mono" type="number" step="0.01" min={0} style={{ width: 120 }} value={dollars(s.retailerShipping.flatCents)} onChange={(e) => set('retailerShipping', { ...s.retailerShipping, flatCents: Math.round(Number(e.target.value) * 100) })} /></div>}<span className="hint">Billed-at-cost orders are placed with $0 shipping; add the real cost as an order adjustment when it ships.</span></div></div>
            <div className="panel"><h3>Page counts</h3><p className="dim" style={{ fontSize: '.84rem', marginTop: 0 }}>What a listing's interior may be; preflight checks the PDF against it.</p>
              <div className="form-grid"><div className="field"><label>Multiple of <Help tip="Interior page counts must divide evenly by this number. Example: 4." /></label><input className="inp mono" type="number" min={1} value={s.pageCountStep} onChange={(e) => set('pageCountStep', Number(e.target.value))} /></div><div className="field"><label>Minimum <Help tip="Fewest interior pages a listing may have." /></label><input className="inp mono" type="number" min={1} value={s.minPageCount} onChange={(e) => set('minPageCount', Number(e.target.value))} /></div><div className="field"><label>Maximum <Help tip="Most interior pages a listing may have." /></label><input className="inp mono" type="number" min={1} value={s.maxPageCount} onChange={(e) => set('maxPageCount', Number(e.target.value))} /></div></div></div>
            <div className="panel"><h3>Minimum cover price</h3><div className="field"><label>Lowest cover price a listing may carry</label><div className="row"><span>$</span><input className="inp mono" type="number" step="0.01" min={0} style={{ width: 120 }} value={s.minMsrpCents / 100} onChange={(e) => set('minMsrpCents', Math.round(Number(e.target.value) * 100))} aria-label="Minimum cover price" /></div><p className="dim" style={{ fontSize: '.8rem', margin: '.4rem 0 0' }}>Publishers cannot submit a listing priced below this, and it cannot be approved. Shown on the apply page, the handbook and the listing form. 0 removes the floor.</p></div></div>
            <div className="panel"><h3>Listing fee</h3><div className="field"><label>One-time fee per series</label><div className="row"><span>$</span><input className="inp mono" type="number" step="1" min={0} style={{ width: 120 }} value={s.listingFeeCents / 100} onChange={(e) => set('listingFeeCents', Math.round(Number(e.target.value) * 100))} aria-label="Listing fee" /></div><p className="dim" style={{ fontSize: '.8rem', margin: '.4rem 0 0' }}>Billed to the publisher when you approve the first issue of a series. Their approved issues wait for a catalog until it is paid; you can waive it on any listing. 0 turns the fee off. Shops are never charged to join.</p></div></div>
            <div className="panel"><h3>Notifications</h3><div className="field"><label>Staff email for applications &amp; submissions <Help tip="Where staff notices go, such as new applications and submitted listings." /></label><input className="inp" type="email" value={s.notifyEmail} onChange={(e) => set('notifyEmail', e.target.value)} placeholder="blank = the store email" /></div>
              <label data-tip="When off, the public page stops offering applications." className="switch" style={{ marginTop: '1rem' }}><input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Program open (public page shows applications)</label></div>
          </div>
        </div>
        <div className="stack">
          <PosAppsPanel />
          <div className="panel accent"><h3>Words on the public page</h3>
            <div className="field"><label>Program name <Help tip="The name of the program as shown to the public." /></label><input className="inp" value={s.programName} onChange={(e) => set('programName', e.target.value)} /></div>
            <div className="field" style={{ marginTop: '.75rem' }}><label>Intro</label><textarea className="inp" rows={4} value={s.intro} onChange={(e) => set('intro', e.target.value)} /></div>
            <div className="field" style={{ marginTop: '.75rem' }}><label>Retailer terms</label><textarea className="inp" rows={4} value={s.retailerTerms} onChange={(e) => set('retailerTerms', e.target.value)} /><span className="hint">Shown on the page, in the ordering portal and on order emails.</span></div>
            <div className="field" style={{ marginTop: '.75rem' }}><label>Publisher terms <Help tip="The terms publishers are shown. Keep them in step with the handbook and the Terms page." /></label><textarea className="inp" rows={4} value={s.publisherTerms} onChange={(e) => set('publisherTerms', e.target.value)} /></div>
          </div>
          <div className="panel" style={{ background: 'var(--p-ink)', color: '#fff', borderColor: 'transparent' }}><h3>Example <Help tip="Worked from the tiers and commission on this page, including changes you have not saved yet." /></h3><p className="tight" style={{ color: 'var(--p-text-inv-dim)', fontSize: '.88rem' }}>A shop orders {money(30000)} at cover → {[...s.tiers].sort((a, b) => a.minCents - b.minCents).filter((t) => 30000 >= t.minCents).pop()?.name}: pays {money(Math.round(30000 * (10000 - ([...s.tiers].sort((a, b) => a.minCents - b.minCents).filter((t) => 30000 >= t.minCents).pop()?.discountBps ?? 0)) / 10000))}. On a {money(499)} comic we print, the publisher gets {money(Math.round(499 * (10000 - ([...s.tiers].sort((a, b) => a.minCents - b.minCents).filter((t) => 30000 >= t.minCents).pop()?.discountBps ?? 0)) / 10000) * (10000 - s.commissionBps) / 10000)} per copy before printing.</p></div>
        </div>
      </div>
    </>
  );
}


/**
 * Our own Shopify and Lightspeed R-Series app credentials. With these in
 * place every shop's portal gets a "Connect" button; without them shops can
 * still paste a token or a Dev Dashboard app of their own.
 */
function PosAppsPanel() {
  const { data, reload } = useLoad<{ shopify: { clientId: string; hasSecret: boolean }; lightspeedR: { clientId: string; hasSecret: boolean }; tally?: { systems: { system: string; shops: number }[]; other: { name: string; shops: number }[]; live: { kind: string; shops: number }[] } }>('/admin/pod/pos-apps');
  const { show, node } = useFlash();
  const [f, setF] = useState({ shopifyId: '', shopifySecret: '', lsId: '', lsSecret: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setF((x) => ({ ...x, shopifyId: data.shopify.clientId, lsId: data.lightspeedR.clientId })); }, [data]);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/pod/pos-apps', { shopify: { clientId: f.shopifyId.trim(), ...(f.shopifySecret.trim() ? { clientSecret: f.shopifySecret.trim() } : {}) }, lightspeedR: { clientId: f.lsId.trim(), ...(f.lsSecret.trim() ? { clientSecret: f.lsSecret.trim() } : {}) } });
      show('POS app credentials saved'); setF((x) => ({ ...x, shopifySecret: '', lsSecret: '' })); await reload();
    } catch (e) { show(errText(e), true); } finally { setBusy(false); }
  };
  return (
    <div className="panel">
      {node}
      <h3>POS connect apps <Help tip="Our own app credentials for the store systems shops can connect. Without them a shop can still paste its own token." /></h3>
      <p className="dim" style={{ fontSize: '.84rem', marginTop: 0 }}>Register one app with each platform and paste its credentials here; shops then connect their store with a button and shipped copies land in their inventory. Shopify: a Dev Dashboard app with scopes <code>write_products, write_inventory, read_locations</code> and redirect URL <code>{window.location.origin}/api/pod/pos/oauth/shopify/callback</code>. Lightspeed R-Series: an app from the developer OAuth registration with scope <code>employee:inventory</code> and the same style of callback (<code>/api/pod/pos/oauth/lightspeed_r/callback</code>).</p>
      <div className="form-grid">
        <div className="field"><label>Shopify client id</label><input className="inp mono" value={f.shopifyId} onChange={(e) => setF((x) => ({ ...x, shopifyId: e.target.value }))} /></div>
        <div className="field"><label>Shopify client secret {data?.shopify.hasSecret && <span className="dim">· set</span>} <Help tip="Never shown again once saved. Leave empty to keep the one on file." /></label><input className="inp mono" type="password" placeholder={data?.shopify.hasSecret ? '•••••••• (blank keeps it)' : ''} value={f.shopifySecret} onChange={(e) => setF((x) => ({ ...x, shopifySecret: e.target.value }))} /></div>
        <div className="field"><label>Lightspeed R-Series client id</label><input className="inp mono" value={f.lsId} onChange={(e) => setF((x) => ({ ...x, lsId: e.target.value }))} /></div>
        <div className="field"><label>Lightspeed R-Series client secret {data?.lightspeedR.hasSecret && <span className="dim">· set</span>} <Help tip="Never shown again once saved. Leave empty to keep the one on file." /></label><input className="inp mono" type="password" placeholder={data?.lightspeedR.hasSecret ? '•••••••• (blank keeps it)' : ''} value={f.lsSecret} onChange={(e) => setF((x) => ({ ...x, lsSecret: e.target.value }))} /></div>
      </div>
      <button data-tip="Saves only the POS app ids and secrets." className="pbtn primary sm" style={{ marginTop: '.75rem' }} disabled={busy} onClick={() => void save()}>Save app credentials</button>
      {data?.tally && (
        <div style={{ marginTop: '1.25rem' }} data-testid="pos-tally">
          <h4 style={{ margin: '0 0 .3rem' }}>What shops run</h4>
          <p className="dim" style={{ fontSize: '.84rem', marginTop: 0 }}>From the shop application and each shop's Integrations page. Use it to decide which system to connect next.</p>
          <table className="ptable"><thead><tr><th>System</th><th data-tip="How many shops named this system.">Shops</th></tr></thead><tbody>
            {data.tally.systems.map((s) => <tr key={s.system}><td>{s.system === 'not_asked' ? <span className="dim">not answered yet</span> : s.system.replace(/_/g, ' ')}</td><td>{s.shops}</td></tr>)}
            {data.tally.other.map((s) => <tr key={`o-${s.name}`}><td style={{ paddingLeft: '1.5rem' }}>↳ {s.name}</td><td>{s.shops}</td></tr>)}
          </tbody></table>
          <p className="dim" style={{ fontSize: '.84rem' }}>Connected live right now: {data.tally.live.length ? data.tally.live.map((l) => `${l.kind.replace(/_/g, ' ')} ${l.shops}`).join(' · ') : 'none yet'}.</p>
        </div>
      )}
    </div>
  );
}
