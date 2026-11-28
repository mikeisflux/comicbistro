import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, formatMoney } from '../api/client';
import { useAuth } from '../store/auth';
import { StatusBadge } from './Account';
import { PayOrderCard } from '../components/PayOrderCard';

interface ShippingAddress {
  firstName?: string;
  lastName?: string;
  line1?: string;
  line2?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
}

interface Payment {
  id: string;
  provider: string;
  providerRef?: string | null;
  amountCents: number;
  status: string;
  createdAt: string;
}

interface OrderEvent {
  id: string;
  kind: string;
  message?: string | null;
  fromStatus?: string | null;
  toStatus?: string | null;
  createdAt: string;
}

interface Order {
  number: string;
  email: string;
  status: string;
  paymentStatus: string;
  totalCents: number;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  discountCents: number;
  couponCode?: string | null;
  trackingNumber?: string | null;
  shippingMethod?: string | null;
  shippingAddress: ShippingAddress;
  billingAddress?: ShippingAddress;
  notes?: string | null;
  payments: Payment[];
  events?: OrderEvent[];
  /** Set up by staff and still waiting for its money: it is paid on this page. */
  payable?: boolean;
  /** "retailer" for a comic shop's wholesale order, "admin" for a staff-placed one. */
  source?: string | null;
  items: {
    id: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
    totalCents: number;
    options?: any;
    printFiles?: { kind: string; label: string; file: { name: string; pages: number | null } | null }[];
    product: {
      id: string;
      slug: string;
      name: string;
      images: { url: string }[];
      options: { id: string; name: string; internalKey?: string | null; type: string; values: { label: string; subLabel?: string | null }[] }[];
    };
  }[];
  createdAt: string;
  updatedAt: string;
}

const STATUS_PIPELINE = ['PENDING', 'PAID', 'IN_PRODUCTION', 'SHIPPED', 'DELIVERED'] as const;

/** A shop's order as the pay link opens it: status, totals, lines, and the card payment while it waits. */
export function OrderConfirmation() {
  const { number } = useParams();
  // `?t=` is the view link checkout hands the buyer who just placed this
  // order; it opens this one order without an account session.
  const [searchParams] = useSearchParams();
  const viewToken = searchParams.get('t');
  const [viewer, setViewer] = useState<'owner' | 'link'>('owner');
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const navigate = useNavigate();
  void navigate;

  useEffect(() => {
    if (!number) return;
    api
      .get<{ order: Order; viewer?: 'owner' | 'link' }>(`/orders/${number}${viewToken ? `?t=${encodeURIComponent(viewToken)}` : ''}`)
      .then((r) => { setOrder(r.order); setViewer(r.viewer ?? 'owner'); })
      .catch((e) => setError(e.message));
  }, [number, viewToken, tick]);

  if (error) {
    return (
      <div className="container" style={{ padding: '2rem 0' }}>
        <div className="error">{error}</div>
        <p><Link to="/login">Log in</Link> to see your orders, or check your email for the receipt.</p>
      </div>
    );
  }
  if (!order) return <div className="container" style={{ padding: '2rem 0' }}>Loading…</div>;

  const pipeline: readonly string[] = order.source === 'shop' ? STATUS_PIPELINE.filter((x) => x !== 'IN_PRODUCTION') : STATUS_PIPELINE;
  const currentIdx = Math.max(0, pipeline.indexOf(order.status));
  const isCancelled = order.status === 'CANCELLED' || order.status === 'REFUNDED';
  const paid = order.paymentStatus === 'CAPTURED';
  const payable = !!order.payable && !paid && !isCancelled;
  const wholesale = order.source === 'retailer';
  const shopOrder = order.source === 'shop';
  const feeOrder = order.source === 'listing_fee';
  const shipped = order.status === 'SHIPPED' || order.status === 'DELIVERED';

  return (
    <div className="container" style={{ padding: '2rem 0', maxWidth: 880 }}>
      <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
        <div style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: 64, height: 64, borderRadius: '50%',
          background: paid ? '#d4f5dc' : '#fff3cd',
          fontSize: '2rem', marginBottom: '.75rem',
        }}>{paid ? '✓' : payable ? '💳' : '⏳'}</div>
        <h1 style={{ margin: 0 }}>
          {paid ? 'Thank you!' : payable ? (feeOrder ? 'Your listing fee is ready to pay' : wholesale && shipped ? 'Your invoice is ready to pay' : 'Your order is ready to pay') : 'Order received'}
        </h1>
        <p className="muted">
          Order <strong>{order.number}</strong> · {new Date(order.createdAt).toLocaleString()}
        </p>
        <div className="row" style={{ justifyContent: 'center', gap: '.5rem', marginTop: '.5rem' }}>
          <StatusBadge status={order.status} />
          <StatusBadge status={order.paymentStatus} />
        </div>
        {paid && order.totalCents === 0 && (
          <p className="muted" style={{ margin: '.75rem auto 0', maxWidth: 560 }}>
            Nothing was charged{order.couponCode ? <> — code <strong>{order.couponCode}</strong> covered this order</> : null}.
          </p>
        )}
        {payable && (
          <p className="muted" style={{ margin: '.75rem auto 0', maxWidth: 560 }}>
            {wholesale
              ? (shipped ? 'Your books have shipped. This is the invoice for them: pay securely with any card.' : 'Your wholesale order, with shipping at cost. Check it over below, then pay securely with any card.')
              : feeOrder ? 'Your series was accepted. This one-time fee covers every issue and cover of it; your approved issues go into the catalog as soon as it is paid.' : shopOrder ? 'Almost done. Check your order below, then pay securely with any card.' : 'We set this order up for you. Check it over below, then pay securely with any card — no account needed.'}
          </p>
        )}
        {!paid && !isCancelled && !payable && wholesale && (
          <p className="muted" style={{ margin: '.75rem auto 0', maxWidth: 560 }}>
            {order.payments.some((p) => p.status === 'PENDING') ? 'Your payment is still clearing; we will email the receipt the moment it does.' : 'This order is open for ordering changes until the final order cutoff. The invoice to pay comes once the catalog locks and shipping is set.'}
          </p>
        )}
        {!paid && !isCancelled && !payable && !wholesale && (
          <div style={{ background: '#fff3cd', border: '1px solid #f0d58c', borderRadius: 8, padding: '.75rem 1rem', margin: '1rem auto 0', maxWidth: 560, textAlign: 'left', fontSize: '.92rem' }}>
            <strong>Your payment is still processing.</strong> Some payments (payments under review) take a little while to clear. We’ll email you the moment it does, and nothing goes to print until then. <strong>Please don’t pay again</strong> — if the payment doesn’t clear, we’ll let you know.
          </div>
        )}
      </div>

      {payable && (
        <PayOrderCard
          number={order.number}
          viewToken={viewToken}
          totalCents={order.totalCents}
          onPaid={() => setTick((t) => t + 1)}
        />
      )}

      {!isCancelled && !feeOrder && (
        <div className="admin-card">
          <h3>Order status</h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', position: 'relative', marginTop: '1rem' }}>
            <div style={{
              position: 'absolute', top: 16, left: 20, right: 20, height: 2,
              background: 'var(--border)', zIndex: 0,
            }} />
            <div style={{
              position: 'absolute', top: 16, left: 20,
              width: `calc((100% - 40px) * ${currentIdx / (pipeline.length - 1)})`,
              height: 2, background: 'var(--brand)', zIndex: 1, transition: 'width .4s',
            }} />
            {pipeline.map((s, i) => (
              <div key={s} style={{ position: 'relative', zIndex: 2, textAlign: 'center', flex: 1 }}>
                <div style={{
                  width: 32, height: 32, borderRadius: '50%',
                  background: i <= currentIdx ? 'var(--brand)' : '#fff',
                  border: `2px solid ${i <= currentIdx ? 'var(--brand)' : 'var(--border)'}`,
                  color: i <= currentIdx ? '#fff' : 'var(--ink-muted)',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 700, fontSize: '.85rem',
                }}>{i + 1}</div>
                <div style={{ fontSize: '.75rem', marginTop: '.35rem', color: i <= currentIdx ? 'var(--ink)' : 'var(--ink-muted)' }}>
                  {s.replace(/_/g, ' ')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
        {feeOrder ? (
          <div className="admin-card" style={{ margin: 0 }}>
            <h4 style={{ marginTop: 0 }}>Billed to</h4>
            <div style={{ lineHeight: 1.5 }}><div>{(order.shippingAddress as { company?: string }).company ?? order.shippingAddress.firstName}</div><div className="muted">{order.email}</div></div>
          </div>
        ) : (
        <div className="admin-card" style={{ margin: 0 }}>
          <h4 style={{ marginTop: 0 }}>Shipping to</h4>
          <div style={{ lineHeight: 1.5 }}>
            <div>{order.shippingAddress.firstName} {order.shippingAddress.lastName}</div>
            <div>{order.shippingAddress.line1}</div>
            {order.shippingAddress.line2 && <div>{order.shippingAddress.line2}</div>}
            <div>{order.shippingAddress.city}, {order.shippingAddress.region} {order.shippingAddress.postalCode}</div>
            <div>{order.shippingAddress.country}</div>
          </div>
          {order.trackingNumber && (
            <div style={{ marginTop: '.75rem', paddingTop: '.75rem', borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: '.75rem', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 600 }}>Tracking</div>
              <div><code>{order.trackingNumber}</code></div>
              {order.shippingMethod && <div className="muted" style={{ fontSize: '.85rem' }}>{order.shippingMethod}</div>}
            </div>
          )}
        </div>
        )}

        <div className="admin-card" style={{ margin: 0 }}>
          <h4 style={{ marginTop: 0 }}>Payment</h4>
          {order.payments.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No payments recorded yet.</p>
          ) : (
            order.payments.map((p) => (
              <div key={p.id} style={{ paddingBottom: '.5rem', borderBottom: '1px solid var(--border)', marginBottom: '.5rem' }}>
                <div className="spread">
                  <span>{p.provider}</span>
                  <StatusBadge status={p.status} />
                </div>
                <div className="muted" style={{ fontSize: '.85rem' }}>
                  {formatMoney(p.amountCents)} · {new Date(p.createdAt).toLocaleString()}
                </div>
                {p.providerRef && (
                  <div className="muted" style={{ fontSize: '.75rem', wordBreak: 'break-all' }}>
                    Ref: <code>{p.providerRef}</code>
                  </div>
                )}
              </div>
            ))
          )}
          <div className="muted" style={{ fontSize: '.85rem' }}>
            Receipt emailed to <strong>{order.email}</strong>
          </div>
        </div>
      </div>

      <h3>Items</h3>
      <div className="admin-card">
        {order.items.map((i) => (
          <div key={i.id} style={{ display: 'flex', gap: '.75rem', padding: '.75rem 0', borderBottom: '1px solid var(--border)' }}>
            <div style={{ flex: 1 }}>
              <div className="spread"><span style={{ fontWeight: 600 }}>{i.name}</span><span>{formatMoney(i.totalCents)}</span></div>
              <div className="muted" style={{ fontSize: '.85rem' }}>
                {typeof i.options?.publisher === 'string' ? `${i.options.publisher} · ` : ''}{typeof i.options?.catalogKey === 'string' ? <code>{i.options.catalogKey}</code> : null} · Qty {i.quantity} × {formatMoney(i.unitPriceCents)}
              </div>
            </div>
          </div>
        ))}
        <div className="spread" style={{ padding: '.5rem 0' }}><span>Subtotal</span><span>{formatMoney(order.subtotalCents)}</span></div>
        {order.discountCents > 0 && (
          <div className="spread" style={{ padding: '.5rem 0' }}><span>Discount{order.couponCode ? ` (${order.couponCode})` : ''}</span><span>−{formatMoney(order.discountCents)}</span></div>
        )}
        {!feeOrder && <div className="spread" style={{ padding: '.5rem 0' }}>
          <span>Shipping{order.shippingMethod ? <span className="muted"> · {order.shippingMethod}</span> : null}</span>
          <span>{order.shippingCents === 0 && order.shippingMethod ? (wholesale ? 'Billed at cost when shipped' : 'Free') : formatMoney(order.shippingCents)}</span>
        </div>}
        {!feeOrder && <div className="spread" style={{ padding: '.5rem 0' }}><span>Tax</span><span>{formatMoney(order.taxCents)}</span></div>}
        <div className="spread" style={{ padding: '.75rem 0', borderTop: '1px solid var(--border)', fontWeight: 700, fontSize: '1.1rem' }}>
          <span>Total</span><span>{formatMoney(order.totalCents)}</span>
        </div>
      </div>

      {order.events && order.events.length > 0 && (
        <div className="admin-card">
          <h4 style={{ marginTop: 0 }}>Activity</h4>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {order.events
              .filter((e) => e.kind !== 'note' && e.kind !== 'email')
              .slice(0, 15)
              .map((e) => (
                <li key={e.id} style={{ display: 'flex', gap: '.75rem', padding: '.5rem 0', borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--muted)', fontSize: '.85rem', minWidth: 150 }}>
                    {new Date(e.createdAt).toLocaleString()}
                  </span>
                  <span style={{ fontSize: '.9rem' }}>{e.message}</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      {order.notes && (
        <div className="admin-card">
          <h4 style={{ marginTop: 0 }}>Order notes</h4>
          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{order.notes}</p>
        </div>
      )}

      {viewer === 'link' && !shopOrder && (
        <p className="muted" style={{ textAlign: 'center', marginTop: '1.5rem' }}>
          To see every order, sign in to the wholesale portal.
        </p>
      )}
      {shopOrder && (
        <p className="muted" style={{ textAlign: 'center', marginTop: '1.5rem' }}>
          Keep this page: the link in your receipt email opens it again. We email tracking when your order ships.
        </p>
      )}
      <div className="row" style={{ justifyContent: 'center', marginTop: '1.5rem', flexWrap: 'wrap' }}>
        {shopOrder ? <Link to="/shop" className="btn">Back to the shop</Link> : <Link to={`/retailer/orders/${encodeURIComponent(order.number)}`} className="btn">Open in the wholesale portal</Link>}
        <Link to="/" className="btn secondary">Comic Bistro home</Link>
      </div>
    </div>
  );
}
