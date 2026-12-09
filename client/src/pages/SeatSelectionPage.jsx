import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { api, errorMessage } from '../lib/api';
import { formatLong, money, runtime, SEAT_TYPE_LABELS } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { ChevronLeftIcon, InfoIcon, MapPinIcon, RefreshIcon } from '../components/common/Icons';
import { Alert, EmptyState, ErrorState, PageLoader, Spinner } from '../components/common/ui';
import SeatMap from '../components/booking/SeatMap';

const SELECTION_KEY = 'pp_pending_seats';

export default function SeatSelectionPage() {
  const { showtimeId } = useParams();
  const { user } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(() => new Set());
  const [initialised, setInitialised] = useState(false);

  const showtime = useQuery({ queryKey: ['showtime', showtimeId], queryFn: () => api.get(`/showtimes/${showtimeId}`) });
  const seats = useQuery({
    queryKey: ['seats', showtimeId],
    queryFn: () => api.get(`/showtimes/${showtimeId}/seats`),
    refetchInterval: 10_000, // live availability
    refetchOnWindowFocus: true,
  });
  const st = showtime.data?.data;
  useDocumentTitle(st ? `Seats · ${st.movie.title}` : 'Choose seats');

  // Restore a selection made before signing in, or seats this user already holds.
  useEffect(() => {
    if (initialised || !seats.data) return;
    const restored = new Set();
    try {
      const saved = JSON.parse(sessionStorage.getItem(SELECTION_KEY) || 'null');
      if (saved?.showtimeId === showtimeId) saved.seatIds.forEach((id) => restored.add(id));
    } catch {
      /* ignore malformed storage */
    }
    for (const s of seats.data.data.seats) if (s.status === 'held_by_you') restored.add(s.id);
    const free = new Set(seats.data.data.seats.filter((s) => s.status !== 'taken').map((s) => s.id));
    setSelected(new Set([...restored].filter((id) => free.has(id))));
    setInitialised(true);
  }, [seats.data, initialised, showtimeId]);

  // If somebody else grabs a seat we had selected, drop it and say so.
  useEffect(() => {
    if (!seats.data || !initialised) return;
    const taken = new Set(seats.data.data.seats.filter((s) => s.status === 'taken').map((s) => s.id));
    const lost = [...selected].filter((id) => taken.has(id));
    if (lost.length) {
      setSelected((prev) => new Set([...prev].filter((id) => !taken.has(id))));
      notify('A seat you picked was just booked by someone else.', { type: 'info' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seats.data]);

  const seatById = useMemo(() => new Map((seats.data?.data.seats || []).map((s) => [s.id, s])), [seats.data]);
  const chosen = [...selected].map((id) => seatById.get(id)).filter(Boolean).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const ticketsCents = chosen.reduce((sum, s) => sum + (st?.prices[s.type] ?? 0), 0);
  const feesCents = chosen.length * (st?.feeCentsPerTicket ?? 0);

  const hold = useMutation({
    mutationFn: () => api.post('/bookings', { showtimeId, seatIds: [...selected] }),
    onSuccess: (res) => {
      sessionStorage.removeItem(SELECTION_KEY);
      queryClient.invalidateQueries({ queryKey: ['seats', showtimeId] });
      navigate(`/checkout/${res.data.id}`);
    },
    onError: (err) => {
      if (err.code === 'SEATS_UNAVAILABLE') {
        const gone = new Set(err.details?.seatIds || []);
        setSelected((prev) => new Set([...prev].filter((id) => !gone.has(id))));
        seats.refetch();
      }
      notify(errorMessage(err), { type: 'error' });
    },
  });

  const toggle = (seat) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size >= (st?.maxSeatsPerBooking ?? 10)) {
        notify(`You can book up to ${st?.maxSeatsPerBooking ?? 10} seats in one order.`, { type: 'info' });
      } else next.add(seat.id);
      return next;
    });
  };

  const proceed = () => {
    if (!user) {
      sessionStorage.setItem(SELECTION_KEY, JSON.stringify({ showtimeId, seatIds: [...selected] }));
      notify('Sign in to reserve your seats. We’ve saved your selection.', { type: 'info' });
      navigate('/login', { state: { from: location } });
      return;
    }
    hold.mutate();
  };

  if (showtime.isLoading || seats.isLoading) return <PageLoader label="Loading the auditorium…" />;
  if (showtime.isError) return <div className="container page"><ErrorState error={showtime.error} /></div>;
  if (seats.isError) return <div className="container page"><ErrorState error={seats.error} onRetry={seats.refetch} /></div>;

  const tz = st.cinema.timezone;
  const types = [...new Set(seats.data.data.seats.map((s) => s.type))];
  const available = seats.data.data.seats.filter((s) => s.status !== 'taken').length;

  return (
    <div className="container page booking-page">
      <Link to={`/movies/${st.movie.slug}#showtimes`} className="back-link">
        <ChevronLeftIcon size={16} /> {st.movie.title}
      </Link>
      <header className="booking-header">
        {st.movie.posterUrl && <div className="booking-header-glow" style={{ backgroundImage: `url("${encodeURI(st.movie.posterUrl)}")` }} aria-hidden="true" />}
        {st.movie.posterUrl && <img src={st.movie.posterUrl} alt="" className="booking-poster" referrerPolicy="no-referrer" />}
        <div>
          <span className="section-eyebrow">Reserve auditorium seats</span>
          <h1>{st.movie.title}</h1>
          <div className="booking-badges">
            <span className="badge-rating">{st.movie.ageRating}</span>
            <span className="format-badge">{st.format}</span>
            <span className="badge-plain">{runtime(st.movie.runtimeMinutes)}</span>
            <span className="badge-plain">{st.language}{st.subtitles ? ` · ${st.subtitles} subtitles` : ''}</span>
          </div>
          <p className="booking-when"><strong>{formatLong(st.startsAt, tz)}</strong></p>
          <p className="muted"><MapPinIcon size={14} /> {st.cinema.name} · {st.auditorium.name}</p>
        </div>
      </header>

      {!st.bookable ? (
        <EmptyState title={st.status === 'cancelled' ? 'This showtime was cancelled' : 'Online sales have closed'}>
          <Link to={`/movies/${st.movie.slug}#showtimes`}>See other showtimes</Link>
        </EmptyState>
      ) : (
        <div className="booking-layout">
          <section aria-labelledby="seat-title" className="seat-stage">
            <div className="seat-toolbar">
              <h2 id="seat-title">Choose your seats</h2>
              <span className="muted">{available} of {seats.data.data.seats.length} available</span>
              <button type="button" className="icon-btn" onClick={() => seats.refetch()} aria-label="Refresh availability" title="Refresh availability">
                {seats.isFetching ? <Spinner size="sm" /> : <RefreshIcon size={16} />}
              </button>
            </div>
            <SeatMap
              seats={seats.data.data.seats.map((s) => (s.status === 'held_by_you' ? { ...s, status: 'available' } : s))}
              gridCols={seats.data.data.gridCols}
              selected={selected}
              onToggle={toggle}
              screenLabel={st.format}
              renderLabel={(s) => money(st.prices[s.type], st.currency)}
            />
            <ul className="seat-legend">
              {types.map((t) => (
                <li key={t} className="tier-card">
                  <span className={`seat seat-${t} seat-free legend-swatch`} />
                  <span>
                    {SEAT_TYPE_LABELS[t]}
                    <strong>{money(st.prices[t], st.currency)}</strong>
                  </span>
                </li>
              ))}
              <li><span className="seat seat-standard seat-selected legend-swatch" /> Your selection</li>
              <li><span className="seat seat-standard seat-taken legend-swatch" /> Unavailable</li>
            </ul>
          </section>

          <aside className="order-panel" aria-label="Your selection">
            <div className="order-panel-head">
              <h2>Your tickets</h2>
              <span className="pill">{chosen.length}/{st.maxSeatsPerBooking}</span>
            </div>
            {chosen.length === 0 ? (
              <p className="muted">Tap seats on the map to select them. You can book up to {st.maxSeatsPerBooking} seats.</p>
            ) : (
              <ul className="line-items">
                {chosen.map((s) => (
                  <li key={s.id}>
                    <span>Seat {s.label} <small className="muted">{SEAT_TYPE_LABELS[s.type]}</small></span>
                    <span>{money(st.prices[s.type], st.currency)}</span>
                    <button type="button" className="link-btn" onClick={() => toggle(s)} aria-label={`Remove seat ${s.label}`}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
            <dl className="totals">
              <div><dt>Tickets</dt><dd>{money(ticketsCents, st.currency)}</dd></div>
              <div><dt>Booking fee</dt><dd>{money(feesCents, st.currency)}</dd></div>
              <div className="grand"><dt>Total</dt><dd>{money(ticketsCents + feesCents, st.currency)}</dd></div>
            </dl>
            <button type="button" className="btn btn-glow btn-block btn-lg" disabled={!chosen.length || hold.isPending} onClick={proceed}>
              {hold.isPending ? <Spinner size="sm" /> : user ? `Reserve ${chosen.length || ''} seat${chosen.length === 1 ? '' : 's'}` : 'Sign in to continue'}
            </button>
            <Alert type="info">
              <InfoIcon size={14} /> Seats are held for you for a few minutes while you check out. Snacks can be added on the next step.
            </Alert>
          </aside>
        </div>
      )}
    </div>
  );
}
