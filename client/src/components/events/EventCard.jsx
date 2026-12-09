import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, errorMessage } from '../../lib/api';
import { formatLong } from '../../lib/format';
import { CalendarIcon, MapPinIcon, UsersIcon } from '../common/Icons';
import { Spinner, StatusPill } from '../common/ui';

export function RsvpControls({ event }) {
  const { user } = useAuth();
  const { notify } = useUI();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [party, setParty] = useState(event.myRsvp?.partySize || 1);
  const upcoming = new Date(event.startsAt) > new Date() && event.status === 'scheduled';

  const done = (msg) => () => {
    queryClient.invalidateQueries({ queryKey: ['events'] });
    queryClient.invalidateQueries({ queryKey: ['event'] });
    queryClient.invalidateQueries({ queryKey: ['my-rsvps'] });
    notify(msg);
  };
  const rsvp = useMutation({
    mutationFn: () => api.post(`/events/${event.id}/rsvp`, { partySize: Number(party) }),
    onSuccess: done(event.myRsvp ? 'Your RSVP was updated.' : `You're on the list for ${event.title}!`),
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });
  const cancel = useMutation({
    mutationFn: () => api.del(`/events/${event.id}/rsvp`),
    onSuccess: done('Your RSVP was cancelled.'),
    onError: (err) => notify(errorMessage(err), { type: 'error' }),
  });

  if (!upcoming) return <StatusPill status={event.status === 'cancelled' ? 'cancelled' : 'expired'} />;
  if (!user) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => navigate('/login', { state: { from: location } })}>
        Sign in to RSVP
      </button>
    );
  }
  const maxParty = Math.min(4, event.spotsLeft + (event.myRsvp?.partySize || 0));
  return (
    <div className="rsvp-controls">
      {maxParty > 0 && (
        <label>
          <span className="sr-only">Party size</span>
          <select value={party} onChange={(e) => setParty(e.target.value)}>
            {Array.from({ length: maxParty }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? 'guest' : 'guests'}</option>)}
          </select>
        </label>
      )}
      {maxParty > 0 && (
        <button type="button" className="btn btn-primary" disabled={rsvp.isPending} onClick={() => rsvp.mutate()}>
          {rsvp.isPending ? <Spinner size="sm" /> : event.myRsvp ? 'Update RSVP' : 'RSVP'}
        </button>
      )}
      {maxParty === 0 && !event.myRsvp && <span className="pill pill-cancelled">Fully booked</span>}
      {event.myRsvp && (
        <button type="button" className="btn btn-ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          Cancel RSVP
        </button>
      )}
    </div>
  );
}

function DateTile({ iso, timeZone }) {
  const d = new Date(iso);
  const part = (o) => new Intl.DateTimeFormat('en-US', { timeZone, ...o }).format(d);
  return (
    <span className="event-date-tile" aria-hidden="true">
      <small>{part({ month: 'short' })}</small>
      <strong>{part({ day: 'numeric' })}</strong>
      <small>{part({ weekday: 'short' })}</small>
    </span>
  );
}

export default function EventCard({ event }) {
  const pct = Math.min(100, Math.round((event.rsvpCount / event.capacity) * 100));
  return (
    <article className="event-card">
      <Link to={`/events/${event.slug}`} className="event-banner">
        {event.bannerUrl && <img src={event.bannerUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
        {event.badge && <span className="menu-ribbon">{event.badge}</span>}
        <DateTile iso={event.startsAt} timeZone={event.cinema?.timezone} />
      </Link>
      <div className="event-body">
        <h3><Link to={`/events/${event.slug}`}>{event.title}</Link></h3>
        <p className="muted"><CalendarIcon size={14} /> {formatLong(event.startsAt, event.cinema?.timezone)}</p>
        <p className="muted"><MapPinIcon size={14} /> {event.venue} · Hosted by {event.host}</p>
        <div className="capacity">
          <div className="capacity-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Capacity filled">
            <div style={{ width: `${pct}%` }} />
          </div>
          <span className="muted"><UsersIcon size={14} /> {event.rsvpCount}/{event.capacity} going · {event.spotsLeft} left</span>
        </div>
        {event.myRsvp && <p className="going">You're going with {event.myRsvp.partySize} {event.myRsvp.partySize === 1 ? 'guest' : 'guests'}.</p>}
        <RsvpControls event={event} />
      </div>
    </article>
  );
}
