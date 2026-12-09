import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatLong, money } from '../lib/format';
import { useCountdown, useDocumentTitle } from '../lib/hooks';
import { ClockIcon, LockIcon, MinusIcon, PlusIcon, PopcornIcon } from '../components/common/Icons';
import { Alert, EmptyState, ErrorState, Field, PageLoader, Spinner } from '../components/common/ui';

// Card brands offered at checkout. Each maps to a token for the configured payment provider.
const PAYMENT_METHODS = [
  { token: 'tok_visa', label: 'Visa', note: 'Credit or debit' },
  { token: 'tok_mastercard', label: 'Mastercard', note: 'Credit or debit' },
  { token: 'tok_amex', label: 'American Express', note: 'Credit' },
];

function HoldTimer({ expiresAt, onExpire }) {
  const left = useCountdown(expiresAt);
  useEffect(() => {
    if (left === 0) onExpire();
  }, [left, onExpire]);
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');
  return (
    <div className={`hold-timer ${left < 60 ? 'urgent' : ''}`} role="timer" aria-live={left < 60 ? 'assertive' : 'off'}>
      <ClockIcon size={16} /> Seats held for <strong>{mm}:{ss}</strong>
    </div>
  );
}

function Concessions({ booking, onChange, busy }) {
  const menu = useQuery({ queryKey: ['concessions'], queryFn: () => api.get('/concessions'), staleTime: 300_000 });
  const qty = useMemo(() => Object.fromEntries(booking.concessions.map((c) => [c.concessionId, c.quantity])), [booking.concessions]);
  const set = (id, n) => {
    const next = { ...qty, [id]: Math.max(0, Math.min(20, n)) };
    onChange(Object.entries(next).filter(([, q]) => q > 0).map(([concessionId, quantity]) => ({ concessionId, quantity })));
  };
  if (menu.isLoading) return <Spinner />;
  if (menu.isError) return <ErrorState error={menu.error} onRetry={menu.refetch} />;
  return (
    <ul className="addon-list">
      {menu.data.data.map((c) => (
        <li key={c.id} className="addon">
          {c.imageUrl && <img src={c.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
          <div className="addon-info">
            <strong>{c.name}</strong>
            <span className="muted">{c.category}{c.badge ? ` · ${c.badge}` : ''}</span>
            <span>{money(c.priceCents)}</span>
          </div>
          <div className="stepper" role="group" aria-label={`${c.name} quantity`}>
            <button type="button" onClick={() => set(c.id, (qty[c.id] || 0) - 1)} disabled={busy || !qty[c.id]} aria-label={`One less ${c.name}`}><MinusIcon size={14} /></button>
            <span aria-live="polite">{qty[c.id] || 0}</span>
            <button type="button" onClick={() => set(c.id, (qty[c.id] || 0) + 1)} disabled={busy || (qty[c.id] || 0) >= 20} aria-label={`One more ${c.name}`}><PlusIcon size={14} /></button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function CheckoutPage() {
  useDocumentTitle('Checkout');
  const { bookingId } = useParams();
  const { user } = useAuth();
  const { notify, tray, clearTray } = useUI();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [expired, setExpired] = useState(false);
  const [contactEdits, setContact] = useState(null);
  const [paymentToken, setPaymentToken] = useState('tok_visa');
  const [errors, setErrors] = useState({});

  const menu = useQuery({ queryKey: ['concessions'], queryFn: () => api.get('/concessions'), staleTime: 300_000 });
  // Only offer tray items that are still on the menu.
  const trayItems = Object.entries(tray)
    .filter(([id]) => menu.data?.data.some((c) => c.id === id && c.isAvailable !== false))
    .slice(0, 20)
    .map(([concessionId, quantity]) => ({ concessionId, quantity }));
  const trayCount = trayItems.reduce((n, i) => n + i.quantity, 0);
  const booking = useQuery({ queryKey: ['booking', bookingId], queryFn: () => api.get(`/bookings/${bookingId}`) });
  const b = booking.data?.data;

  // Prefill contact details from the booking/account until the customer edits them.
  const contact = contactEdits ?? (b ? { name: b.contact.name || user?.fullName || '', email: b.contact.email || user?.email || '', phone: b.contact.phone || '' } : null);

  const setBooking = (res) => queryClient.setQueryData(['booking', bookingId], res);

  const updateConcessions = useMutation({
    mutationFn: (items) => api.put(`/bookings/${bookingId}/concessions`, { items }),
    onSuccess: setBooking,
    onError: (err) => {
      if (err.code === 'HOLD_EXPIRED') setExpired(true);
      notify(errorMessage(err), { type: 'error' });
    },
  });

  const pay = useMutation({
    mutationFn: () => api.post(`/bookings/${bookingId}/checkout`, { contact: { ...contact, phone: contact.phone || undefined }, paymentToken }),
    onSuccess: (res) => {
      setBooking(res);
      queryClient.invalidateQueries({ queryKey: ['account-bookings'] });
      notify(`Booking ${res.data.reference} confirmed. Enjoy the show!`, { title: 'You’re all set' });
      navigate(`/bookings/${bookingId}`, { replace: true });
    },
    onError: (err) => {
      if (err.code === 'HOLD_EXPIRED') setExpired(true);
      setErrors(err instanceof ApiError ? { ...err.fieldErrors, _form: err.message } : { _form: errorMessage(err) });
    },
  });

  const release = useMutation({
    mutationFn: () => api.del(`/bookings/${bookingId}/hold`),
    onSuccess: () => navigate(`/book/${b.showtime.id}`, { replace: true }),
  });

  if (booking.isLoading) return <PageLoader />;
  if (booking.isError) return <div className="container page"><ErrorState error={booking.error} onRetry={booking.refetch} /></div>;
  if (b.status === 'confirmed' || b.status === 'cancelled') return <Navigate to={`/bookings/${b.id}`} replace />;

  const st = b.showtime;
  const isExpired = expired || b.status === 'expired';
  if (isExpired) {
    return (
      <div className="container page">
        <EmptyState icon={ClockIcon} title="Your seat hold expired" action={<Link className="btn btn-primary" to={`/book/${st.id}`}>Choose seats again</Link>}>
          To keep things fair, seats are only held for a few minutes. They may still be available.
        </EmptyState>
      </div>
    );
  }

  const busy = updateConcessions.isPending || pay.isPending;
  return (
    <div className="container page checkout-page">
      <header className="page-header row">
        <div>
          <h1>Checkout</h1>
          <p className="muted">{st.movie.title} · {formatLong(st.startsAt, st.cinema.timezone)} · {st.cinema.name}, {st.auditorium.name}</p>
        </div>
        <HoldTimer expiresAt={b.holdExpiresAt} onExpire={() => setExpired(true)} />
      </header>

      <div className="booking-layout">
        <div className="checkout-steps">
          <section className="card">
            <h2>1 · Add snacks <span className="muted">(optional)</span></h2>
            <p className="muted">Pre-order and skip the queue. Your order will be ready at the express counter.</p>
            {trayItems.length > 0 && b.concessions.length === 0 && (
              <div className="tray-offer">
                <PopcornIcon size={20} />
                <span>
                  You have <strong>{trayCount} {trayCount === 1 ? 'item' : 'items'}</strong> waiting in your snack tray.
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={() =>
                    updateConcessions.mutate(
                      trayItems,
                      { onSuccess: () => { clearTray(); notify('Snack tray added to your order.'); } },
                    )
                  }
                >
                  Add my tray
                </button>
                <button type="button" className="link-btn" onClick={clearTray}>
                  Discard
                </button>
              </div>
            )}
            <Concessions booking={b} busy={busy} onChange={(items) => updateConcessions.mutate(items)} />
          </section>

          <form
            id="checkout-form"
            className="card"
            onSubmit={(e) => {
              e.preventDefault();
              setErrors({});
              pay.mutate();
            }}
          >
            <h2>2 · Contact details</h2>
            <p className="muted">We’ll send your tickets and any updates about this showtime here.</p>
            {contact && (
              <div className="form-grid">
                <Field label="Full name" error={errors['contact.name']}>
                  {(p) => <input {...p} autoComplete="name" required maxLength={80} value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />}
                </Field>
                <Field label="Email" error={errors['contact.email']}>
                  {(p) => <input {...p} type="email" autoComplete="email" required maxLength={254} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />}
                </Field>
                <Field label="Phone (optional)" error={errors['contact.phone']}>
                  {(p) => <input {...p} type="tel" autoComplete="tel" maxLength={20} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />}
                </Field>
              </div>
            )}

            <h2>3 · Payment</h2>
            <fieldset className="pay-options">
              <legend className="sr-only">Payment method</legend>
              {PAYMENT_METHODS.map((c) => (
                <label key={c.token} className={paymentToken === c.token ? 'checked' : ''}>
                  <input type="radio" name="payment" value={c.token} checked={paymentToken === c.token} onChange={() => setPaymentToken(c.token)} />
                  <span>{c.label}</span>
                  <small className="muted">{c.note}</small>
                </label>
              ))}
            </fieldset>
            <p className="pay-note">
              <LockIcon size={13} /> Payments are processed in sandbox mode. You won’t be charged.
            </p>
            {errors._form && <Alert type="error">{errors._form}</Alert>}
          </form>
        </div>

        <aside className="order-panel" aria-label="Order summary">
          <h2>Order summary</h2>
          <ul className="line-items">
            {b.seats.map((s) => (
              <li key={s.id}><span>Seat {s.label} <small className="muted">{s.type}</small></span><span>{money(s.priceCents, b.amounts.currency)}</span></li>
            ))}
            {b.concessions.map((c) => (
              <li key={c.concessionId}><span>{c.quantity}× {c.name}</span><span>{money(c.quantity * c.unitPriceCents, b.amounts.currency)}</span></li>
            ))}
          </ul>
          <dl className="totals">
            <div><dt>Tickets</dt><dd>{money(b.amounts.ticketsCents, b.amounts.currency)}</dd></div>
            {b.amounts.concessionsCents > 0 && <div><dt>Snacks</dt><dd>{money(b.amounts.concessionsCents, b.amounts.currency)}</dd></div>}
            <div><dt>Booking fee</dt><dd>{money(b.amounts.feesCents, b.amounts.currency)}</dd></div>
            <div className="grand"><dt>Total</dt><dd>{updateConcessions.isPending ? <Spinner size="sm" /> : money(b.amounts.totalCents, b.amounts.currency)}</dd></div>
          </dl>
          <button type="submit" form="checkout-form" className="btn btn-glow btn-block btn-lg" disabled={busy || !contact}>
            {pay.isPending ? <Spinner size="sm" /> : `Pay ${money(b.amounts.totalCents, b.amounts.currency)}`}
          </button>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => release.mutate()} disabled={release.isPending || busy}>
            Change seats
          </button>
          <p className="fine-print">Free cancellation until {formatLong(b.cancellation.deadline, st.cinema.timezone)}. Booking fees are non-refundable.</p>
        </aside>
      </div>
    </div>
  );
}
