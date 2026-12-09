import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime, formatLong, money } from '../../lib/format';
import { useDebounced, useDocumentTitle } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { Alert, EmptyState, ErrorState, Field, Modal, PageLoader, Pagination, Spinner, StatusPill } from '../../components/common/ui';
import AdminHeader from '../../components/admin/AdminHeader';
import { SearchIcon, TicketIcon } from '../../components/common/Icons';

function BookingDetail({ id, onClose }) {
  const { isAdmin } = useAuth();
  const { notify } = useUI();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const q = useQuery({ queryKey: ['admin', 'booking', id], queryFn: () => api.get(`/admin/bookings/${id}`).then((r) => r.data) });
  const cancel = useMutation({
    mutationFn: () => api.post(`/admin/bookings/${id}/cancel`, { reason: reason.trim() }),
    onSuccess: () => {
      notify('Booking cancelled and fully refunded. The customer has been emailed.');
      qc.invalidateQueries({ queryKey: ['admin'] });
      setConfirming(false);
    },
  });

  const b = q.data;
  return (
    <Modal title={b ? `Booking ${b.reference}` : 'Booking'} onClose={onClose} size="lg">
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} /> : (
        <div className="detail-grid">
          <dl className="kv">
            <dt>Status</dt><dd><StatusPill status={b.status} />{b.checkedInAt && <span className="tag tag-ok">Checked in {formatDateTime(b.checkedInAt, b.showtime.cinema.timezone)}</span>}</dd>
            <dt>Movie</dt><dd>{b.showtime.movie.title}</dd>
            <dt>Showtime</dt><dd>{formatLong(b.showtime.startsAt, b.showtime.cinema.timezone)}</dd>
            <dt>Venue</dt><dd>{b.showtime.cinema.name} · {b.showtime.auditorium.name} ({b.showtime.format})</dd>
            <dt>Seats</dt><dd>{b.seats.map((s) => `${s.label} (${money(s.priceCents, b.amounts.currency)})`).join(', ')}</dd>
            {b.concessions.length > 0 && (<><dt>Concessions</dt><dd>{b.concessions.map((c) => `${c.quantity}× ${c.name}`).join(', ')}</dd></>)}
            <dt>Contact</dt><dd>{b.contact.name || '—'} · {b.contact.email || '—'}{b.contact.phone ? ` · ${b.contact.phone}` : ''}</dd>
            {b.customer && (<><dt>Account</dt><dd>{b.customer.name} · {b.customer.email}</dd></>)}
            <dt>Total</dt><dd>{money(b.amounts.totalCents, b.amounts.currency)}{b.amounts.refundedCents > 0 && <span className="muted"> · refunded {money(b.amounts.refundedCents, b.amounts.currency)}</span>}</dd>
            {b.cancellationReason && (<><dt>Cancellation</dt><dd>{b.cancellationReason}</dd></>)}
          </dl>
          {b.payments.length > 0 && (
            <div>
              <h3 className="panel-title">Payments</h3>
              <table className="data-table compact">
                <thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col" className="num">Amount</th></tr></thead>
                <tbody>
                  {b.payments.map((p, i) => (
                    <tr key={i}>
                      <td>{formatDateTime(p.createdAt, b.showtime.cinema.timezone)}</td>
                      <td>{p.kind}</td>
                      <td>{p.status}{p.failureReason ? ` (${p.failureReason})` : ''}</td>
                      <td className="num">{money(p.amountCents, b.amounts.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {isAdmin && b.status === 'confirmed' && (
            <div className="danger-zone">
              {!confirming ? (
                <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>Cancel with full refund</button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); cancel.mutate(); }}>
                  <Field label="Reason (sent to the customer)" error={cancel.error?.fieldErrors?.reason}>
                    {(a) => <input {...a} className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required minLength={3} />}
                  </Field>
                  {cancel.isError && !cancel.error?.fieldErrors?.reason && <Alert type="error">{errorMessage(cancel.error)}</Alert>}
                  <div className="row-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>Keep booking</button>
                    <button type="submit" className="btn btn-danger" disabled={cancel.isPending || reason.trim().length < 3}>
                      {cancel.isPending ? <Spinner size="sm" /> : 'Cancel and refund'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function AdminBookings() {
  useDocumentTitle('Bookings · Back office');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);
  const search = useDebounced(q.trim(), 300);

  const list = useQuery({
    queryKey: ['admin', 'bookings', { search, status, page }],
    queryFn: () => api.get('/admin/bookings', { q: search, status, page }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <AdminHeader title="Bookings" subtitle="Search by reference, customer name or email." />
      <div className="toolbar">
        <label className="search-input">
          <SearchIcon size={18} />
          <span className="sr-only">Search bookings</span>
          <input className="input" type="search" value={q} placeholder="PP-… / name / email" onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All (except expired)</option>
            <option value="confirmed">Confirmed</option>
            <option value="held">Awaiting payment</option>
            <option value="cancelled">Cancelled</option>
            <option value="expired">Expired</option>
          </select>
        </label>
      </div>

      {list.isLoading ? <PageLoader /> : list.isError ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.data.data.length === 0 ? (
        <EmptyState icon={TicketIcon} title="No bookings match" />
      ) : (
        <>
          <p className="muted small">{list.data.meta.total.toLocaleString()} bookings</p>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Reference</th><th scope="col">Customer</th><th scope="col">Showtime</th>
                  <th scope="col" className="num">Seats</th><th scope="col" className="num">Total</th><th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((b) => (
                  <tr key={b.id}>
                    <td><button type="button" className="link-btn mono" onClick={() => setOpenId(b.id)}>{b.reference}</button></td>
                    <td>{b.contactName || '—'}<div className="muted small">{b.contactEmail}</div></td>
                    <td>{b.showtime.movieTitle}<div className="muted small">{formatDateTime(b.showtime.startsAt, b.showtime.timezone)} · {b.showtime.cinemaName}</div></td>
                    <td className="num">{b.seatCount}</td>
                    <td className="num">{money(b.totalCents, b.currency)}{b.refundedCents > 0 && <div className="muted small">−{money(b.refundedCents, b.currency)}</div>}</td>
                    <td><StatusPill status={b.status} />{b.checkedInAt && <span className="tag tag-ok">In</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data.meta.totalPages} onChange={setPage} />
        </>
      )}
      {openId && <BookingDetail id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
