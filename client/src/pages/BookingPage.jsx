import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUI } from '../context/UIContext';
import { api, apiUrl, errorMessage } from '../lib/api';
import { formatDateTime, formatLong, money, SEAT_TYPE_LABELS } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, CheckIcon, ChevronLeftIcon, MapPinIcon, PrinterIcon } from '../components/common/Icons';
import { Alert, ConfirmDialog, ErrorState, PageLoader, StatusPill } from '../components/common/ui';
import TicketQr from '../components/booking/TicketQr';

export default function BookingPage() {
  const { bookingId } = useParams();
  const { notify } = useUI();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const booking = useQuery({ queryKey: ['booking', bookingId], queryFn: () => api.get(`/bookings/${bookingId}`) });
  const b = booking.data?.data;
  useDocumentTitle(b ? `Booking ${b.reference}` : 'Booking');

  const cancel = useMutation({
    mutationFn: () => api.post(`/bookings/${bookingId}/cancel`, {}),
    onSuccess: (res) => {
      queryClient.setQueryData(['booking', bookingId], res);
      queryClient.invalidateQueries({ queryKey: ['account-bookings'] });
      setConfirming(false);
      notify(`Booking cancelled. ${money(res.data.amounts.refundedCents, res.data.amounts.currency)} will be refunded to your card.`);
    },
    onError: (err) => {
      setConfirming(false);
      notify(errorMessage(err), { type: 'error' });
    },
  });

  if (booking.isLoading) return <PageLoader />;
  if (booking.isError) return <div className="container page"><ErrorState error={booking.error} onRetry={booking.refetch} /></div>;

  const st = b.showtime;
  const tz = st.cinema.timezone;
  const cur = b.amounts.currency;

  return (
    <div className="container page booking-detail">
      <Link to="/account/bookings" className="back-link no-print"><ChevronLeftIcon size={16} /> My bookings</Link>
      {b.status === 'confirmed' && !b.checkedInAt && (
        <Alert type="success"><CheckIcon size={16} /> Booking confirmed. A confirmation email is on its way to {b.contact.email}.</Alert>
      )}
      {b.status === 'held' && (
        <Alert type="info">This booking is awaiting payment. <Link to={`/checkout/${b.id}`}>Complete checkout</Link></Alert>
      )}
      {b.status === 'cancelled' && (
        <Alert type="error">This booking was cancelled{b.cancellationReason ? ` (${b.cancellationReason})` : ''}. {b.amounts.refundedCents > 0 && `${money(b.amounts.refundedCents, cur)} was refunded.`}</Alert>
      )}

      <article className={`ticket ${b.status !== 'confirmed' ? 'ticket-void' : ''}`}>
        <div className="ticket-main">
          <div className="ticket-top">
            <span className="eyebrow">PopcornPulse admission</span>
            <StatusPill status={b.status} />
          </div>
          <h1>{st.movie.title}</h1>
          <p className="muted">{st.format} · {st.movie.ageRating} · {st.language}</p>
          <dl className="ticket-facts">
            <div><dt>Date & time</dt><dd>{formatLong(st.startsAt, tz)}</dd></div>
            <div><dt>Cinema</dt><dd>{st.cinema.name}</dd></div>
            <div><dt>Screen</dt><dd>{st.auditorium.name}</dd></div>
            <div><dt>Seats</dt><dd className="seat-list">{b.seats.map((s) => <span key={s.id} title={SEAT_TYPE_LABELS[s.type]}>{s.label}</span>)}</dd></div>
          </dl>
          <p className="muted address"><MapPinIcon size={14} /> {st.cinema.addressLine}, {st.cinema.city}</p>
        </div>
        <div className="ticket-stub">
          {b.ticketCode ? <TicketQr code={b.ticketCode} /> : <div className="ticket-qr placeholder" />}
          <span className="ticket-ref">{b.reference}</span>
          {b.checkedInAt && <span className="pill pill-confirmed">Admitted {formatDateTime(b.checkedInAt, tz)}</span>}
        </div>
      </article>

      <div className="booking-columns">
        <section className="card">
          <h2>Receipt</h2>
          <ul className="line-items">
            {b.seats.map((s) => <li key={s.id}><span>Seat {s.label} · {SEAT_TYPE_LABELS[s.type]}</span><span>{money(s.priceCents, cur)}</span></li>)}
            {b.concessions.map((c) => <li key={c.concessionId}><span>{c.quantity}× {c.name}</span><span>{money(c.quantity * c.unitPriceCents, cur)}</span></li>)}
          </ul>
          <dl className="totals">
            <div><dt>Booking fee</dt><dd>{money(b.amounts.feesCents, cur)}</dd></div>
            <div className="grand"><dt>Total paid</dt><dd>{money(b.amounts.totalCents, cur)}</dd></div>
            {b.amounts.refundedCents > 0 && <div><dt>Refunded</dt><dd>−{money(b.amounts.refundedCents, cur)}</dd></div>}
          </dl>
          {b.concessions.length > 0 && <p className="muted">Collect your snacks at the express counter with your booking reference.</p>}
        </section>

        <section className="card no-print">
          <h2>Manage</h2>
          {b.status === 'confirmed' && (
            <div className="stack">
              <a className="btn btn-secondary" href={apiUrl(`/bookings/${b.id}/calendar.ics`)} download>
                <CalendarIcon size={16} /> Add to calendar
              </a>
              <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                <PrinterIcon size={16} /> Print tickets
              </button>
              {b.cancellation.allowed ? (
                <button type="button" className="btn btn-danger-outline" onClick={() => setConfirming(true)}>Cancel booking</button>
              ) : (
                !b.checkedInAt && <p className="muted">Online cancellation closed at {formatDateTime(b.cancellation.deadline, tz)}.</p>
              )}
            </div>
          )}
          <p className="muted small">Booked {formatDateTime(b.createdAt, tz)}. Need help? Quote reference <strong>{b.reference}</strong>.</p>
        </section>
      </div>

      {confirming && (
        <ConfirmDialog title="Cancel this booking?" confirmLabel="Cancel booking" danger busy={cancel.isPending} onConfirm={() => cancel.mutate()} onClose={() => setConfirming(false)}>
          <p>Your seats will be released and <strong>{money(b.cancellation.refundCents, cur)}</strong> refunded to your original payment method. The booking fee of {money(b.amounts.feesCents, cur)} is non-refundable.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
