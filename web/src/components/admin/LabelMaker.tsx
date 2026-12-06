/**
 * Buy a shipping label for an order, right where the order is: pick a box,
 * check the weight, see live carrier rates, buy one, print it. Used on shop
 * orders (/admin/shop) and wholesale fulfillment (/admin/pod/fulfillment).
 * Rates and labels come from EasyPost through /api/admin/shipping.
 */
import { useEffect, useState } from 'react';
import { api, ApiError, formatMoney } from '../../api/client';
import { Help } from '../Tips';

interface Box { id: string; name: string; lengthIn: number; widthIn: number; heightIn: number; weightOz: number }
interface Config { mode: 'off' | 'test' | 'live'; boxes: Box[]; defaultParcel: { lengthIn: number; widthIn: number; heightIn: number; tareOz: number } }
interface Label { id: string; carrier: string | null; service: string | null; trackingCode: string | null; labelUrl: string | null; trackerUrl: string | null; costCents: number | null; status: string }
interface Info { order: { number: string; source: string; paymentStatus: string }; to: { name?: string; company?: string; street1: string; street2?: string; city: string; state: string; zip: string }; contentsOz: number; suggestedBoxId: string | null; customerChose: { label: string; cents: number | null } | null; nothingLeft: boolean; labels: Label[] }
interface Rate { id: string; label: string; cents: number; days: number | null }

const message = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong');

export function LabelMaker({ orderId, onShipped }: { orderId: string; onShipped?: () => void }) {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [boxId, setBoxId] = useState('custom');
  const [dims, setDims] = useState({ lengthIn: '', widthIn: '', heightIn: '' });
  const [weight, setWeight] = useState({ lb: '', oz: '' });
  const [quote, setQuote] = useState<{ shipmentId: string; rates: Rate[]; messages: string[] } | null>(null);
  const [rateId, setRateId] = useState('');
  const [busy, setBusy] = useState<'rates' | 'buy' | 'void' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);

  const load = async () => {
    const [c, i] = await Promise.all([api.get<Config>('/admin/shipping/config'), api.get<Info>(`/admin/shipping/orders/${orderId}`)]);
    setCfg(c); setInfo(i);
    return { c, i };
  };

  useEffect(() => {
    setQuote(null); setRateId(''); setError(null);
    load().then(({ c, i }) => {
      const box = c.boxes.find((b) => b.id === i.suggestedBoxId) ?? null;
      const packedOz = i.contentsOz + (box ? box.weightOz : c.defaultParcel.tareOz);
      setBoxId(box ? box.id : 'custom');
      setDims(box ? { lengthIn: String(box.lengthIn), widthIn: String(box.widthIn), heightIn: String(box.heightIn) } : { lengthIn: String(c.defaultParcel.lengthIn), widthIn: String(c.defaultParcel.widthIn), heightIn: String(c.defaultParcel.heightIn) });
      setWeight({ lb: String(Math.floor(packedOz / 16)), oz: String(Math.round((packedOz % 16) * 10) / 10) });
    }).catch((e) => setError(message(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const pickBox = (id: string) => {
    setBoxId(id); setQuote(null); setRateId('');
    const box = cfg?.boxes.find((b) => b.id === id);
    if (box && info) {
      setDims({ lengthIn: String(box.lengthIn), widthIn: String(box.widthIn), heightIn: String(box.heightIn) });
      const packedOz = info.contentsOz + box.weightOz;
      setWeight({ lb: String(Math.floor(packedOz / 16)), oz: String(Math.round((packedOz % 16) * 10) / 10) });
    }
  };

  const parcel = () => ({ lengthIn: Number(dims.lengthIn), widthIn: Number(dims.widthIn), heightIn: Number(dims.heightIn), weightOz: (Number(weight.lb) || 0) * 16 + (Number(weight.oz) || 0) });
  const ready = () => { const p = parcel(); return p.lengthIn > 0 && p.widthIn > 0 && p.heightIn > 0 && p.weightOz > 0; };

  const getRates = async () => {
    setBusy('rates'); setError(null); setQuote(null); setRateId('');
    try {
      const q = await api.post<{ shipmentId: string; rates: Rate[]; messages: string[] }>(`/admin/shipping/orders/${orderId}/rates`, parcel());
      setQuote(q);
      // Preselect what the shopper chose at checkout, else the cheapest.
      const chosen = info?.customerChose ? q.rates.find((r) => r.label === info.customerChose!.label) : null;
      setRateId((chosen ?? q.rates[0])?.id ?? '');
      if (q.rates.length === 0) setError(q.messages[0] ?? 'No carrier returned a rate for this package.');
    } catch (e) { setError(message(e)); } finally { setBusy(null); }
  };

  const buy = async () => {
    if (!quote || !rateId) return;
    setBusy('buy'); setError(null);
    try {
      await api.post(`/admin/shipping/orders/${orderId}/buy`, { shipmentId: quote.shipmentId, rateId, parcel: parcel(), notify });
      setQuote(null); setRateId('');
      await load();
      onShipped?.();
    } catch (e) { setError(message(e)); } finally { setBusy(null); }
  };

  const voidLabel = async (l: Label) => {
    if (!window.confirm(`Void the label ${l.trackingCode ?? ''}? EasyPost refunds unused labels, usually within a few weeks.`)) return;
    setBusy('void'); setError(null);
    try { await api.post(`/admin/shipping/shipments/${l.id}/void`); await load(); onShipped?.(); } catch (e) { setError(message(e)); } finally { setBusy(null); }
  };

  if (!cfg || !info) return <div className="lm">{error ? <div className="lm-error" role="alert">{error}</div> : <p className="lm-dim">Loading shipping…</p>}</div>;
  if (cfg.mode === 'off') {
    return <div className="lm"><p className="lm-dim" style={{ margin: 0 }}>Shipping labels are not set up yet. Add the EasyPost API key under <a href="/admin/settings?section=shipping">Settings → Shipping</a>, then buy labels here.</p></div>;
  }

  const live = info.labels.filter((l) => l.status !== 'VOIDED');
  return (
    <div className="lm" data-testid="label-maker">
      {cfg.mode === 'test' && <div className="lm-note">EasyPost is in <strong>test mode</strong>: labels are free practice labels and cannot be mailed. Switch to your production key under Settings → Shipping when you are ready.</div>}
      <div className="lm-to">
        <strong>Ship to</strong> {[info.to.name, info.to.company].filter(Boolean).join(', ')}
        <div className="lm-dim">{[info.to.street1, info.to.street2, `${info.to.city}, ${info.to.state} ${info.to.zip}`].filter(Boolean).join(' · ')}</div>
        {info.customerChose && <div className="lm-dim">Customer chose: <strong>{info.customerChose.label}</strong>{info.customerChose.cents != null ? ` (${formatMoney(info.customerChose.cents)} quoted)` : ''}</div>}
      </div>

      {live.length > 0 && (
        <div className="lm-labels">
          {live.map((l) => (
            <div key={l.id} className="lm-label" data-testid="label-row">
              <div><strong>{l.carrier} {l.service}</strong> · {l.costCents != null ? formatMoney(l.costCents) : ''}<div className="lm-dim">{l.trackingCode} · {l.status.toLowerCase().replace('_', ' ')}</div></div>
              <div className="lm-actions">
                {l.labelUrl && <a className="lm-btn" href={l.labelUrl} target="_blank" rel="noreferrer" data-tip="Opens the label in a new tab to print.">Print label</a>}
                {l.trackerUrl && <a className="lm-btn ghost" href={l.trackerUrl} target="_blank" rel="noreferrer" data-tip="Opens the carrier tracking page for this package.">Track</a>}
                {l.status === 'PURCHASED' && <button className="lm-btn ghost" disabled={busy !== null} onClick={() => void voidLabel(l)} data-tip="Cancels an unused label and asks for the postage back. A refund can take a few weeks.">Void</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="lm-form">
        <div className="lm-head">{live.length ? 'Another box for this order' : 'Buy a label'}{info.nothingLeft && live.length === 0 ? ' (every line has already shipped)' : ''}</div>
        <div className="lm-grid">
          <label>Box <Help tip="Picking a box fills in its size and adds its empty weight. Choose a custom size to type your own." />
            <select value={boxId} onChange={(e) => pickBox(e.target.value)} aria-label="Box">
              {cfg.boxes.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.lengthIn}×{b.widthIn}×{b.heightIn} in)</option>)}
              <option value="custom">{cfg.boxes.length ? 'Custom size' : 'Enter size'}</option>
            </select>
          </label>
          <label>Length (in)<input type="number" min="0" step="0.1" value={dims.lengthIn} onChange={(e) => { setDims({ ...dims, lengthIn: e.target.value }); setBoxId('custom'); setQuote(null); }} aria-label="Length" /></label>
          <label>Width (in)<input type="number" min="0" step="0.1" value={dims.widthIn} onChange={(e) => { setDims({ ...dims, widthIn: e.target.value }); setBoxId('custom'); setQuote(null); }} aria-label="Width" /></label>
          <label>Height (in)<input type="number" min="0" step="0.1" value={dims.heightIn} onChange={(e) => { setDims({ ...dims, heightIn: e.target.value }); setBoxId('custom'); setQuote(null); }} aria-label="Height" /></label>
          <label>Weight (lb) <Help tip="The packed weight: contents plus the box. Pounds here, the remaining ounces in the next field." /><input type="number" min="0" step="1" value={weight.lb} onChange={(e) => { setWeight({ ...weight, lb: e.target.value }); setQuote(null); }} aria-label="Pounds" /></label>
          <label>and (oz)<input type="number" min="0" step="0.1" value={weight.oz} onChange={(e) => { setWeight({ ...weight, oz: e.target.value }); setQuote(null); }} aria-label="Ounces" /></label>
        </div>
        <p className="lm-dim" style={{ margin: '.4rem 0' }}>The weight is our estimate for the packed box ({Math.round(info.contentsOz * 10) / 10} oz of contents plus the box). Weigh it if you can: carriers bill the difference.{cfg.boxes.length === 0 ? ' Add your box sizes under Settings → Shipping to pick them here.' : ''}</p>
        <button className="lm-btn" disabled={busy !== null || !ready()} onClick={() => void getRates()} data-testid="get-rates" data-tip={!ready() ? 'Disabled: enter the box size and a weight first.' : 'Asks the carriers for live prices for this box and weight. Nothing is bought yet.'}>{busy === 'rates' ? 'Getting rates…' : quote ? 'Refresh rates' : 'Get rates'}</button>

        {error && <div className="lm-error" role="alert">{error}</div>}

        {quote && quote.rates.length > 0 && (
          <div className="lm-rates">
            {quote.rates.map((r) => (
              <label key={r.id} className={`lm-rate${rateId === r.id ? ' on' : ''}`} data-testid="rate-option">
                <input type="radio" name={`rate-${orderId}`} checked={rateId === r.id} onChange={() => setRateId(r.id)} />
                <span className="lm-rate-name">{r.label}{r.days ? <span className="lm-dim"> · about {r.days} day{r.days === 1 ? '' : 's'}</span> : null}</span>
                <span className="lm-rate-price">{formatMoney(r.cents)}</span>
              </label>
            ))}
            {quote.messages.length > 0 && <div className="lm-dim" style={{ fontSize: '.78rem' }} data-tip="Carriers that could not price this package, and why.">Not quoted: {quote.messages.join(' · ')}</div>}
            <label className="lm-check" data-tip="Untick to buy the label without sending the customer a tracking email."><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email the tracking number to the customer</label>
            {info.order.source === 'retailer' && <div className="lm-dim" style={{ fontSize: '.82rem' }}>{info.order.paymentStatus === 'CAPTURED' ? 'This order is already paid: the label cost will not be added to the invoice.' : 'The label cost is added to this shop’s invoice as shipping, at cost.'}</div>}
            <button className="lm-btn primary" disabled={busy !== null || !rateId} onClick={() => void buy()} data-testid="buy-label" data-tip="Buys the selected postage at the price shown. A label bought by mistake can be voided while unused.">{busy === 'buy' ? 'Buying…' : `Buy label${rateId ? ` · ${formatMoney(quote.rates.find((r) => r.id === rateId)?.cents ?? 0)}` : ''}`}</button>
          </div>
        )}
      </div>
    </div>
  );
}
