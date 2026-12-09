import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { runtime } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, TicketIcon } from '../components/common/Icons';
import { EmptyState, ErrorState, PageHero, PageLoader, Spinner } from '../components/common/ui';
import DateTabs from '../components/showtimes/DateTabs';
import ShowtimeChips from '../components/showtimes/ShowtimeChips';

export default function ShowtimesPage() {
  useDocumentTitle('Showtimes');
  const [cinema, setCinema] = useState('');
  const [format, setFormat] = useState('');
  const [date, setDate] = useState(null);

  const cinemas = useQuery({ queryKey: ['cinemas'], queryFn: () => api.get('/cinemas'), staleTime: 300_000 });
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta'), staleTime: Infinity });
  const dates = useQuery({ queryKey: ['showtime-dates', cinema], queryFn: () => api.get('/showtimes/dates', { cinema }) });
  const active = date && dates.data?.data.includes(date) ? date : dates.data?.data[0];
  const showtimes = useQuery({
    queryKey: ['showtimes', { date: active, cinema, format }],
    queryFn: () => api.get('/showtimes', { date: active, cinema, format }),
    enabled: Boolean(active),
    refetchInterval: 60_000,
  });

  const tz = cinemas.data?.data.find((c) => c.slug === cinema)?.timezone || cinemas.data?.data[0]?.timezone;
  const byMovie = new Map();
  for (const st of showtimes.data?.data || []) {
    if (!byMovie.has(st.movie.id)) byMovie.set(st.movie.id, { movie: st.movie, items: [] });
    byMovie.get(st.movie.id).items.push(st);
  }

  return (
    <div className="container page">
      <PageHero icon={CalendarIcon} eyebrow="Showtimes & seats" title="Pick your screening">
        Choose a day and a cinema, then pick your seats, from IMAX to VIP recliners.
      </PageHero>
      <div className="filter-bar centered">
        <select aria-label="Cinema" value={cinema} onChange={(e) => setCinema(e.target.value)}>
          <option value="">All cinemas</option>
          {cinemas.data?.data.map((c) => (
            <option key={c.id} value={c.slug}>{c.name}</option>
          ))}
        </select>
        <select aria-label="Format" value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="">All formats</option>
          {meta.data?.data.formats.map((f) => <option key={f}>{f}</option>)}
        </select>
      </div>
      {dates.isLoading ? <PageLoader /> : !dates.data?.data.length ? (
        <EmptyState icon={TicketIcon} title="No showtimes scheduled">New screenings are added every week. Please check back soon.</EmptyState>
      ) : (
        <>
          <DateTabs dates={dates.data.data} value={active} onChange={setDate} timeZone={tz} />
          {showtimes.isLoading ? <Spinner /> : showtimes.isError ? <ErrorState error={showtimes.error} onRetry={showtimes.refetch} /> : byMovie.size === 0 ? (
            <EmptyState title="Nothing matches">Try another format or cinema.</EmptyState>
          ) : (
            <div className="showtime-movies">
              {[...byMovie.values()].map(({ movie, items }) => (
                <article key={movie.id} className="showtime-movie">
                  <Link to={`/movies/${movie.slug}`} className="showtime-movie-poster">
                    {movie.posterUrl && <img src={movie.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                  </Link>
                  <div className="showtime-movie-body">
                    <h2><Link to={`/movies/${movie.slug}`}>{movie.title}</Link></h2>
                    <p className="showtime-movie-meta">
                      <span className="badge-rating">{movie.ageRating}</span>
                      <span>{runtime(movie.runtimeMinutes)}</span>
                      <span className="genre-tags">{movie.genres.slice(0, 3).map((g) => <span key={g}>{g}</span>)}</span>
                    </p>
                    <ShowtimeChips showtimes={items} />
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
