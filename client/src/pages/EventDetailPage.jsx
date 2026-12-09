import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatLong } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, ChevronLeftIcon, FilmIcon, MapPinIcon, UsersIcon } from '../components/common/Icons';
import { ErrorState, PageLoader } from '../components/common/ui';
import { RsvpControls } from '../components/events/EventCard';

export default function EventDetailPage() {
  const { slug } = useParams();
  const q = useQuery({ queryKey: ['event', slug], queryFn: () => api.get(`/events/${slug}`) });
  const e = q.data?.data;
  useDocumentTitle(e?.title);
  if (q.isLoading) return <PageLoader />;
  if (q.isError) return <div className="container page"><ErrorState error={q.error} onRetry={q.refetch} /></div>;
  return (
    <div className="container page event-detail">
      <Link to="/events" className="back-link"><ChevronLeftIcon size={16} /> All events</Link>
      {e.bannerUrl && <img className="event-detail-banner" src={e.bannerUrl} alt="" referrerPolicy="no-referrer" />}
      <div className="event-detail-body">
        {e.badge && <span className="pill pill-accent">{e.badge}</span>}
        <h1>{e.title}</h1>
        <ul className="fact-list">
          <li><CalendarIcon size={16} /> {formatLong(e.startsAt, e.cinema?.timezone)}</li>
          <li><MapPinIcon size={16} /> {e.venue}{e.cinema ? ` · ${e.cinema.name}` : ''}</li>
          <li><UsersIcon size={16} /> {e.rsvpCount} of {e.capacity} spots taken · hosted by {e.host}</li>
          {e.movie && <li><FilmIcon size={16} /> Featuring <Link to={`/movies/${e.movie.slug}`}>{e.movie.title}</Link></li>}
        </ul>
        <p className="synopsis">{e.description}</p>
        {e.myRsvp && <p className="going">You're going with {e.myRsvp.partySize} {e.myRsvp.partySize === 1 ? 'guest' : 'guests'}.</p>}
        <RsvpControls event={e} />
      </div>
    </div>
  );
}
