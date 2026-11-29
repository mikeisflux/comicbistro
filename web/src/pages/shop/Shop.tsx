/**
 * The merch shop: the shelf (/shop), one item (/shop/:slug) and the cart
 * with checkout (/shop/cart). Anyone can buy without an account. Checkout
 * creates the order and moves to the order page, where the card is taken.
 * Everything here is managed under /admin/shop.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ShoppingBag } from 'lucide-react';
import { api, ApiError, formatMoney } from '../../api/client';
import { useSeo } from '../../lib/seo';
import { cartCount, useCart } from '../../store/cart';

interface Variant { id: string; name: string; priceCents: number; available: number | null }
interface Product { id: string; slug: string; name: string; description: string | null; images: string[]; category: string | null; fromCents: number; toCents: number; soldOut: boolean; variants: Variant[] }
interface ShopData { enabled: boolean; intro?: string; shippingFlatCents?: number; freeShippingOverCents?: number; states?: string[]; liveRates?: boolean; products: Product[] }
interface ShipRate { id: string; label: string; cents: number; days: number | null }
interface Quote {
  lines: { variantId: string; productName: string; variantName: string; slug: string; image: string | null; quantity: number; unitPriceCents: number; totalCents: number }[];
  subtotalCents: number; shippingCents: number; taxCents: number; totalCents: number; freeShippingOverCents: number; shippingPending: boolean; shippingLabel: string;
}

function useShop() {
  const [data, setData] = useState<ShopData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<ShopData>('/shop').then(setData).catch((e) => setError(e.message)); }, []);
  return { data, error };
}

const price = (p: Product) => (p.fromCents === p.toCents ? formatMoney(p.fromCents) : `${formatMoney(p.fromCents)} to ${formatMoney(p.toCents)}`);

function CartLink() {
  const count = cartCount(useCart((s) => s.lines));
  return <Link to="/shop/cart" className="pbtn soft sm" data-testid="cart-link"><ShoppingBag size={16} /> Cart{count ? ` (${count})` : ''}</Link>;
}

function Closed() {
  return (
    <div className="pod"><div className="container" style={{ padding: '4rem 1.25rem', maxWidth: 640, textAlign: 'center' }}>
      <h1 className="display-lg">The shop opens soon</h1>
      <p className="lead" style={{ margin: '1rem auto 0' }}>Comic Bistro merch is on its way. Check back shortly.</p>
      <div className="row" style={{ justifyContent: 'center', marginTop: '1.5rem' }}><Link to="/" className="pbtn primary">Back to Comic Bistro</Link></div>
    </div></div>
  );
}

export function Shop() {
  useSeo({ title: 'Shop', description: 'Official Comic Bistro merch.' });
  const { data, error } = useShop();
  if (error) return <div className="pod"><div className="container" style={{ padding: '3rem 1.25rem' }}><div className="notice bad">The shop could not load ({error}).</div></div></div>;
  if (!data) return <div className="pod"><div className="container" style={{ padding: '3rem 1.25rem' }}>Loading…</div></div>;
  if (!data.enabled) return <Closed />;
  return (
    <div className="pod">
      <section className="hero-dark" style={{ padding: '2.5rem 0 2rem' }}><div className="grain" /><div className="container">
        <div className="between" style={{ alignItems: 'flex-end', gap: '1rem', flexWrap: 'wrap' }}>
          <div><div className="eyebrow">Comic Bistro</div><h1 className="display-lg" style={{ margin: '.3rem 0' }}>The shop</h1><p className="lead" style={{ margin: 0 }}>{data.intro}</p></div>
          <CartLink />
        </div>
      </div></section>
      <div className="container" style={{ padding: '2rem 1.25rem 4rem' }}>
        {data.freeShippingOverCents ? <p className="dim" style={{ marginTop: 0 }}>Free U.S. shipping on orders over {formatMoney(data.freeShippingOverCents)}.</p> : null}
        {data.products.length === 0 ? <div className="panel"><b>Nothing on the shelf yet.</b><p className="dim tight">New items are coming.</p></div> : (
          <div className="shop-grid">
            {data.products.map((p) => (
              <Link key={p.id} to={`/shop/${p.slug}`} className="shop-card" data-testid="shop-card">
                <div className="shop-card-art">{p.images[0] ? <img src={p.images[0]} alt="" loading="lazy" /> : <span>{p.name}</span>}{p.soldOut && <em>Sold out</em>}</div>
                <div className="shop-card-body"><b>{p.name}</b><span>{price(p)}</span></div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ShopItem() {
  const { slug } = useParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [shot, setShot] = useState(0);
  const [added, setAdded] = useState(false);
  const add = useCart((s) => s.add);
  useSeo({ title: product?.name ?? 'Shop', description: product?.description?.slice(0, 150) ?? undefined });

  useEffect(() => {
    setProduct(null); setError(null);
    api.get<{ product: Product }>(`/shop/products/${encodeURIComponent(slug ?? '')}`)
      .then((r) => { setProduct(r.product); setVariantId((r.product.variants.find((v) => v.available !== 0) ?? r.product.variants[0])?.id ?? ''); })
      .catch((e) => setError(e.message));
  }, [slug]);

  if (error) return <div className="pod"><div className="container" style={{ padding: '3rem 1.25rem', maxWidth: 640 }}><div className="notice bad">{error}</div><p><Link to="/shop">Back to the shop</Link></p></div></div>;
  if (!product) return <div className="pod"><div className="container" style={{ padding: '3rem 1.25rem' }}>Loading…</div></div>;
  const variant = product.variants.find((v) => v.id === variantId) ?? null;
  const max = variant?.available ?? 99;
  const oneOption = product.variants.length === 1 && product.variants[0]?.name === 'One size';
  return (
    <div className="pod"><div className="container" style={{ padding: '2rem 1.25rem 4rem' }}>
      <div className="between" style={{ marginBottom: '1rem' }}><Link to="/shop">← The shop</Link><CartLink /></div>
      <div className="shop-item">
        <div>
          <div className="shop-item-art">{product.images[shot] ? <img src={product.images[shot]} alt={product.name} /> : <span>{product.name}</span>}</div>
          {product.images.length > 1 && <div className="shop-thumbs">{product.images.map((src, i) => <button key={src} className={i === shot ? 'on' : ''} onClick={() => setShot(i)} aria-label={`Picture ${i + 1}`}><img src={src} alt="" /></button>)}</div>}
        </div>
        <div>
          {product.category && <div className="eyebrow">{product.category}</div>}
          <h1 className="display-lg" style={{ margin: '.2rem 0 .5rem' }}>{product.name}</h1>
          <div style={{ fontSize: '1.4rem', fontWeight: 700 }}>{formatMoney(variant?.priceCents ?? product.fromCents)}</div>
          {product.description && <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{product.description}</p>}
          {!oneOption && (
            <div className="field"><label>Option</label>
              <div className="shop-options">{product.variants.map((v) => (
                <button key={v.id} type="button" className={v.id === variantId ? 'on' : ''} disabled={v.available === 0} onClick={() => { setVariantId(v.id); setQuantity(1); setAdded(false); }}>{v.name}{v.available === 0 ? ' (sold out)' : ''}</button>
              ))}</div>
            </div>
          )}
          {variant && variant.available !== 0 ? (
            <>
              <div className="field" style={{ maxWidth: 120 }}><label>Quantity</label><input className="inp" type="number" min={1} max={max} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(max, Math.floor(Number(e.target.value) || 1))))} /></div>
              {variant.available !== null && variant.available <= 5 && <p className="dim" style={{ fontSize: '.9rem' }}>Only {variant.available} left.</p>}
              <div className="row" style={{ marginTop: '1rem' }}>
                <button className="pbtn primary" data-testid="add-to-cart" onClick={() => { add(variant.id, quantity); setAdded(true); }}>Add to cart</button>
                {added && <Link to="/shop/cart" className="pbtn soft">Go to cart</Link>}
              </div>
              {added && <p className="dim" style={{ fontSize: '.9rem' }}>Added.</p>}
            </>
          ) : <div className="notice info" style={{ marginTop: '1rem' }}>This one is sold out.</div>}
        </div>
      </div>
    </div></div>
  );
}

export function ShopCart() {
  useSeo({ title: 'Cart', noindex: true });
  const { data } = useShop();
  const { lines, setQuantity, remove, clear } = useCart();
  const navigate = useNavigate();
  const [f, setF] = useState({ email: '', firstName: '', lastName: '', line1: '', line2: '', city: '', region: '', postalCode: '', phone: '' });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useMemo(() => JSON.stringify(lines), [lines]);
  // Live carrier rates: asked for once the address is complete, again when the cart or address changes.
  const [rates, setRates] = useState<{ shipmentId: string; rates: ShipRate[] } | null>(null);
  const [rateId, setRateId] = useState('');
  const [rating, setRating] = useState(false);
  const [rateProblem, setRateProblem] = useState<string | null>(null);
  const live = data?.liveRates === true;
  const addressReady = f.line1.trim().length > 2 && f.city.trim().length > 1 && f.region !== '' && /^\d{5}(-\d{4})?$/.test(f.postalCode.trim());
  const addressKey = `${f.line1}|${f.line2}|${f.city}|${f.region}|${f.postalCode}`;
  const choice = live && rates && rateId ? { shipmentId: rates.shipmentId, rateId } : null;

  useEffect(() => {
    setRates(null); setRateId(''); setRateProblem(null);
    if (!live || !addressReady || lines.length === 0) return;
    let alive = true;
    // Wait for typing to stop before asking the carriers.
    const t = setTimeout(() => {
      setRating(true);
      api.post<{ live: boolean; shipmentId?: string; rates: ShipRate[] }>('/shop/rates', { lines, line1: f.line1, line2: f.line2 || null, city: f.city, region: f.region, postalCode: f.postalCode, firstName: f.firstName || undefined, lastName: f.lastName || undefined })
        .then((r) => { if (!alive) return; if (r.live && r.shipmentId && r.rates.length) { setRates({ shipmentId: r.shipmentId, rates: r.rates }); setRateId(r.rates[0]!.id); } })
        .catch((e) => { if (alive) setRateProblem(e instanceof ApiError ? e.message : 'Shipping rates could not be loaded.'); })
        .finally(() => { if (alive) setRating(false); });
    }, 700);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, addressReady, addressKey, key]);

  useEffect(() => {
    if (lines.length === 0) { setQuote(null); setProblem(null); return; }
    let alive = true;
    api.post<{ quote: Quote }>('/shop/quote', { lines, region: f.region || null, postalCode: f.postalCode || null, shipping: choice, email: /.+@.+\..+/.test(f.email) ? f.email : null })
      .then((r) => { if (alive) { setQuote(r.quote); setProblem(null); } })
      .catch((e) => {
        if (!alive) return;
        const d = e instanceof ApiError ? (e.details as { variantId?: string; available?: number; shipping?: string } | undefined) : undefined;
        // A rate that has gone stale: drop it so the rates are asked for again.
        if (d?.shipping === 'expired') { setRates(null); setRateId(''); return; }
        setProblem(e instanceof ApiError ? e.message : 'The cart could not be priced.');
        // An item that has gone, or has fewer left than asked for: fix the cart so the shopper can carry on.
        if (d?.variantId) { if (typeof d.available === 'number' && d.available > 0) setQuantity(d.variantId, d.available); else remove(d.variantId); }
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, f.region, rateId, rates?.shipmentId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setProblem(null);
    try {
      const r = await api.post<{ number: string; payUrl: string }>('/shop/orders', { ...f, line2: f.line2 || null, phone: f.phone || null, lines, shipping: choice });
      clear();
      navigate(r.payUrl);
    } catch (x) {
      setProblem(x instanceof ApiError ? x.message : 'Checkout failed. Please try again.');
    } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  if (data && !data.enabled) return <Closed />;
  return (
    <div className="pod"><div className="container" style={{ padding: '2rem 1.25rem 4rem', maxWidth: 1000 }}>
      <Link to="/shop">← Keep shopping</Link>
      <h1 className="display-lg" style={{ margin: '.5rem 0 1rem' }}>Your cart</h1>
      {problem && <div className="notice bad" role="alert" style={{ marginBottom: '1rem' }}>{problem}</div>}
      {lines.length === 0 ? <div className="panel"><b>Your cart is empty.</b><p className="dim tight"><Link to="/shop">Visit the shop</Link></p></div> : (
        <div className="shop-checkout">
          <div className="panel">
            {(quote?.lines ?? []).map((l) => (
              <div key={l.variantId} className="shop-line" data-testid="cart-line">
                <div className="shop-line-art">{l.image ? <img src={l.image} alt="" /> : null}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Link to={`/shop/${l.slug}`}><b>{l.productName}</b></Link>
                  {l.variantName !== 'One size' && <div className="dim" style={{ fontSize: '.9rem' }}>{l.variantName}</div>}
                  <div className="dim" style={{ fontSize: '.9rem' }}>{formatMoney(l.unitPriceCents)} each</div>
                </div>
                <input className="inp" style={{ width: 70 }} type="number" min={1} max={99} value={l.quantity} aria-label={`Quantity of ${l.productName}`} onChange={(e) => setQuantity(l.variantId, Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
                <div style={{ width: 80, textAlign: 'right', fontWeight: 600 }}>{formatMoney(l.totalCents)}</div>
                <button className="pbtn ghost sm" onClick={() => remove(l.variantId)} aria-label={`Remove ${l.productName}`}>Remove</button>
              </div>
            ))}
            {quote && (
              <div style={{ marginTop: '1rem' }}>
                <div className="between"><span>Subtotal</span><span>{formatMoney(quote.subtotalCents)}</span></div>
                <div className="between"><span>Shipping{quote.shippingPending ? '' : ` · ${quote.shippingLabel}`}</span><span>{quote.shippingPending ? 'enter your address' : quote.shippingCents === 0 ? 'Free' : formatMoney(quote.shippingCents)}</span></div>
                {quote.taxCents > 0 && <div className="between"><span>Sales tax</span><span>{formatMoney(quote.taxCents)}</span></div>}
                <div className="between" style={{ fontWeight: 700, fontSize: '1.15rem', borderTop: '1px solid var(--p-line, #ddd)', marginTop: '.5rem', paddingTop: '.5rem' }}><span>Total</span><span data-testid="cart-total">{formatMoney(quote.totalCents)}</span></div>
              </div>
            )}
          </div>
          <form className="panel" onSubmit={submit}>
            <h3 style={{ marginTop: 0 }}>Where should we send it?</h3>
            <div className="form-grid">
              <div className="field span-2"><label>Email</label><input className="inp" type="email" autoComplete="email" required value={f.email} onChange={set('email')} /></div>
              <div className="field"><label>First name</label><input className="inp" autoComplete="given-name" required value={f.firstName} onChange={set('firstName')} /></div>
              <div className="field"><label>Last name</label><input className="inp" autoComplete="family-name" required value={f.lastName} onChange={set('lastName')} /></div>
              <div className="field span-2"><label>Address</label><input className="inp" autoComplete="address-line1" required value={f.line1} onChange={set('line1')} /></div>
              <div className="field span-2"><label>Apartment, suite <span className="dim">optional</span></label><input className="inp" autoComplete="address-line2" value={f.line2} onChange={set('line2')} /></div>
              <div className="field"><label>City</label><input className="inp" autoComplete="address-level2" required value={f.city} onChange={set('city')} /></div>
              <div className="field"><label>State</label><select className="inp" autoComplete="address-level1" required value={f.region} onChange={set('region')}><option value="">Choose…</option>{(data?.states ?? []).map((s) => <option key={s}>{s}</option>)}</select></div>
              <div className="field"><label>ZIP code</label><input className="inp" autoComplete="postal-code" inputMode="numeric" required pattern="\d{5}(-\d{4})?" value={f.postalCode} onChange={set('postalCode')} /></div>
              <div className="field"><label>Phone <span className="dim">optional</span></label><input className="inp" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} /></div>
            </div>
            {live && (
              <div className="field" style={{ marginTop: '1rem' }} data-testid="ship-rates">
                <label>Shipping</label>
                {!addressReady ? <p className="dim" style={{ margin: 0, fontSize: '.9rem' }}>Enter your address to see shipping options.</p>
                  : rating ? <p className="dim" style={{ margin: 0, fontSize: '.9rem' }}>Checking carriers…</p>
                  : rateProblem ? <div className="notice bad">{rateProblem}</div>
                  : rates ? (
                    <div className="shop-rates">
                      {rates.rates.map((r) => (
                        <label key={r.id} className={r.id === rateId ? 'on' : ''} data-testid="ship-rate">
                          <input type="radio" name="ship-rate" checked={r.id === rateId} onChange={() => setRateId(r.id)} />
                          <span style={{ flex: 1 }}>{r.label}{r.days ? <span className="dim"> · about {r.days} day{r.days === 1 ? '' : 's'}</span> : null}</span>
                          <b>{r.cents === 0 ? 'Free' : formatMoney(r.cents)}</b>
                        </label>
                      ))}
                    </div>
                  ) : null}
              </div>
            )}
            <p className="dim" style={{ fontSize: '.85rem' }}>We ship within the United States. You pay by card on the next page.</p>
            <button className="pbtn primary" disabled={busy || !quote || (live && !choice)} data-testid="checkout">{busy ? 'Placing your order…' : `Continue to payment${quote ? ` · ${formatMoney(quote.totalCents)}` : ''}`}</button>
            <p className="dim" style={{ fontSize: '.8rem', marginBottom: 0 }}>By ordering you agree to our <Link to="/terms">Terms of Service</Link> and <Link to="/returns">Returns &amp; Refunds</Link> policy.</p>
          </form>
        </div>
      )}
    </div></div>
  );
}
