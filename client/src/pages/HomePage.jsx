import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatDateTime, formatPlainDate, runtime } from '../lib/format';
import { useDocumentTitle } from '../lib/hooks';
import { CalendarIcon, ChevronRightIcon, ClockIcon, FlameIcon, PlayIcon, SparklesIcon, StarIcon, TicketIcon, UsersIcon } from '../components/common/Icons';
import { ErrorState, SectionHeader } from '../components/common/ui';
import MovieCard, { MovieGridSkeleton } from '../components/movies/MovieCard';
import TrailerModal from '../components/movies/TrailerModal';
import WatchlistButton from '../components/movies/WatchlistButton';

function useMovies(params) {
  return useQuery({ queryKey: ['movies', params], queryFn: () => api.get('/movies', params) });
}

function Hero({ movies }) {
  const featured = movies.filter((m) => m.isFeatured && m.backdropUrl);
  const slides = (featured.length ? featured : movies).slice(0, 5);
  const [index, setIndex] = useState(0);
  const [trailer, setTrailer] = useState(null);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (slides.length < 2 || trailer || paused) return undefined;
    const t = setInterval(() => setIndex((i) => (i + 1) % slides.length), 9000);
    return () => clearInterval(t);
  }, [slides.length, trailer, paused, index]);
  const current = index % slides.length;
  const m = slides[current];
  if (!m) return null;
  const year = m.releaseDate ? m.releaseDate.slice(0, 4) : null;
  const coming = m.status === 'coming_soon';
  return (
    <section className="hero" aria-roledescription="carousel" aria-label="Featured movies" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div key={m.id} className="hero-backdrop" style={{ backgroundImage: m.backdropUrl ? `url("${encodeURI(m.backdropUrl)}")` : undefined }} />
      <div className="hero-grain" aria-hidden="true" />
      <div className="hero-content container" key={`c-${m.id}`}>
        <div className="hero-copy">
          <div className="hero-badges">
            {coming ? (
              <span className="badge-live badge-soon">
                <CalendarIcon size={13} /> Opens {m.releaseDate ? formatPlainDate(m.releaseDate, { month: 'short', day: 'numeric' }) : 'soon'}
              </span>
            ) : (
              <span className="badge-live">
                <FlameIcon size={12} /> Now screening{m.formats[0] ? ` in ${m.formats[0]}` : ''}
              </span>
            )}
            <span className="badge-rating">{m.ageRating}</span>
            <span className="badge-plain">
              <ClockIcon size={14} /> {runtime(m.runtimeMinutes)}
            </span>
            {year && <span className="badge-plain">{year}</span>}
          </div>
          <h1>{m.title}</h1>
          {m.tagline && <p className="hero-tagline">“{m.tagline}”</p>}
          <div className="score-tiles">
            {m.audienceScore !== null && (
              <div className="score-tile">
                <strong>
                  {m.audienceScore}% <SparklesIcon size={15} />
                </strong>
                <span>Community pulse</span>
              </div>
            )}
            {m.criticScore !== null && (
              <div className="score-tile">
                <strong>
                  {m.criticScore}% <StarIcon size={15} />
                </strong>
                <span>Critic consensus</span>
              </div>
            )}
            <div className="score-tile">
              <strong>
                {m.reviewCount} <UsersIcon size={15} />
              </strong>
              <span>{m.reviewCount === 1 ? 'Pulse review' : 'Pulse reviews'}</span>
            </div>
          </div>
          {m.synopsis && <p className="hero-synopsis">{m.synopsis}</p>}
          <dl className="hero-credits">
            {m.director && (
              <div>
                <dt>Director</dt>
                <dd>{m.director}</dd>
              </div>
            )}
            {m.cast?.length > 0 && (
              <div>
                <dt>Starring</dt>
                <dd>{m.cast.slice(0, 3).join(', ')}</dd>
              </div>
            )}
          </dl>
          <div className="hero-actions">
            <Link to={`/movies/${m.slug}#showtimes`} className="btn btn-glow btn-lg">
              <TicketIcon size={18} /> {coming ? 'View details' : 'Select seats & book'}
            </Link>
            {m.trailerYoutubeId && (
              <button type="button" className="btn btn-glass btn-lg" onClick={() => setTrailer(m)}>
                <PlayIcon size={18} /> Watch trailer
              </button>
            )}
            <WatchlistButton movie={m} />
          </div>
        </div>
        {m.posterUrl && (
          <Link to={`/movies/${m.slug}`} className="hero-poster" aria-label={`${m.title} details`}>
            <img src={m.posterUrl} alt="" referrerPolicy="no-referrer" />
            {m.formats.length > 0 && (
              <span className="hero-poster-formats">
                {m.formats.slice(0, 3).map((f) => (
                  <span key={f}>{f}</span>
                ))}
              </span>
            )}
          </Link>
        )}
      </div>
      {slides.length > 1 && (
        <div className="hero-thumbs container" role="tablist" aria-label="Choose featured movie">
          {slides.map((s, i) => (
            <button key={s.id} type="button" role="tab" aria-selected={i === current} onClick={() => setIndex(i)} className={i === current && !paused && !trailer ? 'running' : ''}>
              {s.posterUrl && <img src={s.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              <span className="hero-thumb-text">
                <strong>{s.title}</strong>
                <small>{s.genres.slice(0, 2).join(' · ')}</small>
              </span>
              <span className="hero-thumb-progress" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      {trailer && <TrailerModal movie={trailer} onClose={() => setTrailer(null)} />}
    </section>
  );
}

function FormatStrip() {
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta'), staleTime: Infinity });
  const formats = (meta.data?.data.formats || []).filter((f) => f !== 'Standard');
  if (!formats.length) return null;
  return (
    <section className="format-strip" aria-label="Premium auditorium formats">
      <div className="container format-strip-inner">
        <span className="format-strip-label">
          <SparklesIcon size={15} /> Auditorium formats
        </span>
        <div className="format-strip-list">
          {formats.map((f) => (
            <Link key={f} to={`/movies?format=${encodeURIComponent(f)}`}>
              {f}
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

function MovieRow({ title, subtitle, link, query, eyebrow }) {
  const q = useMovies(query);
  return (
    <section className="container section">
      <SectionHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={subtitle}
        action={
          <Link to={link} className="link-more">
            See all <ChevronRightIcon size={16} />
          </Link>
        }
      />
      {q.isLoading ? <MovieGridSkeleton count={query.pageSize} /> : q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : (
        <div className="movie-grid">
          {q.data.data.map((m) => (
            <MovieCard key={m.id} movie={m} />
          ))}
        </div>
      )}
    </section>
  );
}

function EventsTeaser() {
  const { data } = useQuery({ queryKey: ['events', 'upcoming'], queryFn: () => api.get('/events', { scope: 'upcoming' }) });
  const events = data?.data?.slice(0, 3) || [];
  if (!events.length) return null;
  return (
    <section className="container section">
      <SectionHeader eyebrow="Community" title="Watch parties & community nights" subtitle="Meet fellow cinephiles at special screenings." action={<Link to="/events" className="link-more">All events <ChevronRightIcon size={16} /></Link>} />
      <div className="event-teasers">
        {events.map((e) => (
          <Link key={e.id} to={`/events/${e.slug}`} className="event-teaser">
            {e.bannerUrl && <img src={e.bannerUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
            <div>
              {e.badge && <span className="pill pill-accent">{e.badge}</span>}
              <h3>{e.title}</h3>
              <p className="muted">
                <CalendarIcon size={14} /> {formatDateTime(e.startsAt, e.cinema?.timezone)} · <UsersIcon size={14} /> {e.spotsLeft} {e.spotsLeft === 1 ? 'spot' : 'spots'} left
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function HomePage() {
  useDocumentTitle(null);
  const featured = useMovies({ status: 'now_showing', sort: 'popular', pageSize: 12 });
  return (
    <>
      {featured.data ? <Hero movies={featured.data.data} /> : <div className="hero hero-placeholder" />}
      <FormatStrip />
      <MovieRow eyebrow="In cinemas" title="Now showing" subtitle="Trending with audiences this week." link="/movies?status=now_showing" query={{ status: 'now_showing', sort: 'popular', pageSize: 8 }} />
      <MovieRow eyebrow="On the horizon" title="Coming soon" subtitle="Add them to your watchlist so you never miss opening night." link="/movies?status=coming_soon&sort=release" query={{ status: 'coming_soon', sort: 'release', pageSize: 4 }} />
      <MovieRow eyebrow="Audience pulse" title="Community favourites" subtitle="Highest Pulse scores from verified viewers." link="/movies?sort=rating" query={{ sort: 'rating', pageSize: 4 }} />
      <EventsTeaser />
    </>
  );
}
