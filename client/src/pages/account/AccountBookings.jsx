import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatLong, money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { TicketIcon } from '../../components/common/Icons';
import { EmptyState, ErrorState, PageLoader, StatusPill } from '../../components/common/ui';

export default function AccountBookings() {
  useDocumentTitle('My bookings');
  const [scope, setScope] = useState('upcoming');
  const q = useQuery({ queryKey: ['account-bookings', scope], queryFn: () => api.get('/account/bookings', { scope }) });
  return (
    <section>
      <div className="segmented" role="group" aria-label="Which bookings">
        <button type="button" aria-pressed={scope === 'upcoming'} onClick={() => setScope('upcoming')}>Upcoming</button>
        <button type="button" aria-pressed={scope === 'past'} onClick={() => setScope('past')}>Past & cancelled</button>
      </div>
      {q.isLoading ? <PageLoader /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data.data.length === 0 ? (
        <EmptyState icon={TicketIcon} title={scope === 'upcoming' ? 'No upcoming bookings' : 'No past bookings'} action={<Link to="/showtimes" className="btn btn-primary">Find a showtime</Link>} />
      ) : (
        <ul className="booking-list">
          {q.data.data.map((b) => (
            <li key={b.id}>
              <Link to={b.status === 'held' ? `/checkout/${b.id}` : `/bookings/${b.id}`} className="booking-row">
                {b.showtime.movie.posterUrl && <img src={b.showtime.movie.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                <div>
                  <strong>{b.showtime.movie.title}</strong>
                  <span className="muted">{formatLong(b.showtime.startsAt, b.showtime.cinema.timezone)}</span>
                  <span className="muted">{b.showtime.cinema.name} · {b.showtime.auditorium.name} · Seats {b.seats.map((s) => s.label).join(', ')}</span>
                </div>
                <div className="booking-row-end">
                  <StatusPill status={b.status} />
                  <span>{money(b.amounts.totalCents, b.amounts.currency)}</span>
                  <span className="muted small">{b.reference}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
